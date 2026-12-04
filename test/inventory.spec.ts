import 'reflect-metadata';
import { nextStock, InventoryService } from '../src/inventario/inventory.service';
import { MovementType } from '../src/entities/movimiento.entity';
import { Product } from '../src/entities/producto.entity';
import { User } from '../src/entities/usuario.entity';
import { ConflictException, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CreateProductDto } from '../src/dto/create-product.dto';
import { UpdateProductDto } from '../src/dto/update-product.dto';
import { RegisterDto } from '../src/dto/register.dto';
import { DataSource } from 'typeorm';
import { MailService } from '../src/notificaciones/mail.service';

describe('Reglas de inventario', () => {
  it('calcula entradas y salidas', () => {
    expect(nextStock(10, MovementType.ENTRADA, 5)).toBe(15);
    expect(nextStock(10, MovementType.SALIDA, 10)).toBe(0);
  });

  it('rechaza salidas sin existencias y cantidades inválidas', () => {
    expect(() => nextStock(2, MovementType.SALIDA, 3)).toThrow(ConflictException);
    for (const n of [0, -1, 1.5, Infinity]) {
      expect(() => nextStock(0, MovementType.ENTRADA, n)).toThrow();
    }
    expect(() => nextStock(2147483647, MovementType.ENTRADA, 1)).toThrow();
  });

  it('bloquea el producto y guarda stock y movimiento en la misma transacción', async () => {
    const product = {
      id: 1,
      nombre: 'Producto de prueba',
      stock: 8,
      categoria: { nombre: 'General' },
    };

    const manager = {
      findOne: jest.fn().mockResolvedValue(product),
      save: jest.fn().mockImplementation(async (...args) => args.at(-1)),
      create: jest.fn().mockImplementation((_, value) => ({
        id: 15,
        fecha: new Date('2026-12-04T17:00:00Z'),
        ...value,
      })),
    };

    // Simula las consultas a MySQL y la búsqueda de administradores
    const db = {
      transaction: jest.fn().mockImplementation(fn => fn(manager)),
      getRepository: jest.fn().mockImplementation(entity => ({
        findOneBy: jest.fn().mockResolvedValue(
          entity === User
            ? { id: 7, nombre: 'Bodeguero', email: 'bodeguero@example.com' }
            : product,
        ),
        findOne: jest.fn().mockResolvedValue(product),
        find: jest.fn().mockResolvedValue([
          { id: 1, rol: 'ADMIN', email: 'admin@example.com' },
        ]),
      })),
    };

    // Simula los dos tipos de correo sin utilizar SMTP real
    const mail = {
      sendMovementReceipt: jest.fn().mockResolvedValue(undefined),
      sendLowStockAlert: jest.fn().mockResolvedValue(undefined),
    };

    const service = new InventoryService(
      db as unknown as DataSource,
      mail as unknown as MailService,
      {
        get: jest.fn().mockReturnValue(10),
      } as unknown as ConfigService,
    );

    const result = await service.movement(
      { productoId: 1, tipo: MovementType.SALIDA, cantidad: 3 },
      7,
    );

    expect(manager.findOne).toHaveBeenCalledWith(
      Product,
      expect.objectContaining({
        lock: { mode: 'pessimistic_write' },
      }),
    );

    expect(product.stock).toBe(5);
    expect(result.usuarioId).toBe(7);
    expect(manager.save).toHaveBeenCalledTimes(2);

    // RF-03: Comprueba los datos del comprobante
    expect(mail.sendMovementReceipt).toHaveBeenCalledWith(
      expect.objectContaining({
        movimientoId: 15,
        cantidad: 3,
        stockActual: 5,
        destinatario: 'bodeguero@example.com',
      }),
    );

    // RF-04: La salida de 8 a 5 no cruza desde arriba del umbral
    expect(mail.sendLowStockAlert).not.toHaveBeenCalled();
  });

  it('no guarda nada al rechazar una salida', async () => {
    const manager = {
      findOne: jest.fn().mockResolvedValue({ stock: 1 }),
      save: jest.fn(),
    };

    const db = {
      transaction: (fn: Function) => fn(manager),
    };

    const mail = {
      sendMovementReceipt: jest.fn().mockResolvedValue(undefined),
      sendLowStockAlert: jest.fn().mockResolvedValue(undefined),
    };

    const service = new InventoryService(
      db as unknown as DataSource,
      mail as unknown as MailService,
      {
        get: jest.fn().mockReturnValue(10),
      } as unknown as ConfigService,
    );

    await expect(
      service.movement(
        { productoId: 1, tipo: MovementType.SALIDA, cantidad: 2 },
        7,
      ),
    ).rejects.toThrow(ConflictException);

    expect(manager.save).not.toHaveBeenCalled();

    // No se envían correos si el movimiento fue rechazado
    expect(mail.sendMovementReceipt).not.toHaveBeenCalled();
    expect(mail.sendLowStockAlert).not.toHaveBeenCalled();
  });

  it('conserva el movimiento cuando falla el envío del correo', async () => {
    const product = {
      id: 1,
      nombre: 'Producto de prueba',
      stock: 10,
    };

    const manager = {
      findOne: jest.fn().mockResolvedValue(product),
      save: jest.fn().mockImplementation(async (...args) => args.at(-1)),
      create: jest.fn().mockImplementation((_, value) => ({
        id: 20,
        fecha: new Date('2026-12-04T17:00:00Z'),
        ...value,
      })),
    };

    // Simula una transacción completada en MySQL
    const db = {
      transaction: jest.fn().mockImplementation(async fn => fn(manager)),
      getRepository: jest.fn().mockImplementation(entity => ({
        findOneBy: jest.fn().mockResolvedValue(
          entity === User
            ? { id: 7, nombre: 'Bodeguero', email: 'bodeguero@example.com' }
            : product,
        ),
      })),
    };

    // RF-03: Simula un error de conexión con SMTP
    const mail = {
      sendMovementReceipt: jest.fn().mockRejectedValue(
        new Error('Servidor SMTP no disponible'),
      ),
      sendLowStockAlert: jest.fn().mockResolvedValue(undefined),
    };

    const service = new InventoryService(
      db as unknown as DataSource,
      mail as unknown as MailService,
      {
        get: jest.fn().mockReturnValue(10),
      } as unknown as ConfigService,
    );

    const result = await service.movement(
      { productoId: 1, tipo: MovementType.SALIDA, cantidad: 3 },
      7,
    );

    // El resultado se conserva aunque falle el envío del comprobante
    expect(result.stockActual).toBe(7);
    expect(product.stock).toBe(7);
    expect(manager.save).toHaveBeenCalledTimes(2);
    expect(mail.sendMovementReceipt).toHaveBeenCalledTimes(1);
    expect(mail.sendLowStockAlert).not.toHaveBeenCalled();
  });
});

