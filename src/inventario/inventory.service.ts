import { Injectable, ConflictException, NotFoundException, BadRequestException, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource, QueryFailedError } from 'typeorm';
import { User, Role } from '../entities/usuario.entity';
import { Category } from '../entities/categoria.entity';
import { Product } from '../entities/producto.entity';
import { Movement, MovementType } from '../entities/movimiento.entity';
import { CreateProductDto } from '../dto/create-product.dto';
import { UpdateProductDto } from '../dto/update-product.dto';
import { CreateMovementDto } from '../dto/create-movement.dto';
import { PageDto } from '../dto/page.dto';
import { handleUnique } from '../auth/auth.service';
import { MailService } from '../notificaciones/mail.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';

// Calcula el nuevo stock y evita cantidades inválidas o existencias negativas
export function nextStock(
  stock: number,
  tipo: MovementType,
  cantidad: number,
): number {
  if (
    !Number.isInteger(cantidad) ||
    cantidad <= 0 ||
    cantidad > 2147483647
  ) {
    throw new BadRequestException('Cantidad inválida');
  }

  if (!Object.values(MovementType).includes(tipo)) {
    throw new BadRequestException('Tipo inválido');
  }

  const result =
    stock + (tipo === MovementType.ENTRADA ? cantidad : -cantidad);

  if (result < 0) {
    throw new ConflictException('Stock insuficiente');
  }

  if (result > 2147483647) {
    throw new ConflictException('Límite de stock excedido');
  }

  return result;
}

@Injectable()
export class InventoryService {
  private readonly logger = new Logger(InventoryService.name);

  constructor(
    private db: DataSource,
    private readonly mail: MailService,
    // RF-04: Obtiene el umbral desde las variables de entorno
    private readonly config: ConfigService,
    // RF-01: Publica los cambios de inventario por WebSocket
    @Optional()
    private readonly realtime?: RealtimeGateway,
  ) {}

  // Registra categorías y permite consultarlas por páginas
  async createCategory(nombre: string) {
    try {
      return await this.db.getRepository(Category).save({ nombre });
    } catch (error) {
      handleUnique(error);
    }
  }

  categories(p: PageDto) {
    return this.db.getRepository(Category).find({
      order: { id: 'ASC' },
      skip: (p.page - 1) * p.limit,
      take: p.limit,
    });
  }

  async category(id: number) {
    if (
      !(await this.db.getRepository(Category).existsBy({ id }))
    ) {
      throw new NotFoundException('Categoría no encontrada');
    }
  }

  // Crea productos con stock inicial cero y estado activo
  async createProduct(dto: CreateProductDto) {
    await this.category(dto.categoriaId);

    return this.db.getRepository(Product).save({
      ...dto,
      stock: 0,
      activo: true,
    });
  }

  products(p: PageDto) {
    return this.db.getRepository(Product).find({
      where: { activo: true },
      relations: { categoria: true },
      order: { id: 'ASC' },
      skip: (p.page - 1) * p.limit,
      take: p.limit,
    });
  }

  async product(id: number) {
    const product = await this.db.getRepository(Product).findOne({
      where: { id, activo: true },
      relations: { categoria: true },
    });

    if (!product) {
      throw new NotFoundException('Producto no encontrado');
    }

    return product;
  }

  // Actualiza productos dentro de una transacción con bloqueo de escritura
  async updateProduct(id: number, dto: UpdateProductDto) {
    if (dto.categoriaId !== undefined) {
      await this.category(dto.categoriaId);
    }

    return this.db.transaction(async manager => {
      const product = await manager.findOne(Product, {
        where: { id, activo: true },
        lock: { mode: 'pessimistic_write' },
      });

      if (!product) {
        throw new NotFoundException('Producto no encontrado');
      }

      Object.assign(
        product,
        Object.fromEntries(
          Object.entries(dto).filter(([, v]) => v !== undefined),
        ),
      );

      return manager.save(product);
    });
  }

  // Desactiva el producto solamente cuando su stock es cero
  async deleteProduct(id: number) {
    await this.db.transaction(async manager => {
      const product = await manager.findOne(Product, {
        where: { id, activo: true },
        lock: { mode: 'pessimistic_write' },
      });

      if (!product) {
        throw new NotFoundException('Producto no encontrado');
      }

      if (product.stock !== 0) {
        throw new ConflictException(
          'El producto debe tener stock cero para eliminarse',
        );
      }

      product.activo = false;

      await manager.save(product);
    });
  }

