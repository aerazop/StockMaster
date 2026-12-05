import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { MovementType } from '../src/entities/movimiento.entity';
import { User } from '../src/entities/usuario.entity';
import { InventoryService } from '../src/inventario/inventory.service';
import { MailService } from '../src/notificaciones/mail.service';
import { ORIGIN, startRealtime, wait } from './ws-harness';

describe('RF-01 - WebSockets: conexión, presencia y stock en vivo', () => {
  let ws: Awaited<ReturnType<typeof startRealtime>>;

  beforeEach(async () => {
    ws = await startRealtime();
  });

  afterEach(() => ws.close());

  // Servicio de inventario real conectado al Gateway real
  function inventory(stock: number) {
    const product = { id: 1, nombre: 'Arroz', stock, categoria: { nombre: 'General' } };
    const manager = {
      findOne: jest.fn().mockResolvedValue(product),
      save: jest.fn().mockImplementation(async (...args) => args.at(-1)),
      create: jest.fn().mockImplementation((_, value) => ({
        id: 20,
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

    return { service, product };
  }

  it.each([
    ['sin token', () => ({})],
    ['con token inválido', () => ({ token: 'no-es-un-jwt' })],
    ['con token expirado', () => ({ token: ws.token(1, -10) })],
    ['de un usuario inexistente', () => ({ token: ws.token(99) })],
  ])('rechaza una conexión %s', async (_, auth) => {
    const intruder = ws.client(auth());

    await expect(intruder.connected()).rejects.toThrow('No autorizado');
    await ws.gateway.publishStock({
      movimientoId: 1,
      productoId: 1,
      nombre: 'Arroz',
      tipo: MovementType.ENTRADA,
      cantidad: 1,
      stockActual: 1,
      usuarioId: 2,
      fecha: new Date(),
    });
    await wait();
    expect(intruder.events).toEqual([]);
  });

  it('cierra la conexión cuando el token vence', async () => {
    const client = ws.client({ token: ws.token(2, 2) });
    await client.connected();
    await wait(2300);

    expect(client.socket.connected).toBe(false);
  });

  it('valida la cabecera Origin en el handshake', async () => {
    const allowed = ws.client({ token: ws.token(1) }, { Origin: ORIGIN });
    const blocked = ws.client(
      { token: ws.token(1) },
      { Origin: 'http://sitio-no-autorizado.test' },
    );

    await expect(allowed.connected()).resolves.toBeUndefined();
    await expect(blocked.connected()).rejects.toThrow();
  });

  it('envía los usuarios en línea solo a ADMIN y sin duplicados', async () => {
    const admin = await ws.connect(1);
    const consultor = await ws.connect(3);
    const first = await ws.connect(2);
    const second = await ws.connect(2);

    const latest = () => admin.named('users:presence-updated').at(-1);

    expect(latest().map((u: { id: number }) => u.id).sort()).toEqual([1, 2, 3]);
    expect(Object.keys(latest()[0]).sort()).toEqual(
      ['conectadoDesde', 'id', 'nombre', 'rol'],
    );
    expect(consultor.named('users:presence-updated')).toEqual([]);

    first.socket.disconnect();
    await wait();
    expect(latest().map((u: { id: number }) => u.id)).toContain(2);

    second.socket.disconnect();
    await wait();
    expect(latest().map((u: { id: number }) => u.id)).not.toContain(2);
  });

  it('envía el stock resultante a todos los usuarios conectados', async () => {
    const admin = await ws.connect(1);
    const consultor = await ws.connect(3);
    const { service } = inventory(20);

    await service.movement(
      { productoId: 1, tipo: MovementType.ENTRADA, cantidad: 5 },
      2,
    );
    await wait();

    for (const client of [admin, consultor]) {
      expect(client.named('inventory:stock-updated')).toEqual([
        expect.objectContaining({
          movimientoId: 20,
          productoId: 1,
          nombre: 'Arroz',
          stockActual: 25,
          responsable: { id: 2, nombre: 'Bodega' },
        }),
      ]);
    }
  });

  it('no emite eventos si la salida supera el stock', async () => {
    const consultor = await ws.connect(3);
    const { service, product } = inventory(3);

    await expect(
      service.movement(
        { productoId: 1, tipo: MovementType.SALIDA, cantidad: 5 },
        2,
      ),
    ).rejects.toThrow('Stock insuficiente');
    await wait();

    expect(product.stock).toBe(3);
    expect(consultor.named('inventory:stock-updated')).toEqual([]);
  });
});