// RF-04: Pruebas específicas de las alertas de stock bajo
describe('RF-04 - Alertas de stock bajo', () => {
  // Prepara una base de datos y servicios simulados para cada escenario
  function prepararEscenario(stockInicial: number) {
    const product = {
      id: 1,
      nombre: 'Arroz',
      stock: stockInicial,
      activo: true,
      categoria: { nombre: 'Alimentos' },
    };

    const manager = {
      findOne: jest.fn().mockResolvedValue(product),
      save: jest.fn().mockImplementation(async (...args) => args.at(-1)),
      create: jest.fn().mockImplementation((_, value) => ({
        id: 50,
        fecha: new Date('2026-12-04T17:00:00Z'),
        ...value,
      })),
    };

    const db = {
      transaction: jest.fn().mockImplementation(async fn => fn(manager)),
      getRepository: jest.fn().mockImplementation(entity => ({
        findOneBy: jest.fn().mockResolvedValue(
          entity === User
            ? {
                id: 7,
                nombre: 'Bodeguero',
                email: 'bodeguero@example.com',
              }
            : product,
        ),
        findOne: jest.fn().mockResolvedValue(product),
        find: jest.fn().mockResolvedValue([
          { id: 1, rol: 'ADMIN', email: 'admin1@example.com' },
          { id: 2, rol: 'ADMIN', email: 'admin2@example.com' },
        ]),
      })),
    };

    const mail = {
      sendMovementReceipt: jest.fn().mockResolvedValue(undefined),
      sendLowStockAlert: jest.fn().mockResolvedValue(undefined),
    };

    const config = {
      get: jest.fn().mockReturnValue(10),
    };

    const service = new InventoryService(
      db as unknown as DataSource,
      mail as unknown as MailService,
      config as unknown as ConfigService,
    );

    return { service, product, manager, db, mail };
  }

  it('envía alerta a los ADMIN cuando el stock baja de 15 a 9', async () => {
    const { service, product, db, mail } = prepararEscenario(15);

    const result = await service.movement(
      { productoId: 1, tipo: MovementType.SALIDA, cantidad: 6 },
      7,
    );

    expect(result.stockActual).toBe(9);
    expect(product.stock).toBe(9);

    // Comprueba la información y los destinatarios de la alerta
    expect(mail.sendLowStockAlert).toHaveBeenCalledTimes(1);
    expect(mail.sendLowStockAlert).toHaveBeenCalledWith(
      expect.objectContaining({
        producto: 'Arroz',
        categoria: 'Alimentos',
        stockActual: 9,
        umbral: 10,
        destinatarios: [
          'admin1@example.com',
          'admin2@example.com',
        ],
      }),
    );

    expect(db.getRepository).toHaveBeenCalledWith(User);
    expect(mail.sendMovementReceipt).toHaveBeenCalledTimes(1);
  });

  it('no repite la alerta si el stock pasa de 9 a 7', async () => {
    const { service, product, mail } = prepararEscenario(9);

    const result = await service.movement(
      { productoId: 1, tipo: MovementType.SALIDA, cantidad: 2 },
      7,
    );

    expect(result.stockActual).toBe(7);
    expect(product.stock).toBe(7);

    // El stock ya estaba bajo: no debe generar otra alerta
    expect(mail.sendLowStockAlert).not.toHaveBeenCalled();
    expect(mail.sendMovementReceipt).toHaveBeenCalledTimes(1);
  });

  it('vuelve a alertar después de reponer el stock y realizar una salida', async () => {
    const { service, product, mail } = prepararEscenario(7);

    // Repone las existencias: 7 + 13 = 20
    const entrada = await service.movement(
      { productoId: 1, tipo: MovementType.ENTRADA, cantidad: 13 },
      7,
    );

    expect(entrada.stockActual).toBe(20);
    expect(mail.sendLowStockAlert).not.toHaveBeenCalled();

    // Nueva salida: 20 - 12 = 8, cruza nuevamente el umbral
    const salida = await service.movement(
      { productoId: 1, tipo: MovementType.SALIDA, cantidad: 12 },
      7,
    );

    expect(salida.stockActual).toBe(8);
    expect(product.stock).toBe(8);

    // Solo la salida posterior a la reposición activa la alerta
    expect(mail.sendLowStockAlert).toHaveBeenCalledTimes(1);
    expect(mail.sendMovementReceipt).toHaveBeenCalledTimes(2);
  });
});

describe('Validación de entrada', () => {
  const pipe = new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
  });

  it('impide modificar stock y asignarse rol al registrarse', async () => {
    await expect(
      pipe.transform(
        {
          nombre: 'A',
          descripcion: '',
          precio: '2.00',
          categoriaId: 1,
          stock: 9,
        },
        { type: 'body', metatype: CreateProductDto },
      ),
    ).rejects.toThrow();

    await expect(
      pipe.transform(
        {
          nombre: 'Ana',
          email: 'ana@example.com',
          password: 'Password12345!',
          rol: 'ADMIN',
        },
        { type: 'body', metatype: RegisterDto },
      ),
    ).rejects.toThrow();
  });

  it('rechaza null en actualizaciones y acepta un cambio parcial', async () => {
    await expect(
      pipe.transform(
        { nombre: null },
        { type: 'body', metatype: UpdateProductDto },
      ),
    ).rejects.toThrow();

    await expect(
      pipe.transform(
        { nombre: 'Nuevo' },
        { type: 'body', metatype: UpdateProductDto },
      ),
    ).resolves.toEqual({ nombre: 'Nuevo' });
  });
});
