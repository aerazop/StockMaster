import { createHash } from 'node:crypto';
import { ExecutionContext } from '@nestjs/common';

export interface RateLimitConfig {
  RATE_LIMIT_LIMIT: number;
  RATE_LIMIT_TTL_MS: number;
  LOGIN_RATE_LIMIT_LIMIT: number;
  LOGIN_RATE_LIMIT_TTL_MS: number;
}

function readPositiveInteger(
  env: Record<string, string | undefined>,
  name: keyof RateLimitConfig,
  defaultValue: number,
): number {
  const rawValue = env[name];
  const value =
    rawValue === undefined || rawValue.trim() === ''
      ? defaultValue
      : Number(rawValue);

  if (!Number.isSafeInteger(value) || value < 1) {
    throw new Error(`${name} debe ser un entero positivo`);
  }

  return value;
}

export function readRateLimitConfig(
  env: Record<string, string | undefined>,
): RateLimitConfig {
  return {
    RATE_LIMIT_LIMIT: readPositiveInteger(env, 'RATE_LIMIT_LIMIT', 100),
    RATE_LIMIT_TTL_MS: readPositiveInteger(env, 'RATE_LIMIT_TTL_MS', 60_000),
    LOGIN_RATE_LIMIT_LIMIT: readPositiveInteger(
      env,
      'LOGIN_RATE_LIMIT_LIMIT',
      5,
    ),
    LOGIN_RATE_LIMIT_TTL_MS: readPositiveInteger(
      env,
      'LOGIN_RATE_LIMIT_TTL_MS',
      60_000,
    ),
  };
}

export function createRateLimitKey(
  method: string,
  route: string,
  tracker: string,
  throttlerName: string,
): string {
  return createHash('sha256')
    .update(`${method}:${route}:${tracker}:${throttlerName}`)
    .digest('hex');
}

export function generateRateLimitKey(
  context: ExecutionContext,
  tracker: string,
  throttlerName: string,
): string {
  const request = context.switchToHttp().getRequest<{
    method: string;
    baseUrl?: string;
    route?: { path: string | string[] };
  }>();
  const routePath = request.route?.path;
  const route =
    routePath === undefined
      ? `${context.getClass().name}.${context.getHandler().name}`
      : `${request.baseUrl ?? ''}${
          Array.isArray(routePath) ? routePath.join('|') : routePath
        }`;

  return createRateLimitKey(request.method, route, tracker, throttlerName);
}
