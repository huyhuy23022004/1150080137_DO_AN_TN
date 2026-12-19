import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes, randomInt } from 'node:crypto';
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import Redis from 'ioredis';
import mysql, { type Connection, type RowDataPacket } from 'mysql2/promise';
import { vi } from 'vitest';

function launch(executable: string, args: string[]) {
  const child = spawn(executable, args, { windowsHide: true });
  let output = '';
  let failed = false;
  child.stdout?.on('data', (part) => { output = (output + part).slice(-8_000); });
  child.stderr?.on('data', (part) => { output = (output + part).slice(-8_000); });
  child.on('error', () => { failed = true; });
  return {
    child,
    async ready(pattern: RegExp, label: string) {
      for (let tick = 0; tick < 400 && !failed && child.exitCode === null; tick++) {
        if (pattern.test(output)) return;
        await delay(50);
      }
      // Process command lines contain throwaway credentials. Avoid echoing them on failure.
      throw new Error(`${label} did not become ready (exit ${child.exitCode})`);
    },
  };
}

async function exit(child: ChildProcess | undefined) {
  if (!child?.pid || child.exitCode !== null || child.signalCode) return;
  const stopped = new Promise<void>((resolve) => child.once('exit', () => resolve()));
  child.kill();
  await Promise.race([stopped, delay(8_000, undefined, { ref: false })]);
  if (child.exitCode === null && !child.signalCode) throw new Error('Temporary process still running');
}

