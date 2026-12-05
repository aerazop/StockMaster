import { Logger, OnModuleDestroy } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import {
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import type { Server, Socket } from 'socket.io';
import { In, Repository } from 'typeorm';
import { Role, User } from '../entities/usuario.entity';
import { MovementType } from '../entities/movimiento.entity';

export interface StockUpdate {
  movimientoId: number;
  productoId: number;
  nombre: string;
  tipo: MovementType;
  cantidad: number;
  stockActual: number;
  usuarioId: number;
  fecha: Date;
}

export interface LowStockEvent {
  productoId: number;
  nombre: string;
  stockActual: number;
  umbral: number;
}

interface OnlineUser {
  id: number;
  nombre: string;
  rol: Role;
  conectadoDesde: string;
  sockets: Map<string, Socket>;
}

// Sala a la que pertenecen las conexiones de un rol
export const roleRoom = (rol: Role) => `rol:${rol}`;

// Lee el JWT enviado en el handshake (auth.token o cabecera Authorization)
function readToken(socket: Socket): string | undefined {
  const token: unknown = socket.handshake.auth?.token;

  if (typeof token === 'string' && token) {
    return token;
  }

  const [type, value] =
    socket.handshake.headers.authorization?.split(' ') ?? [];

  return type === 'Bearer' ? value : undefined;
}

@WebSocketGateway()
export class RealtimeGateway
  implements
    OnGatewayInit,
    OnGatewayConnection,
    OnGatewayDisconnect,
    OnModuleDestroy
{
  @WebSocketServer()
  private server!: Server;

  private readonly logger = new Logger(RealtimeGateway.name);
  private readonly online = new Map<number, OnlineUser>();
  private readonly expirations = new Map<string, NodeJS.Timeout>();

  constructor(
    private readonly jwt: JwtService,
    @InjectRepository(User)
    private readonly users: Repository<User>,
  ) {}

  // RF-01: Rechaza la conexión antes de que reciba cualquier evento
  afterInit(server: Server) {
    server.use(async (socket, next) => {
      try {
        const payload = await this.jwt.verifyAsync<{
          sub: number;
          exp: number;
        }>(readToken(socket) ?? '', { algorithms: ['HS256'] });

        if (
          !Number.isInteger(payload.sub) ||
          !Number.isInteger(payload.exp)
        ) {
          throw new Error('Token incompleto');
        }

        // El nombre y el rol salen de la base de datos, no del cliente
        const user = await this.users.findOneBy({ id: payload.sub });

        if (!user) {
          throw new Error('Usuario inexistente');
        }

        socket.data.user = {
          id: user.id,
          nombre: user.nombre,
          rol: user.rol,
        };
        socket.data.exp = payload.exp;
        next();
      } catch {
        next(new Error('No autorizado'));
      }
    });
  }

  async handleConnection(socket: Socket) {
    const { id, nombre, rol } = socket.data.user;

    const entry = this.online.get(id) ?? {
      id,
      nombre,
      rol,
      conectadoDesde: new Date().toISOString(),
      sockets: new Map<string, Socket>(),
    };

    entry.sockets.set(socket.id, socket);
    this.online.set(id, entry);
    socket.join(roleRoom(entry.rol));

    // Cierra la conexión cuando vence el token con el que se abrió
    this.expirations.set(
      socket.id,
      setTimeout(
        () => socket.disconnect(true),
        Math.min(
          Math.max(socket.data.exp * 1000 - Date.now(), 0),
          2147483647,
        ),
      ),
    );

    await this.publishPresence();
  }

  async handleDisconnect(socket: Socket) {
    clearTimeout(this.expirations.get(socket.id));
    this.expirations.delete(socket.id);

    const id: number | undefined = socket.data.user?.id;
    const entry = id === undefined ? undefined : this.online.get(id);

    if (!entry?.sockets.delete(socket.id)) {
      return;
    }

    // El usuario deja de figurar solo al cerrar su última conexión
    if (entry.sockets.size === 0) {
      this.online.delete(entry.id);
    }

    await this.publishPresence();
  }

  onModuleDestroy() {
    this.expirations.forEach(timer => clearTimeout(timer));
    this.expirations.clear();
  }

  // RF-01: Envía el stock resultante a todos los usuarios conectados
  async publishStock({ usuarioId, ...update }: StockUpdate) {
    await this.syncRoles();

    // Del responsable solo se publican el identificador y el nombre
    const user = await this.users.findOneBy({ id: usuarioId });

    this.server.emit('inventory:stock-updated', {
      ...update,
      responsable: { id: usuarioId, nombre: user?.nombre ?? null },
    });
  }

  // RF-02: Alerta únicamente a las salas ADMIN y BODEGUERO
  async publishLowStock(alert: LowStockEvent) {
    // El rol se vuelve a consultar por si cambió después de conectarse
    await this.syncRoles();
    this.server
      .to([roleRoom(Role.ADMIN), roleRoom(Role.BODEGUERO)])
      .emit('inventory:low-stock', alert);
  }

  // RF-01: Envía la lista de usuarios en línea únicamente a los ADMIN
  private async publishPresence() {
    try {
      await this.syncRoles();

      this.server.to(roleRoom(Role.ADMIN)).emit(
        'users:presence-updated',
        [...this.online.values()].map(
          ({ id, nombre, rol, conectadoDesde }) => ({
            id,
            nombre,
            rol,
            conectadoDesde,
          }),
        ),
      );
    } catch (error) {
      this.logger.error(
        'No se pudo publicar la lista de usuarios en línea',
        error instanceof Error ? error.stack : String(error),
      );
    }
  }

  // Actualiza las salas si un rol cambió o un usuario ya no existe
  private async syncRoles() {
    const ids = [...this.online.keys()];

    if (ids.length === 0) {
      return;
    }

    const current = new Map(
      (await this.users.findBy({ id: In(ids) })).map(
        user => [user.id, user],
      ),
    );

    for (const id of ids) {
      const entry = this.online.get(id);

      if (!entry) {
        continue;
      }

      const user = current.get(id);

      if (!user) {
        [...entry.sockets.values()].forEach(s => s.disconnect(true));
        continue;
      }

      entry.nombre = user.nombre;

      if (entry.rol !== user.rol) {
        for (const socket of entry.sockets.values()) {
          socket.leave(roleRoom(entry.rol));
          socket.join(roleRoom(user.rol));
          socket.data.user.rol = user.rol;
        }

        entry.rol = user.rol;
      }
    }
  }
}
