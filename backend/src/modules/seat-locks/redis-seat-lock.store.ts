import type Redis from 'ioredis';
import {
  holdExtensionKey,
  seatLockKey,
  holdMetaKey,
  holdSessionKey,
  redisKey,
  tripSeatLockPattern,
  tripSeatLockPrefix,
} from '../../utils/redis-keys';
import type { AcquireOptions, SeatAcquireResult, SeatLockStorePort, TripSeatLock } from './seat-locks.types';

// Used only after the session contains at least one live lock.
const RAISE_SESSION_TTL = `
local function raiseSessionTtl(sessionKey, ttl)
  if redis.call('PTTL', sessionKey) < ttl then
    redis.call('PEXPIRE', sessionKey, ttl)
  end
end
`;

const ACQUIRE_SCRIPT = `
${RAISE_SESSION_TTL}
-- Seat keys followed by the owner session and trip extension keys.
-- ARGV: full ref, TTL, owner, member prefix, seat key prefix, mode, limit.
local n = #KEYS - 2
local ref, ttl, owner = ARGV[1], tonumber(ARGV[2]), ARGV[3]
local memberPrefix, lockPrefix = ARGV[4], ARGV[5]
local restore = ARGV[6] == 'restore'
local sessionKey, extensionKey = KEYS[n+1], KEYS[n+2]
local active = {}
local stale = {}
local count = 0
local remaining = nil
local added = {}

for _, member in ipairs(redis.call('SMEMBERS', sessionKey)) do
  if string.sub(member, 1, #memberPrefix) == memberPrefix then
    local seat, suffix = string.match(string.sub(member, #memberPrefix + 1), '^([^:]+)(.*)$')
    if seat and redis.call('GET', lockPrefix .. seat) == owner .. suffix
      and redis.call('PTTL', lockPrefix .. seat) > 0 then
      if not active[seat] then count = count + 1 end
      active[seat] = true
    else
      table.insert(stale, member)
    end
  end
end

local hasActive = count > 0
for i = 1, n do
  local current = redis.call('GET', KEYS[i])
  local seat = string.sub(KEYS[i], #lockPrefix + 1)
  if current then
    local pttl = redis.call('PTTL', KEYS[i])
    if current ~= ref or pttl <= 0 then return {0, i} end
    remaining = math.min(remaining or pttl, pttl)
    hasActive = true
  else
    if restore and redis.call('EXISTS', 'released:' .. KEYS[i] .. ':' .. ref) == 1 then
      return {0, i}
    end
    table.insert(added, i)
    remaining = math.min(remaining or ttl, ttl)
  end
  if not active[seat] then
    active[seat] = true
    count = count + 1
  end
end

-- A rejected batch performs no writes, including TTL and extension metadata.
if not restore and count > tonumber(ARGV[7]) then return {2, 0} end

for _, member in ipairs(stale) do redis.call('SREM', sessionKey, member) end
for _, i in ipairs(added) do redis.call('SET', KEYS[i], ref, 'PX', ttl) end
local suffix = string.sub(ref, #owner + 1)
local longest = 0
for i = 1, n do
  local seat = string.sub(KEYS[i], #lockPrefix + 1)
  redis.call('SADD', sessionKey, memberPrefix .. seat .. suffix)
  longest = math.max(longest, redis.call('PTTL', KEYS[i]))
end
raiseSessionTtl(sessionKey, longest)

if not restore and #added > 0 then
  if not hasActive then
    redis.call('SET', extensionKey, '0', 'PX', ttl)
  elseif redis.call('EXISTS', extensionKey) == 1 then
    raiseSessionTtl(extensionKey, ttl)
  end
end

local result = {1, remaining}
for _, i in ipairs(added) do table.insert(result, i) end
return result
`;

const RELEASE_SCRIPT = `
-- Last two keys are the session and the trip extension counter.
-- ARGV: mode, trip prefix, then (seat, expected lock value, session member).
local n = #KEYS - 2
local released = {}
for i = 1, n do
  local seat, expected, member = ARGV[3*i], ARGV[3*i+1], ARGV[3*i+2]
  local current = redis.call('GET', KEYS[i])
  if ARGV[1] == 'expire' then
    -- Expiry is Redis' responsibility. A stale sweep must never DEL a live lock.
    if not current then
      table.insert(released, seat)
    end
  elseif current == expected then
    local ttl = redis.call('PTTL', KEYS[i])
    if redis.call('DEL', KEYS[i]) == 1 then
      redis.call('SET', 'released:' .. KEYS[i] .. ':' .. expected, '1', 'PX', math.max(1000, ttl))
      table.insert(released, seat)
      current = false
    end
  end
  if not current or current ~= expected then
    redis.call('SREM', KEYS[n+1], member)
  end
end
for _, member in ipairs(redis.call('SMEMBERS', KEYS[n+1])) do
  if string.sub(member, 1, #ARGV[2]) == ARGV[2] then
    return released
  end
end
redis.call('DEL', KEYS[n+2])
return released
`;

