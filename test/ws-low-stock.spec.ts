import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { MovementType } from '../src/entities/movimiento.entity';
import { Role, User } from '../src/entities/usuario.entity';
import { InventoryService } from '../src/inventario/inventory.service';
import { MailService } from '../src/notificaciones/mail.service';
import { startRealtime, wait } from './ws-harness';

describe('RF-02 - WebSockets: alerta de stock bajo por rol', () => {
  let ws: Awaited<ReturnType<typeof startRealtime>>;

  beforeEach(async () => {
    ws = await startRealtime();
  });

  afterEach(() => ws.close());

  async function move(stock: number, tipo: MovementType, cantidad: number) {
    const product = { id: 1, nombre: 'Arroz', stock, categoria: { nombre: 'General' } };
    const manager = {
      findOne: jest.fn().mockResolvedValue(product),
      save: jest.fn().mockImplementation(async (...args) => args.at(-1)),
      create: jest.fn().mockImplementation((_, value) => ({
        id: 30,
        fecha: new Date('2026-12-04T17:00:00Z'),
        ...value,
      })),
    };
    const db = {
      transaction: jest.fn().mockImplementation(fn => fn(manager)),
      getRepository: jest.fn().mockImplementation(entity => ({
        findOneBy: jest.fn().mockResolvedValue(
          entity === User
            ? { id: 2, nombre: 'Bodega', email: 'bodega@example.com' }
            : product,
        ),
        findOne: jest.fn().mockResolvedValue(product),
        find: jest.fn().mockResolvedValue([]),
      })),
    };
    const mail = {
      sendMovementReceipt: jest.fn().mockResolvedValue(undefined),
      sendLowStockAlert: jest.fn().mockResolvedValue(undefined),
    };
    const service = new InventoryService(
      db as unknown as DataSource,
      mail as unknown as MailService,
      { get: () => 10 } as unknown as ConfigService,
      ws.gateway,
    );

    const result = await service.movement({ productoId: 1, tipo, cantidad }, 2);
    await wait();
    return result;
  }

  async function connectAll() {
    return {
      admin: await ws.connect(1),
      bodega: await ws.connect(2),
      consultor: await ws.connect(3),
    };
  }

  const alerts = (client: { named: (name: string) => unknown[] }) =>
    client.named('inventory:low-stock');

  it('alerta a ADMIN y BODEGUERO al bajar de 12 a 8', async () => {
    const { admin, bodega, consultor } = await connectAll();

    await move(12, MovementType.SALIDA, 4);

    expect(alerts(admin)).toHaveLength(1);
    expect(alerts(bodega)).toHaveLength(1);
    expect(alerts(consultor)).toEqual([]);
  });

  it('incluye producto, stock y umbral cuando queda justo en 10', async () => {
    const { admin } = await connectAll();

    const result = await move(11, MovementType.SALIDA, 1);

    expect(alerts(admin)).toEqual([
      { productoId: 1, nombre: 'Arroz', stockActual: 10, umbral: 10 },
    ]);
    expect(result).not.toHaveProperty('nombreProducto');
    expect(result).not.toHaveProperty('alertarStockBajo');
  });

  it('no alerta en entradas ni en salidas que quedan sobre el umbral', async () => {
    const { admin } = await connectAll();

    await move(2, MovementType.ENTRADA, 3);
    await move(20, MovementType.SALIDA, 5);

    expect(alerts(admin)).toEqual([]);
  });

  it('no deja que un CONSULTOR cambie de sala', async () => {
    const { consultor } = await connectAll();

    consultor.socket.emit('join', 'rol:ADMIN');
    consultor.socket.emit('joinRoom', { room: 'rol:BODEGUERO' });
    await wait();
    await move(12, MovementType.SALIDA, 4);

    expect(alerts(consultor)).toEqual([]);
  });

  it('ignora un rol enviado por el cliente en el handshake', async () => {
    const intruso = ws.client({ token: ws.token(3), rol: 'ADMIN' });
    await intruso.connected();
    await wait();

    await move(12, MovementType.SALIDA, 4);

    expect(alerts(intruso)).toEqual([]);
  });

  it('aplica el rol vigente en la base de datos', async () => {
    const { bodega, consultor } = await connectAll();
    ws.users.get(2)!.rol = Role.CONSULTOR;
    ws.users.get(3)!.rol = Role.BODEGUERO;

    await move(12, MovementType.SALIDA, 4);

    expect(alerts(bodega)).toEqual([]);
    expect(alerts(consultor)).toHaveLength(1);
  });
});
