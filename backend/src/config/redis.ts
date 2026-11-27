import Redis, { type RedisOptions } from 'ioredis';
import { logger } from './logger';
import { config } from './env';

function buildRedisOptions(): RedisOptions {
  const tls = config.redis.tls ? { rejectUnauthorized: false } : undefined;

  const baseOptions: RedisOptions = {
    lazyConnect: true,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 2,
    connectTimeout: 5_000,
    keepAlive: 10_000,
    retryStrategy: (times) => {
      if (times > config.redis.maxRetries) {
        logger.error({ attempts: times }, 'redis_retry_limit_reached');
        return null;
      }

      return Math.min(times * 200, 3_000);
    },
    ...(tls ? { tls } : {}),
  };

  if (config.redis.url) {
    return baseOptions;
  }

  return {
    ...baseOptions,
    host: config.redis.host,
    port: config.redis.port,
    db: config.redis.db,
    ...(config.redis.password ? { password: config.redis.password } : {}),
  };
}

export const redis = config.redis.url
  ? new Redis(config.redis.url, buildRedisOptions())
  : new Redis(buildRedisOptions());

redis.on('error', (error: unknown) => {
  logger.error({ err: error }, 'redis_error');
});

let connecting: Promise<void> | null = null;

export async function connectRedis(): Promise<void> {
  if (redis.status !== 'wait' && redis.status !== 'end') {
    return;
  }

  if (!connecting) {
    connecting = redis.connect().finally(() => {
      connecting = null;
    });
  }

  await connecting;
}

export async function pingRedis(): Promise<void> {
  await connectRedis();
  await redis.ping();
}

export async function closeRedis(): Promise<void> {
  if (redis.status === 'wait' || redis.status === 'end') {
    return;
  }

  try {
    await redis.quit();
  } catch {
    redis.disconnect();
  }
}