const EXTEND_SCRIPT = `
${RAISE_SESSION_TTL}
local n = #KEYS - 1
for i = 1, n do
  if redis.call('GET', KEYS[i]) ~= ARGV[1+i] then
    return 0
  end
end
for i = 1, n do
  redis.call('PEXPIRE', KEYS[i], ARGV[1])
end
raiseSessionTtl(KEYS[n+1], tonumber(ARGV[1]))
return 1
`;

const VERIFY_BOOKING_SCRIPT = `
-- ARGV: minimum remaining milliseconds, then one exact lock reference per seat.
-- Read the entire batch atomically without changing any deadline.
local minimum = tonumber(ARGV[1])
local invalid = {}
for i = 1, #KEYS do
  if redis.call('GET', KEYS[i]) ~= ARGV[i+1] or redis.call('PTTL', KEYS[i]) < minimum then
    table.insert(invalid, i - 1)
  end
end
return invalid
`;

// A session can outlive one of its seats if the owner selects another later.
// Keep only current generations when taking a snapshot for extend/releaseAll.
const SESSION_MEMBERS_SCRIPT = `
local active = {}
for _, member in ipairs(redis.call('SMEMBERS', KEYS[1])) do
  local trip, seat, suffix = string.match(member, '^(%d+):([^:]+)(.*)$')
  if trip and redis.call('GET', ARGV[1] .. trip .. ':' .. seat) == ARGV[2] .. suffix then
    table.insert(active, member)
  else
    redis.call('SREM', KEYS[1], member)
  end
end
return active
`;

const TRY_INCREMENT_EXTENSION_SCRIPT = `
-- KEYS[1]: extension counter; ARGV[1]: max extensions; ARGV[2]: ttl_seconds
local current = tonumber(redis.call('GET', KEYS[1]) or '0')
local maxExtensions = tonumber(ARGV[1])
if current >= maxExtensions then
  return {0, current}
end
current = redis.call('INCR', KEYS[1])
redis.call('EXPIRE', KEYS[1], tonumber(ARGV[2]))
return {1, current}
`;

function parseAcquireResult(raw: unknown, seats: string[]): SeatAcquireResult {
  if (!Array.isArray(raw) || raw.length < 2) {
    throw new Error('Unexpected Redis seat lock response');
  }

  const [status, value, ...indices] = raw as number[];
  if (status === 1 && value !== undefined && value > 0) {
    const addedSeats = indices.map((index) => seats[index - 1]!);
    if (addedSeats.some((seat) => !seat)) throw new Error('Invalid acquired seat index');
    return { ok: true, addedSeats, remainingMs: value };
  }
  if (status === 2) return { ok: false, limitExceeded: true };
  const conflictSeat = value !== undefined ? seats[value - 1] : undefined;
  if (status !== 0 || !conflictSeat) throw new Error('Invalid seat lock conflict index');
  return { ok: false, conflictSeat };
}

export class RedisSeatLockStore implements SeatLockStorePort {
  public constructor(private readonly client: Redis) {}

  public async acquire(
    tripId: number,
    seats: string[],
    ref: string,
    ttlMs: number,
    options: AcquireOptions,
  ): Promise<SeatAcquireResult> {
    if (!seats.length) throw new Error('Empty seat lock batch');
    const owner = ref.split(':')[0]!;
    const keys = seats.map((seat) => seatLockKey(tripId, seat));
    const restore = 'restore' in options;
    const raw = await this.client.eval(
      ACQUIRE_SCRIPT, keys.length + 2, ...keys, holdSessionKey(owner), holdExtensionKey(owner, tripId),
      ref, ttlMs, owner, `${tripId}:`, tripSeatLockPrefix(tripId),
      restore ? 'restore' : 'hold', restore ? 0 : options.maxSeats,
    );
    return parseAcquireResult(raw, seats);
  }

  public async release(
    tripId: number,
    seats: string[],
    ownerRef: string,
    lockRefs: string[],
    mode: 'release' | 'expire' = 'release',
  ): Promise<string[]> {
    if (!seats.length) return [];
    const keys = seats.map((seat) => seatLockKey(tripId, seat));
    const args = seats.flatMap((seat, i) => {
      const ref = lockRefs[i];
      if (!ref || ref.split(':')[0] !== ownerRef) throw new Error('Invalid seat lock reference');
      return [seat, ref, `${tripId}:${seat}${ref.slice(ownerRef.length)}`];
    });
    const raw = await this.client.eval(
      RELEASE_SCRIPT, keys.length + 2, ...keys,
      holdSessionKey(ownerRef), holdExtensionKey(ownerRef, tripId),
      mode, `${tripId}:`, ...args,
    );
    if (!Array.isArray(raw)) throw new Error('Invalid seat release response');
    return raw.map(String);
  }

