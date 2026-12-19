import { mkdirSync, mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { rootCertificates } from 'node:tls';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const mysql = vi.hoisted(() => ({
  createPool: vi.fn(),
  createConnection: vi.fn(),
}));

vi.mock('mysql2/promise', () => ({ default: mysql }));
vi.mock('node:fs/promises', () => ({
  readdir: async () => [{ isFile: () => true, name: '001_test.sql' }],
  readFile: async () => 'SELECT 1',
}));

const poolQuery = vi.fn();
const certificate = rootCertificates[0]!;
let directory: string;
let caFile: string;
let badCaFile: string;
let emptyCaFile: string;
let unreadableCaPath: string;
let envFile: string;

beforeAll(() => {
  directory = mkdtempSync(path.join(tmpdir(), 'mikey-tls-unit-'));
  caFile = path.join(directory, 'ca.pem');
  badCaFile = path.join(directory, 'broken.pem');
  emptyCaFile = path.join(directory, 'empty.pem');
  unreadableCaPath = path.join(directory, 'not-a-file');
  envFile = path.join(directory, 'empty.env');
  writeFileSync(caFile, certificate);
  writeFileSync(badCaFile, certificate + '\n-----BEGIN CERTIFICATE-----\ninvalid\n-----END CERTIFICATE-----');
  writeFileSync(emptyCaFile, '');
  writeFileSync(envFile, '');
  mkdirSync(unreadableCaPath);
});

afterAll(() => {
  for (const file of [caFile, badCaFile, emptyCaFile, envFile]) unlinkSync(file);
  rmdirSync(unreadableCaPath);
  rmdirSync(directory);
});

beforeEach(() => {
  vi.resetModules();
  mysql.createConnection.mockReset();
  mysql.createPool.mockReset().mockReturnValue({ pool: { on: vi.fn() }, query: poolQuery });
  poolQuery.mockReset();
  const defaults = {
    ENV_FILE: envFile,
    DB_HOST: '127.0.0.1',
    DB_PORT: '3306',
    DB_USER: 'fixture',
    DB_PASSWORD: 'fixture',
    DB_NAME: 'fixture',
    DB_TIMEZONE: 'Z',
    DB_SSL: 'false',
    DB_SSL_CA_FILE: undefined,
    REDIS_URL: undefined,
    REDIS_HOST: '127.0.0.1',
    REDIS_PORT: '6379',
    REDIS_DB: '0',
    REDIS_PASSWORD: undefined,
    REDIS_TLS: 'false',
    REDIS_TLS_CA_FILE: undefined,
  };
  for (const [name, value] of Object.entries(defaults)) vi.stubEnv(name, value);
});

afterEach(() => vi.unstubAllEnvs());

function mysqlTlsWithCa() {
  vi.stubEnv('DB_SSL', 'true');
  vi.stubEnv('DB_HOST', 'mysql.example.test');
  vi.stubEnv('DB_SSL_CA_FILE', caFile);
}

function fakeConnection() {
  return { end: vi.fn(), query: vi.fn(), execute: vi.fn().mockResolvedValue([[]]) };
}

function driverError(code: string) {
  return Object.assign(new Error('fixture connection failure'), { code });
}

describe('MySQL connection TLS', () => {
  it('passes one verified TLS policy to the pool, probe, bootstrap and runner', async () => {
    mysqlTlsWithCa();
    const bootstrap = fakeConnection();
    const runner = fakeConnection();
    mysql.createConnection
      .mockRejectedValueOnce(driverError('ER_BAD_DB_ERROR'))
      .mockResolvedValueOnce(bootstrap)
      .mockResolvedValueOnce(runner);

    const { runMigrations } = await import('../../src/db/migrator');
    await expect(runMigrations()).resolves.toEqual(['001_test.sql']);

    const { ssl } = mysql.createPool.mock.calls[0]![0];
    expect(ssl).toEqual({ ca: certificate, rejectUnauthorized: true, verifyIdentity: true });
    expect(mysql.createPool).toHaveBeenCalledWith(expect.objectContaining({
      host: 'mysql.example.test', database: 'fixture', timezone: 'Z',
    }));
    expect(mysql.createConnection).toHaveBeenCalledTimes(3);
    for (const [options] of mysql.createConnection.mock.calls) {
      expect(options.host).toBe('mysql.example.test');
      expect(options.ssl).toBe(ssl);
    }
    expect(mysql.createConnection.mock.calls.map(([options]) => options.database))
      .toEqual(['fixture', undefined, 'fixture']);
    expect(bootstrap.query).toHaveBeenCalledWith(expect.stringMatching(/^CREATE DATABASE IF NOT EXISTS/));
    expect(bootstrap.end).toHaveBeenCalledOnce();
    expect(runner.end).toHaveBeenCalledOnce();
  });

  it('keeps system trust when no CA file was specified', async () => {
    vi.stubEnv('DB_SSL', 'true');
    vi.stubEnv('DB_HOST', 'mysql.example.test');
    await import('../../src/config/database');
    expect(mysql.createPool.mock.calls[0]![0].ssl)
      .toEqual({ rejectUnauthorized: true, verifyIdentity: true });
  });

  it('preserves all plaintext connection paths when local TLS is explicitly off', async () => {
    mysql.createConnection
      .mockRejectedValueOnce(driverError('ER_BAD_DB_ERROR'))
      .mockResolvedValueOnce(fakeConnection())
      .mockResolvedValueOnce(fakeConnection());
    const { runMigrations } = await import('../../src/db/migrator');
    await expect(runMigrations()).resolves.toEqual(['001_test.sql']);
    expect(mysql.createPool.mock.calls[0]![0].ssl).toBeUndefined();
    expect(mysql.createConnection).toHaveBeenCalledTimes(3);
    for (const [options] of mysql.createConnection.mock.calls) {
      expect(options.host).toBe('127.0.0.1');
      expect(options.ssl).toBeUndefined();
    }
  });

  it.each([
    'ERR_TLS_CERT_ALTNAME_INVALID',
    'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
    'HANDSHAKE_NO_SSL_SUPPORT',
    'ER_ACCESS_DENIED_ERROR',
    'ER_DBACCESS_DENIED_ERROR',
    'ECONNREFUSED',
  ])('leaves %s as a connection error with no bootstrap or retry', async (code) => {
    mysqlTlsWithCa();
    const error = driverError(code);
    mysql.createConnection.mockRejectedValueOnce(error);
    const { runMigrations } = await import('../../src/db/migrator');
    await expect(runMigrations()).rejects.toBe(error);
    expect(mysql.createConnection).toHaveBeenCalledOnce();
    expect(poolQuery).not.toHaveBeenCalled();
  });

  it('does not bootstrap when closing a successful probe fails', async () => {
    mysqlTlsWithCa();
    const probe = fakeConnection();
    probe.end.mockRejectedValueOnce(driverError('ER_BAD_DB_ERROR'));
    mysql.createConnection.mockResolvedValueOnce(probe);
    const { runMigrations } = await import('../../src/db/migrator');
    await expect(runMigrations()).rejects.toMatchObject({ code: 'ER_BAD_DB_ERROR' });
    expect(mysql.createConnection).toHaveBeenCalledOnce();
    expect(poolQuery).not.toHaveBeenCalled();
  });

  it.each(['bootstrap', 'runner'])('propagates TLS failure in the %s without fallback', async (phase) => {
    mysqlTlsWithCa();
    const probe = fakeConnection();
    const error = driverError('ERR_TLS_CERT_ALTNAME_INVALID');
    if (phase === 'bootstrap') {
      mysql.createConnection.mockRejectedValueOnce(driverError('ER_BAD_DB_ERROR'));
    } else {
      mysql.createConnection.mockResolvedValueOnce(probe);
    }
    mysql.createConnection.mockRejectedValueOnce(error);
    const { runMigrations } = await import('../../src/db/migrator');
    await expect(runMigrations()).rejects.toBe(error);
    expect(mysql.createConnection).toHaveBeenCalledTimes(2);
    expect(mysql.createConnection.mock.calls[1]![0].ssl).toMatchObject({ rejectUnauthorized: true });
    expect(poolQuery).toHaveBeenCalledTimes(phase === 'bootstrap' ? 0 : 1);
  });

  it('requires a DNS host when TLS is enabled', async () => {
    vi.stubEnv('DB_SSL', 'true');
    await expect(import('../../src/config/database')).rejects.toThrow('DB_HOST');
    expect(mysql.createPool).not.toHaveBeenCalled();
  });
});

describe('Redis connection TLS', () => {
  it.each(['rediss', 'redis'])('verifies the %s URL host on the main client and Pub/Sub duplicates', async (scheme) => {
    vi.stubEnv('REDIS_URL', `${scheme}://fixture:fixture%40pass@cache.example.test:6380/2?db=3`);
    vi.stubEnv('REDIS_HOST', 'unused.example.test');
    vi.stubEnv('REDIS_TLS', scheme === 'rediss' ? 'false' : 'true');
    vi.stubEnv('REDIS_TLS_CA_FILE', caFile);
    const { redis } = await import('../../src/config/redis');
    const publisher = redis.duplicate();
    const subscriber = redis.duplicate();

    for (const client of [redis, publisher, subscriber]) {
      expect(client.status).toBe('wait');
      expect(client.options).toMatchObject({
        host: 'cache.example.test',
        port: 6380,
        db: 2,
        username: 'fixture',
        password: 'fixture@pass',
        tls: { servername: 'cache.example.test', rejectUnauthorized: true, ca: certificate },
        enableOfflineQueue: false,
        connectTimeout: 5_000,
        maxRetriesPerRequest: 2,
      });
    }
  });

  it('keeps system trust and DB/auth settings for TLS with a separate host and port', async () => {
    vi.stubEnv('REDIS_TLS', 'true');
    vi.stubEnv('REDIS_HOST', 'cache.example.test');
    vi.stubEnv('REDIS_PORT', '6380');
    vi.stubEnv('REDIS_DB', '4');
    vi.stubEnv('REDIS_PASSWORD', 'fixture');
    const { redis } = await import('../../src/config/redis');
    expect(redis.options).toMatchObject({ host: 'cache.example.test', port: 6380, db: 4, password: 'fixture' });
    expect(redis.options.tls).toEqual({ servername: 'cache.example.test', rejectUnauthorized: true });
  });

  it.each([undefined, 'redis://127.0.0.1:6379/0'])('keeps plaintext for local Redis (%s)', async (url) => {
    vi.stubEnv('REDIS_URL', url);
    const { redis } = await import('../../src/config/redis');
    expect(redis.options.host).toBe('127.0.0.1');
    expect(redis.options.tls).toBeUndefined();
    expect(redis.duplicate().options.tls).toBeUndefined();
  });

  it.each([
    { url: 'redis://cache.example.test?tls=false', tls: 'false' },
    { url: 'rediss://cache.example.test?path=%2Fcache.sock', tls: 'false' },
    { url: '/cache.sock', tls: 'true' },
    { url: '6379', tls: 'true' },
    { url: 'rediss://127.0.0.1:6380', tls: 'false' },
  ])('rejects ambiguous TLS or a destination without a DNS host ($url)', async ({ url, tls }) => {
    vi.stubEnv('REDIS_URL', url);
    vi.stubEnv('REDIS_TLS', tls);
    await expect(import('../../src/config/redis')).rejects.toThrow(/Redis TLS|REDIS_URL/);
  });
});

describe('TLS configuration errors', () => {
  it.each(['mysql', 'redis'])('fails closed for invalid, missing, empty or unreadable %s CA files', async (service) => {
    const caVariable = service === 'mysql' ? 'DB_SSL_CA_FILE' : 'REDIS_TLS_CA_FILE';
    vi.stubEnv('DB_HOST', 'mysql.example.test');
    vi.stubEnv('DB_SSL', 'true');
    vi.stubEnv('REDIS_HOST', 'cache.example.test');
    vi.stubEnv('REDIS_TLS', 'true');

    for (const file of [badCaFile, emptyCaFile, unreadableCaPath, path.join(directory, 'missing.pem'), '']) {
      vi.resetModules();
      vi.stubEnv(caVariable, file);
      const load = service === 'mysql'
        ? import('../../src/config/database')
        : import('../../src/config/redis');
      await expect(load).rejects.toThrow(caVariable);
      expect(mysql.createPool).not.toHaveBeenCalled();
    }
  });

  it.each(['DB_SSL', 'REDIS_TLS'])('rejects invalid %s instead of using its plaintext default', async (name) => {
    vi.stubEnv(name, 'invalid');
    await expect(import('../../src/config/env')).rejects.toThrow(`${name} must be a boolean`);
  });

  it.each(['DB_SSL_CA_FILE', 'REDIS_TLS_CA_FILE'])('requires TLS when %s was supplied', async (name) => {
    vi.stubEnv(name, caFile);
    await expect(import('../../src/config/env')).rejects.toThrow(`${name} requires`);
  });
});
