import { INestApplicationContext } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import type { ServerOptions } from 'socket.io';
import { createCorsOptions } from './cors.config';

// Aplica al Gateway de WebSockets la misma lista CORS_ORIGINS de la API
export class CorsIoAdapter extends IoAdapter {
  private readonly cors: ReturnType<typeof createCorsOptions>;

  constructor(app: INestApplicationContext, origins: string) {
    super(app);
    this.cors = createCorsOptions(origins);
  }

  createIOServer(port: number, options?: ServerOptions) {
    return super.createIOServer(port, {
      ...options,
      cors: this.cors,

      // CORS no protege el transporte websocket: se valida Origin aquí
      allowRequest: (request, callback) => {
        this.cors.origin(request.headers.origin, (_, allowed) =>
          callback(null, allowed === true),
        );
      },
    } as ServerOptions);
  }
}