  // Registra entradas y salidas y detecta el cruce del umbral
  async movement(dto: CreateMovementDto, usuarioId: number) {
    // RF-04: Lee y valida el umbral configurado
    const umbral = Number(
      this.config.get('LOW_STOCK_THRESHOLD') ?? 10,
    );

    if (
      !Number.isInteger(umbral) ||
      umbral < 0 ||
      umbral > 2147483647
    ) {
      throw new Error('LOW_STOCK_THRESHOLD inválido');
    }

    const transactionResult = await this.db.transaction(async manager => {
      const product = await manager.findOne(Product, {
        where: {
          id: dto.productoId,
          activo: true,
        },
        lock: { mode: 'pessimistic_write' },
      });

      if (!product) {
        throw new NotFoundException('Producto no encontrado');
      }

      // Conserva el stock anterior para comparar ambos valores
      const stockAnterior = product.stock;

      product.stock = nextStock(
        product.stock,
        dto.tipo,
        dto.cantidad,
      );

      // Alerta solamente cuando una salida cruza el umbral
      const alertarStockBajo =
        dto.tipo === MovementType.SALIDA &&
        stockAnterior > umbral &&
        product.stock <= umbral;

      await manager.save(product);

      const movement = await manager.save(
        Movement,
        manager.create(Movement, {
          ...dto,
          usuarioId,
          // La fecha la fija la API: la hora por defecto de MySQL es local
          // y la conexion la interpretaria como UTC
          fecha: new Date(),
        }),
      );

      return {
        ...movement,
        stockActual: product.stock,
        alertarStockBajo,
        nombreProducto: product.nombre,
      };
    });

    // El indicador de alerta es interno y no se devuelve en la API
    const { alertarStockBajo, nombreProducto, ...result } =
      transactionResult;

    // RF-01: Avisa en vivo solo cuando la transacción ya se confirmó
    try {
      await this.realtime?.publishStock({
        movimientoId: result.id,
        productoId: dto.productoId,
        nombre: nombreProducto,
        tipo: dto.tipo,
        cantidad: dto.cantidad,
        stockActual: result.stockActual,
        usuarioId,
        fecha: result.fecha,
      });

      // RF-02: Toda salida que deje el stock en el umbral o menos alerta
      if (
        dto.tipo === MovementType.SALIDA &&
        result.stockActual <= umbral
      ) {
        await this.realtime?.publishLowStock({
          productoId: dto.productoId,
          nombre: nombreProducto,
          stockActual: result.stockActual,
          umbral,
        });
      }
    } catch (error) {
      // Un fallo del aviso en vivo no revierte el movimiento
      this.logger.error(
        'No se pudo publicar el movimiento en tiempo real',
        error instanceof Error ? error.stack : String(error),
      );
    }

    // RF-03: Envía el comprobante después de confirmar la transacción
    try {
      const user = await this.db.getRepository(User).findOneBy({
        id: usuarioId,
      });

      const product = await this.db.getRepository(Product).findOneBy({
        id: dto.productoId,
      });

      if (!user || !product) {
        throw new Error('No se encontraron los datos del comprobante');
      }

      // Obtiene el destinatario de MySQL, no del Body de Swagger
      await this.mail.sendMovementReceipt({
        movimientoId: result.id,
        tipo: dto.tipo,
        producto: product.nombre,
        cantidad: dto.cantidad,
        stockActual: result.stockActual,
        fecha: result.fecha,
        responsable: user.nombre,
        destinatario: user.email,
      });
    } catch (error) {
      // Un fallo SMTP no revierte el movimiento registrado
      this.logger.error(
        'No se pudo enviar el comprobante de movimiento',
        error instanceof Error ? error.stack : String(error),
      );
    }

    // RF-04: Notifica a los ADMIN cuando el stock cruza el umbral
    if (alertarStockBajo) {
      try {
        const product = await this.db.getRepository(Product).findOne({
          where: { id: dto.productoId },
          relations: { categoria: true },
        });

        if (!product) {
          throw new Error('Producto no encontrado para la alerta');
        }

        // Consulta los administradores registrados en MySQL
        const administradores = await this.db.getRepository(User).find({
          where: { rol: Role.ADMIN },
        });

        const destinatarios = administradores.map(
          admin => admin.email,
        );

        await this.mail.sendLowStockAlert({
          movimientoId: result.id,
          producto: product.nombre,
          categoria: product.categoria.nombre,
          stockActual: result.stockActual,
          umbral,
          destinatarios,
        });
      } catch (error) {
        // El fallo de la alerta tampoco modifica el inventario
        this.logger.error(
          'No se pudo enviar la alerta de stock bajo',
          error instanceof Error ? error.stack : String(error),
        );
      }
    }

    return result;
  }

  // Consulta el historial de movimientos con sus productos y responsables
  async movements(p: PageDto, productoId?: number) {
    if (
      productoId !== undefined &&
      !(await this.db.getRepository(Product).existsBy({
        id: productoId,
      }))
    ) {
      throw new NotFoundException('Producto no encontrado');
    }

    return this.db.getRepository(Movement).find({
      where: productoId === undefined ? {} : { productoId },
      relations: {
        producto: true,
        usuario: true,
      },
      order: { id: 'DESC' },
      skip: (p.page - 1) * p.limit,
      take: p.limit,
    });
  }
}
