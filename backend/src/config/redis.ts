import Redis, { type RedisOptions } from 'ioredis';
import { logger } from './logger';
import { config } from './env';
import { verifiedTlsOptions } from './connection-tls';

function parseRedisUrl(value: string | null): URL | undefined {
  if (!value) return undefined;

  const hasScheme = /^rediss?:\/\//i.test(value);
  const shorthand = !hasScheme && !value.startsWith('//');
  let url: URL;
  try {
    // Match the host parsing used by ioredis for explicit and shorthand URLs.
    url = new URL(hasScheme ? value : shorthand ? `redis://${value}` : `redis:${value}`);
  } catch {
    throw new Error('REDIS_URL is invalid');
  }
  // ioredis also accepts port-only shorthand and treats a bare path as a Unix socket.
  const usesAlternateDestination = url.searchParams.has('path') ||
    (shorthand && (Number.isInteger(Number.parseFloat(value)) || url.pathname.length > 1));
  if (url.searchParams.has('tls') || (config.redis.tls && usesAlternateDestination)) {
    throw new Error('Configure Redis TLS with REDIS_TLS or rediss://, using a TCP destination');
  }
  return url;
}

function buildRedisOptions(): RedisOptions {
  const url = parseRedisUrl(config.redis.url);
  const servername = url ? url.hostname : config.redis.host;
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
  };

  if (config.redis.tls) {
    baseOptions.tls = {
      ...verifiedTlsOptions(
        servername,
        url ? 'REDIS_URL' : 'REDIS_HOST',
        config.redis.caFile,
        'REDIS_TLS_CA_FILE',
      ),
      servername,
    };
  }

  if (url) {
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
