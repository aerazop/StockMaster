import 'reflect-metadata';
import { INestApplication, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { getRepositoryToken } from '@nestjs/typeorm';
import { io, Socket } from 'socket.io-client';
import { CorsIoAdapter } from '../src/config/socket-io.adapter';
import { Role, User } from '../src/entities/usuario.entity';
import { RealtimeGateway } from '../src/realtime/realtime.gateway';

export const ORIGIN = 'http://localhost:5173';

// Servidor Socket.IO real con usuarios simulados en lugar de MySQL
export async function startRealtime() {
  const users = new Map<number, { id: number; nombre: string; rol: Role }>([
    [1, { id: 1, nombre: 'Admin', rol: Role.ADMIN }],
    [2, { id: 2, nombre: 'Bodega', rol: Role.BODEGUERO }],
    [3, { id: 3, nombre: 'Consulta', rol: Role.CONSULTOR }],
  ]);

  const jwt = new JwtService({ secret: 'clave-solo-para-pruebas-'.repeat(2) });

  const repository = {
    findOneBy: async ({ id }: { id: number }) => {
      const user = users.get(id);
      return user ? { ...user } : null;
    },
    findBy: async () => [...users.values()].map(user => ({ ...user })),
  };

  @Module({
    providers: [
      RealtimeGateway,
      { provide: JwtService, useValue: jwt },
      { provide: getRepositoryToken(User), useValue: repository },
    ],
  })
  class TestModule {}

  const app: INestApplication = await NestFactory.create(TestModule, {
    logger: false,
  });
  app.useWebSocketAdapter(new CorsIoAdapter(app, ORIGIN));
  await app.listen(0, '127.0.0.1');

  const url = await app.getUrl();
  const clients: Socket[] = [];

  const token = (sub: number, expiresIn = 3600) =>
    jwt.sign({ sub }, { expiresIn });

  function client(
    auth: Record<string, unknown>,
    extraHeaders: Record<string, string> = {},
  ) {
    const socket = io(url, {
      auth,
      extraHeaders,
      transports: ['websocket'],
      reconnection: false,
      autoConnect: false,
      forceNew: true,
    });
    const events: { name: string; data: any }[] = [];
    socket.onAny((name, data) => events.push({ name, data }));
    clients.push(socket);

    const connected = () =>
      new Promise<void>((resolve, reject) => {
        socket.once('connect', () => resolve());
        socket.once('connect_error', reject);
        socket.connect();
      });

    const named = (name: string) =>
      events.filter(e => e.name === name).map(e => e.data);

    return { socket, events, connected, named };
  }

  async function connect(sub: number) {
    const result = client({ token: token(sub) });
    await result.connected();
    await wait();
    return result;
  }

  return {
    gateway: app.get(RealtimeGateway),
    users,
    token,
    client,
    connect,
    async close() {
      clients.forEach(c => c.disconnect());
      await wait();
      await app.close();
    },
  };
}

export const wait = (ms = 80) =>
  new Promise(resolve => setTimeout(resolve, ms));
