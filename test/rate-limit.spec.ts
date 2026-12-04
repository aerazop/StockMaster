import 'reflect-metadata';
import { Controller, Get, INestApplication, Module } from '@nestjs/common';
import { APP_GUARD, NestFactory } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AuthController } from '../src/auth/auth.controller';
import { AuthService } from '../src/auth/auth.service';
import {
  createRateLimitKey,
  generateRateLimitKey,
  readRateLimitConfig,
} from '../src/config/rate-limit.config';

const rateLimitConfig = readRateLimitConfig({});

@Controller('probe')
class RateLimitProbeController {
  @Get('first')
  first() {
    return { ok: true };
  }

  @Get('second')
  second() {
    return { ok: true };
  }
}

@Module({
  imports: [
    ThrottlerModule.forRoot({
      throttlers: [
        {
          limit: rateLimitConfig.RATE_LIMIT_LIMIT,
          ttl: rateLimitConfig.RATE_LIMIT_TTL_MS,
        },
      ],
      generateKey: generateRateLimitKey,
    }),
  ],
  controllers: [AuthController, RateLimitProbeController],
  providers: [
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
    {
      provide: AuthService,
      useValue: { login: jest.fn().mockResolvedValue({ token: 'test' }) },
    },
  ],
})
class RateLimitTestModule {}

describe('Rate Limit HTTP', () => {
  let app: INestApplication | undefined;
  let baseUrl: string;
  const originalLoginLimit = process.env.LOGIN_RATE_LIMIT_LIMIT;
  const originalLoginTtl = process.env.LOGIN_RATE_LIMIT_TTL_MS;

  beforeAll(async () => {
    process.env.LOGIN_RATE_LIMIT_LIMIT = '5';
    process.env.LOGIN_RATE_LIMIT_TTL_MS = '60000';

    const runningApp = await NestFactory.create(RateLimitTestModule, {
      logger: false,
    });
    app = runningApp;
    runningApp.setGlobalPrefix('api');
    await runningApp.listen(0, '127.0.0.1');

    const address = runningApp.getHttpServer().address();
    if (!address || typeof address === 'string') {
      throw new Error('No se pudo determinar el puerto de pruebas');
    }
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    await app?.close();
    if (originalLoginLimit === undefined) {
      delete process.env.LOGIN_RATE_LIMIT_LIMIT;
    } else {
      process.env.LOGIN_RATE_LIMIT_LIMIT = originalLoginLimit;
    }
    if (originalLoginTtl === undefined) {
      delete process.env.LOGIN_RATE_LIMIT_TTL_MS;
    } else {
      process.env.LOGIN_RATE_LIMIT_TTL_MS = originalLoginTtl;
    }
  });

  it('allows 100 requests per route and tracks other routes separately', async () => {
    const firstRouteResponses: Response[] = [];
    for (let attempt = 0; attempt < 101; attempt += 1) {
      firstRouteResponses.push(await fetch(`${baseUrl}/api/probe/first`));
    }

    expect(
      firstRouteResponses
        .slice(0, 100)
        .every((response) => response.status === 200),
    ).toBe(true);
    expect(firstRouteResponses[100].status).toBe(429);
    expect(firstRouteResponses[100].headers.get('retry-after')).not.toBeNull();
    expect((await fetch(`${baseUrl}/api/probe/second`)).status).toBe(200);
  });

  it('allows five login attempts per minute and returns Retry-After on 429', async () => {
    const responses = [];
    for (let attempt = 0; attempt < 6; attempt += 1) {
      responses.push(
        await fetch(`${baseUrl}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
        }),
      );
    }

    expect(responses.slice(0, 5).map((response) => response.status)).toEqual([
      200, 200, 200, 200, 200,
    ]);
    expect(responses[5].status).toBe(429);
    expect(responses[5].headers.get('retry-after')).not.toBeNull();
  });
});

describe('Configuracion de Rate Limit', () => {
  it('creates independent keys for each IP and route', () => {
    const key = createRateLimitKey(
      'GET',
      '/api/probe/first',
      '192.0.2.1',
      'default',
    );

    expect(
      createRateLimitKey(
        'GET',
        '/api/probe/first',
        '192.0.2.2',
        'default',
      ),
    ).not.toBe(key);
    expect(
      createRateLimitKey(
        'GET',
        '/api/probe/second',
        '192.0.2.1',
        'default',
      ),
    ).not.toBe(key);
  });

  it('defaults to 100 global and five login requests per minute', () => {
    expect(readRateLimitConfig({})).toEqual({
      RATE_LIMIT_LIMIT: 100,
      RATE_LIMIT_TTL_MS: 60_000,
      LOGIN_RATE_LIMIT_LIMIT: 5,
      LOGIN_RATE_LIMIT_TTL_MS: 60_000,
    });
  });

  it('uses environment values and rejects invalid limits', () => {
    expect(
      readRateLimitConfig({
        RATE_LIMIT_LIMIT: '40',
        RATE_LIMIT_TTL_MS: '30000',
        LOGIN_RATE_LIMIT_LIMIT: '3',
        LOGIN_RATE_LIMIT_TTL_MS: '15000',
      }),
    ).toEqual({
      RATE_LIMIT_LIMIT: 40,
      RATE_LIMIT_TTL_MS: 30000,
      LOGIN_RATE_LIMIT_LIMIT: 3,
      LOGIN_RATE_LIMIT_TTL_MS: 15000,
    });

    expect(() =>
      readRateLimitConfig({ RATE_LIMIT_LIMIT: '0' }),
    ).toThrow('RATE_LIMIT_LIMIT debe ser un entero positivo');
  });
});