  public async cleanupExpired(tripId: number, seat: string, lockRef: string): Promise<boolean> {
    const ownerRef = lockRef.split(':')[0]!;
    const expired = await this.release(tripId, [seat], ownerRef, [lockRef], 'expire');
    return expired.length === 1;
  }

  public async extend(keys: string[], lockRefs: string[], ttlMs: number): Promise<boolean> {
    if (keys.length === 0) {
      return false;
    }

    const owner = lockRefs[0]?.split(':')[0];
    if (!owner) throw new Error('Invalid seat lock reference');
    const raw = await this.client.eval(
      EXTEND_SCRIPT, keys.length + 1, ...keys, holdSessionKey(owner), ttlMs, ...lockRefs,
    );
    return Number(raw) === 1;
  }

  public async findInvalidBookingLocks(
    keys: string[],
    refs: string[],
    minimumTtlMs: number,
  ): Promise<number[]> {
    if (!keys.length || keys.length !== refs.length) throw new Error('Invalid booking lock batch');
    const raw = await this.client.eval(
      VERIFY_BOOKING_SCRIPT, keys.length, ...keys, minimumTtlMs, ...refs,
    );
    if (!Array.isArray(raw) || raw.some((i) => !Number.isInteger(i) || i < 0 || i >= keys.length)) {
      throw new Error('Invalid booking lock response');
    }
    return raw;
  }

  public async getOwners(keys: string[]): Promise<Array<string | null>> {
    if (keys.length === 0) {
      return [];
    }

    return this.client.mget(...keys);
  }

  public async getTripLocks(tripId: number, seatCodes?: string[]): Promise<TripSeatLock[]> {
    const pattern = tripSeatLockPattern(tripId);
    const prefix = tripSeatLockPrefix(tripId);
    const keys = seatCodes?.map(code => seatLockKey(tripId, code)) ?? [];
    if (!seatCodes) {
      let cursor = '0';
      do {
        const [nextCursor, batch] = await this.client.scan(cursor, 'MATCH', pattern, 'COUNT', 200);
        cursor = nextCursor;
        keys.push(...batch);
      } while (cursor !== '0');
    }

    const locks = await Promise.all(
      keys.map(async (key) => {
        const [owner, ttl] = await Promise.all([this.client.get(key), this.client.pttl(key)]);
        if (!owner || ttl <= 0) {
          return null;
        }

        return {
          ky_hieu_ghe: key.slice(prefix.length),
          owner_ref: owner,
          ttl_ms: ttl,
        };
      }),
    );

    return locks.filter((lock): lock is TripSeatLock => lock !== null);
  }


  public async getSessionMembers(ownerRef: string): Promise<string[]> {
    const members = await this.client.eval(
      SESSION_MEMBERS_SCRIPT, 1, holdSessionKey(ownerRef), redisKey('seatlock', ''), ownerRef,
    );
    if (!Array.isArray(members)) throw new Error('Invalid seat session response');
    return members.map(String);
  }

  public async saveMeta(ownerRef: string, meta: string, ttlSeconds: number): Promise<void> {
    await this.client.set(holdMetaKey(ownerRef), meta, 'EX', ttlSeconds);
  }


  public async getExtensionCount(ownerRef: string, tripId: number): Promise<number> {
    const count = Number(await this.client.get(holdExtensionKey(ownerRef, tripId)));
    return Number.isFinite(count) && count > 0 ? count : 0;
  }

  public async tryIncrementExtension(
    ownerRef: string,
    tripId: number,
    maxExtensions: number,
    ttlSeconds: number,
  ): Promise<{ allowed: boolean; count: number }> {
    const raw = await this.client.eval(
      TRY_INCREMENT_EXTENSION_SCRIPT,
      1,
      holdExtensionKey(ownerRef, tripId),
      maxExtensions,
      ttlSeconds,
    );

    if (!Array.isArray(raw) || raw.length < 2) {
      throw new Error('Unexpected Redis extension counter response');
    }

    return {
      allowed: Number(raw[0]) === 1,
      count: Number(raw[1]),
    };
  }

  public async clearExtension(ownerRef: string, tripId: number): Promise<void> {
    await this.client.del(holdExtensionKey(ownerRef, tripId));
  }
}
