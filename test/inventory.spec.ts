import 'reflect-metadata';
import { nextStock, InventoryService } from '../src/inventario/inventory.service';
import { MovementType } from '../src/entities/movimiento.entity';
import { Product } from '../src/entities/producto.entity';
import { User } from '../src/entities/usuario.entity';
import { ConflictException, ValidationPipe } from '@nestjs/common';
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
    for (const n of [0, -1, 1.5, Infinity]) expect(() => nextStock(0, MovementType.ENTRADA, n)).toThrow();
    expect(() => nextStock(2147483647, MovementType.ENTRADA, 1)).toThrow();
  });

  it('bloquea el producto y guarda stock y movimiento en la misma transacción', async () => {
    const product = { id: 1, nombre: 'Producto de prueba', stock: 8 };

    const manager = {
      findOne: jest.fn().mockResolvedValue(product),
      save: jest.fn().mockImplementation(async (...args) => args.at(-1)),
      create: jest.fn().mockImplementation((_, value) => ({ id: 15, ...value })),
    };

    // Simula las consultas de MySQL sin utilizar una base de datos real
    const db = {
      transaction: jest.fn().mockImplementation(fn => fn(manager)),
      getRepository: jest.fn().mockImplementation(entity => ({
        findOneBy: jest.fn().mockResolvedValue(
          entity === User
            ? { id: 7, nombre: 'Bodeguero', email: 'bodeguero@example.com' }
            : product,
        ),
      })),
    };

    // Simula Nodemailer para no enviar correos reales durante la prueba
    const mail = {
      sendMovementReceipt: jest.fn().mockResolvedValue(undefined),
    };

    const service = new InventoryService(
      db as unknown as DataSource,
      mail as unknown as MailService,
    );

    const result = await service.movement(
      { productoId: 1, tipo: MovementType.SALIDA, cantidad: 3 },
      7,
    );

    expect(manager.findOne).toHaveBeenCalledWith(
      Product,
      expect.objectContaining({ lock: { mode: 'pessimistic_write' } }),
    );
    expect(product.stock).toBe(5);
    expect(result.usuarioId).toBe(7);
    expect(manager.save).toHaveBeenCalledTimes(2);

    // Comprueba que el correo corresponda al movimiento registrado
    expect(mail.sendMovementReceipt).toHaveBeenCalledWith(
      expect.objectContaining({
        movimientoId: 15,
        cantidad: 3,
        stockActual: 5,
        destinatario: 'bodeguero@example.com',
      }),
    );
  });

  it('no guarda nada al rechazar una salida', async () => {
    const manager = {
      findOne: jest.fn().mockResolvedValue({ stock: 1 }),
      save: jest.fn(),
    };

    const db = { transaction: (fn: Function) => fn(manager) };

    const mail = {
      sendMovementReceipt: jest.fn().mockResolvedValue(undefined),
    };

    const service = new InventoryService(
      db as unknown as DataSource,
      mail as unknown as MailService,
    );

    await expect(
      service.movement(
        { productoId: 1, tipo: MovementType.SALIDA, cantidad: 2 },
        7,
      ),
    ).rejects.toThrow(ConflictException);

    expect(manager.save).not.toHaveBeenCalled();

    // No se envía comprobante cuando el movimiento es rechazado
    expect(mail.sendMovementReceipt).not.toHaveBeenCalled();
  });

  it('conserva el movimiento cuando falla el envío del correo', async () => {
    const product = { id: 1, nombre: 'Producto de prueba', stock: 10 };

    const manager = {
      findOne: jest.fn().mockResolvedValue(product),
      save: jest.fn().mockImplementation(async (...args) => args.at(-1)),
      create: jest.fn().mockImplementation((_, value) => ({
        id: 20,
        ...value,
      })),
    };

    // Simula una transacción completada y consultas a MySQL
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

    // Simula una falla del servidor SMTP
    const mail = {
      sendMovementReceipt: jest.fn().mockRejectedValue(
        new Error('Servidor SMTP no disponible'),
      ),
    };

    const service = new InventoryService(
      db as unknown as DataSource,
      mail as unknown as MailService,
    );

    const result = await service.movement(
      { productoId: 1, tipo: MovementType.SALIDA, cantidad: 3 },
      7,
    );

    // El stock y el movimiento se conservan aunque falle el correo
    expect(result.stockActual).toBe(7);
    expect(product.stock).toBe(7);
    expect(manager.save).toHaveBeenCalledTimes(2);
    expect(mail.sendMovementReceipt).toHaveBeenCalledTimes(1);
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
        { nombre: 'A', descripcion: '', precio: '2.00', categoriaId: 1, stock: 9 },
        { type: 'body', metatype: CreateProductDto },
      ),
    ).rejects.toThrow();

    await expect(
      pipe.transform(
        { nombre: 'Ana', email: 'ana@example.com', password: 'Password12345!', rol: 'ADMIN' },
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