export async function startIsolatedSeatBooking() {
  const mysqld = process.env.SEAT_BOOKING_MYSQLD;
  if (!mysqld) throw new Error('SEAT_BOOKING_MYSQLD must point to an installed MySQL server binary');

  const tempRoot = await realpath(tmpdir());
  const temp = await realpath(await mkdtemp(path.join(tempRoot, 'mikey-seat-1e-')));
  const mysqlPort = randomInt(49152, 57500);
  const redisPort = randomInt(57500, 65535);
  const suffix = randomBytes(6).toString('hex');
  const database = `mikey_1e_${suffix}`;
  const user = `test_${suffix}`;
  const secret = randomBytes(24).toString('hex');
  const redisSecret = randomBytes(24).toString('hex');
  const pidFile = path.join(temp, 'mysql.pid');
  let sql: ChildProcess | undefined;
  let bootstrap: ChildProcess | undefined;
  let redisProcess: ChildProcess | undefined;
  let root: Connection | undefined;
  let checkRedis: Redis | undefined;
  const stop = async () => {
    checkRedis?.disconnect();
    if (root) {
      await root.query('SHUTDOWN').catch(() => undefined);
      await root.end().catch(() => undefined);
    }
    await exit(bootstrap);
    await exit(sql);
    await exit(redisProcess);
    if (path.dirname(temp) !== tempRoot || !path.basename(temp).startsWith('mikey-seat-1e-')) {
      throw new Error('Refusing to remove an unexpected temporary directory');
    }
    await rm(temp, { recursive: true, force: true, maxRetries: 12, retryDelay: 150 });
    vi.unstubAllEnvs();
    process.stdout.write('Đợt 1E: đã dọn tiến trình và thư mục dữ liệu tạm\n');
  };

  try {
    const init = launch(mysqld, [
      '--no-defaults', '--initialize-insecure', '--console', `--datadir=${temp}`,
      '--innodb-buffer-pool-size=64M',
    ]);
    bootstrap = init.child;
    await new Promise<void>((resolve, reject) => {
      bootstrap!.once('error', () => reject(new Error('Unable to start MySQL initialization')));
      bootstrap!.once('exit', (code) => code === 0 ? resolve() : reject(new Error(`MySQL initialization failed (${code})`)));
    });
    const serverUuid = (await readFile(path.join(temp, 'auto.cnf'), 'utf8')).match(/server-uuid=([^\r\n]+)/)?.[1];
    if (!serverUuid) throw new Error('Missing UUID for initialized MySQL instance');
    const sqlRuntime = launch(mysqld, [
      '--no-defaults', '--no-monitor', '--console', `--datadir=${temp}`, `--pid-file=${pidFile}`,
      '--bind-address=127.0.0.1', `--port=${mysqlPort}`, '--mysqlx=OFF', '--skip-log-bin',
      '--innodb-buffer-pool-size=64M',
    ]);
    sql = sqlRuntime.child;
    await sqlRuntime.ready(/ready for connections/i, 'MySQL');
    if ((await readFile(pidFile, 'utf8')).trim() !== String(sql.pid)) {
      throw new Error('MySQL PID does not belong to the test process');
    }
    const candidate = await mysql.createConnection({
      host: '127.0.0.1', port: mysqlPort, user: 'root', connectTimeout: 5_000,
    });
    const [identity] = await candidate.query<RowDataPacket[]>(
      'SELECT @@server_uuid AS uuid, @@datadir AS directory, @@port AS port, VERSION() AS version',
    );
    const instance = identity[0]!;
    if (instance.uuid !== serverUuid || Number(instance.port) !== mysqlPort ||
        await realpath(String(instance.directory)) !== temp) {
      await candidate.end();
      throw new Error('MySQL UUID, port or data directory mismatch');
    }
    root = candidate;

    const redisRuntime = launch('redis-server', [
      '--bind', '127.0.0.1', '--port', String(redisPort), '--save', process.platform === 'win32' ? '""' : '',
      '--appendonly', 'no', '--requirepass', redisSecret,
    ]);
    redisProcess = redisRuntime.child;
    await redisRuntime.ready(/ready to accept connections/i, 'Redis');
    checkRedis = new Redis({ host: '127.0.0.1', port: redisPort, password: redisSecret, lazyConnect: true,
      retryStrategy: () => null, connectTimeout: 5_000 });
    await checkRedis.connect();
    const info = await checkRedis.info('server');
    const save = await checkRedis.config('GET', 'save');
    const appendonly = await checkRedis.config('GET', 'appendonly');
    if (info.match(/process_id:(\d+)/)?.[1] !== String(redisProcess.pid) ||
        !Array.isArray(save) || save[1] !== '' || !Array.isArray(appendonly) || appendonly[1] !== 'no') {
      throw new Error('Redis PID or persistence mismatch');
    }
    try {
      await root.query(`CREATE DATABASE ${database} CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
      await root.query('CREATE USER ?@? IDENTIFIED BY ?', [user, '127.0.0.1', secret]);
      await root.query(`GRANT ALL PRIVILEGES ON ${database}.* TO ?@?`, [user, '127.0.0.1']);
    } catch {
      throw new Error('Unable to provision the isolated database and user');
    }

    const vars = {
      NODE_ENV: 'test', ENV_FILE: path.join(temp, 'no-project-env'), DB_HOST: '127.0.0.1',
      DB_PORT: String(mysqlPort), DB_USER: user, DB_PASSWORD: secret, DB_NAME: database,
      DB_SSL: 'false', DB_TIMEZONE: 'Z', REDIS_URL: '', REDIS_HOST: '127.0.0.1',
      REDIS_PORT: String(redisPort), REDIS_PASSWORD: redisSecret, REDIS_DB: '0', REDIS_TLS: 'false',
      REDIS_KEY_PREFIX: `1e:${suffix}:`, REDIS_MAX_RETRIES: '1', LOG_LEVEL: 'silent',
      TRIP_BOOKING_CLOSE_MINUTES: '30', MAX_SEATS_PER_ORDER: '5', SEAT_LOCK_TTL_SECONDS: '300',
      PAYMENT_TIMEOUT_MINUTES: '15', SMTP_HOST: '', SMTP_USER: '', SMTP_PASS: '',
    };
    for (const [key, value] of Object.entries(vars)) vi.stubEnv(key, value);
    const redisVersion = info.match(/redis_version:([^\r\n]+)/)?.[1];
    process.stdout.write(
      `Đợt 1E: MySQL ${instance.version} 127.0.0.1:${mysqlPort}/${database}, ` +
      `Redis ${redisVersion} 127.0.0.1:${redisPort}\n`,
    );
    return { database, mysqlPort, redisPort, serverUuid, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}
