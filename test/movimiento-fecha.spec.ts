import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { MovementType } from '../src/entities/movimiento.entity';
import { InventoryService } from '../src/inventario/inventory.service';
import { MailService } from '../src/notificaciones/mail.service';

describe('Fecha de los movimientos', () => {
  it('la fija la API y no la zona horaria de MySQL', async () => {
    const product = { id: 1, nombre: 'Arroz', stock: 20 };
    const manager = {
      findOne: jest.fn().mockResolvedValue(product),
      save: jest.fn().mockImplementation(async (...args) => args.at(-1)),
      create: jest.fn().mockImplementation((_, value) => ({ id: 1, ...value })),
    };
    const db = {
      transaction: jest.fn().mockImplementation(fn => fn(manager)),
      getRepository: jest.fn().mockReturnValue({
        findOneBy: jest.fn().mockResolvedValue(product),
      }),
    };
    const service = new InventoryService(
      db as unknown as DataSource,
      { sendMovementReceipt: jest.fn() } as unknown as MailService,
      { get: () => 10 } as unknown as ConfigService,
    );

    const before = Date.now();
    const result = await service.movement(
      { productoId: 1, tipo: MovementType.ENTRADA, cantidad: 1 },
      2,
    );

    expect(result.fecha).toBeInstanceOf(Date);
    expect(result.fecha.getTime()).toBeGreaterThanOrEqual(before);
    expect(result.fecha.getTime()).toBeLessThanOrEqual(Date.now());
  });
});
