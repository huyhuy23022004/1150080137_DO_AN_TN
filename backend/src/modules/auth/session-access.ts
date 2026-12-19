import { randomUUID } from 'node:crypto';
import type Redis from 'ioredis';
import { BRANCH_REQUIRED_ROLES } from '../../common/branch-scope';
import { AppError } from '../../common/errors/AppError';
import { ERROR_CODES } from '../../common/errors/error-codes';
import { HTTP_STATUS } from '../../common/http-status';
import { logger } from '../../config/logger';
import { withTransaction } from '../../db/transaction';
import { publishAccessChanged } from '../../realtime/events';
import { redisKey } from '../../utils/redis-keys';
import type { AuthRepository } from './auth.repository';
import { toPublicUser } from './auth.service';
import type { AuthUserRecord } from './auth.types';
import { permissionKey, storeUnavailable } from './refresh-token.store';
import type { AccessTokenClaims, AuthorizedAccess } from './token.service';

type Permissions = Pick<AuthUserRecord, 'ma_nguoi_dung' | 'ma_vai_tro' | 'ma_chi_nhanh' | 'trang_thai_tai_khoan'>;

function scope(user: Permissions): string {
  return [user.ma_vai_tro, user.ma_chi_nhanh ?? '-', user.trang_thai_tai_khoan].join(':') + ':';
}

function device(id: string, sid: string): string {
  return redisKey('auth', 'session', id, sid);
}

function missingBranch(user: AuthUserRecord): boolean {
  return user.ma_chi_nhanh === null && BRANCH_REQUIRED_ROLES.includes(user.ten_vai_tro);
}

function invalidSession(): AppError {
  return new AppError(HTTP_STATUS.UNAUTHORIZED, ERROR_CODES.AUTH_TOKEN_INVALID, 'Phiên không còn hiệu lực');
}

async function checked<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw storeUnavailable();
  }
}

const RETIRE = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
end
return 0`;

// The account marker names a permission generation. Each device retains its own
// sid across refresh rotations. Neither JWT timestamps nor process memory order changes.
export class SessionAccess {
  public constructor(
    private readonly redis: Redis,
    private readonly users: AuthRepository,
    private readonly ttl: number,
  ) {}

  public async authorize(claims: AccessTokenClaims): Promise<AuthorizedAccess> {
    const user = await checked(() => this.users.findUserById(claims.sub));
    if (!user || user.ten_vai_tro !== claims.ten_vai_tro || user.ma_chi_nhanh !== claims.ma_chi_nhanh ||
        !await this.active(user, claims.sid)) {
      throw invalidSession();
    }
    return { ...claims, ho_va_ten: user.ho_va_ten, tinh_thanh_chi_nhanh: user.tinh_thanh_chi_nhanh ?? null,
      profile: toPublicUser(user) };
  }

  public async active(user: AuthUserRecord, sid?: string): Promise<boolean> {
    if (!sid || user.trang_thai_tai_khoan !== 'HOAT_DONG' || missingBranch(user)) return false;
    const id = user.ma_nguoi_dung;
    const [marker, session] = await checked(() => this.redis.mget(permissionKey(id), device(id, sid)));
    return !!marker && marker.startsWith(scope(user)) && session === marker;
  }

  // Serialize issuance and refresh with the user update. Redis rotation is not retryable.
  public locked<T>(id: string, work: (user: AuthUserRecord) => Promise<T>): Promise<T> {
    return checked(() => withTransaction(async (connection) => {
      const current = await this.users.findUserById(id, connection);
      if (!current || missingBranch(current)) throw invalidSession();
      return work(current);
    }, { retries: 0 }));
  }

  public async activate(user: AuthUserRecord, sid: string, rotating: boolean): Promise<void> {
    const id = user.ma_nguoi_dung;
    const key = permissionKey(id);
    const session = device(id, sid);
    await checked(async () => {
      const tx = this.redis.multi();
      if (rotating) {
        // Never recreate an invalidated session during a refresh.
        tx.expire(key, this.ttl).expire(session, this.ttl);
      } else {
        const current = await this.redis.get(key);
        const marker = current?.startsWith(scope(user)) ? current : scope(user) + randomUUID();
        tx.set(key, marker, 'EX', this.ttl).set(session, marker, 'EX', this.ttl);
      }
      const results = await tx.exec();
      if (!results || results.some(([err, value]) => err || !value)) throw storeUnavailable();
    });
  }

  public async end(id: string, sid: string): Promise<void> {
    await checked(() => this.redis.del(device(id, sid)));
  }

  // Called under the row lock. A stale marker from a prior failed cleanup MUST
  // disappear before a change back to that scope. Never remove a live marker here.
  public async prepareChange(previous: Permissions): Promise<string | null> {
    return checked(async () => {
      const key = permissionKey(previous.ma_nguoi_dung);
      const marker = await this.redis.get(key);
      if (marker && !marker.startsWith(scope(previous))) {
        await this.redis.eval(RETIRE, 1, key, marker);
        return null;
      }
      return marker;
    });
  }

  public async committed(id: string, previous: string | null): Promise<void> {
    try {
      if (previous) await this.redis.eval(RETIRE, 1, permissionKey(id), previous);
    } catch {
      // Current SQL scope already rejects the old generation. A later login replaces it.
      logger.warn('session_generation_cleanup_failed');
    }
    await publishAccessChanged(id);
  }
}
