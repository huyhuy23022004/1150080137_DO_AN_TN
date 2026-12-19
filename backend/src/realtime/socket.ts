import type http from 'node:http';
import { randomBytes } from 'node:crypto';
import type { Server as SocketServer, Socket } from 'socket.io';
import { Server } from 'socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import type Redis from 'ioredis';
import { config } from '../config/env';
import { redis } from '../config/redis';
import { logger } from '../config/logger';
import { AppError } from '../common/errors/AppError';
import { ERROR_CODES } from '../common/errors/error-codes';
import { isBranchScopedRole, resolveBranchScope } from '../common/branch-scope';
import type { RoleName } from '../common/constants';
import type { TokenService } from '../modules/auth/token.service';
import type { SeatLockService } from '../modules/seat-locks/seat-locks.service';
import type { TripService } from '../modules/trips/trips.service';
import {
  onAccessChanged,
  onSeatBooked,
  onSeatHeld,
  onSeatReleased,
  publishSeatHeld,
  publishSeatReleased,
  type SeatBookedRealtimeEvent,
  type SeatHeldRealtimeEvent,
  type SeatReleasedRealtimeEvent,
} from './events';

export interface RealtimeDependencies {
  tokenService: TokenService;
  seatLockService: SeatLockService;
  tripService: TripService;
}

export interface RealtimeServer {
  io: SocketServer;
  close(): Promise<void>;
}

interface SocketAckResponse {
  success: boolean;
  data?: unknown;
  code?: string;
  message?: string;
  details?: unknown;
}

type SocketAck = (response: SocketAckResponse) => void;

interface SocketSession {
  owner_ref: string | null;
  holdTimestamps: number[];
  user: {
    ma_nguoi_dung: string;
    ten_vai_tro: RoleName;
    ma_chi_nhanh: number | null;
    tinh_thanh_chi_nhanh: string | null;
  } | null;
}

const ROOM_PREFIX = 'trip:';
const BEARER_PATTERN = /^Bearer\s+(.+)$/i;
const OWNER_REF_PATTERN = /^[A-Za-z0-9_-]{8,50}$/;
const SEAT_CODE_PATTERN = /^[A-Z0-9_-]{1,10}$/;

function tripRoom(tripId: number): string {
  return `${ROOM_PREFIX}${tripId}`;
}

function emitHeld(io: SocketServer, event: SeatHeldRealtimeEvent): void {
  io.to(tripRoom(event.ma_chuyen)).emit('seat:held', {
    ma_chuyen: event.ma_chuyen,
    danh_sach_ghe: event.danh_sach_ghe,
    expires_at: event.expires_at,
    ttl_seconds: event.ttl_seconds,
    hold_id: event.hold_id,
    extend_count: event.extend_count,
    extensions_remaining: event.extensions_remaining,
    can_extend: event.can_extend,
  });
}

function emitReleased(io: SocketServer, event: SeatReleasedRealtimeEvent): void {
  io.to(tripRoom(event.ma_chuyen)).emit('seat:released', {
    ma_chuyen: event.ma_chuyen,
    danh_sach_ghe: event.danh_sach_ghe,
    reason: event.reason,
    hold_ids: event.hold_ids,
  });
}

function emitBooked(io: SocketServer, event: SeatBookedRealtimeEvent): void {
  io.to(tripRoom(event.ma_chuyen)).emit('seat:booked', {
    ma_chuyen: event.ma_chuyen,
    danh_sach_ghe: event.danh_sach_ghe,
    ma_don_ve: event.ma_don_ve,
    trang_thai_don: event.trang_thai_don,
  });
}

function reply(ack: unknown, response: SocketAckResponse): void {
  if (typeof ack === 'function') {
    (ack as SocketAck)(response);
  }
}

function toSocketError(error: unknown): SocketAckResponse {
  if (error instanceof AppError) {
    return {
      success: false,
      code: error.code,
      message: error.message,
      ...(error.details === undefined ? {} : { details: error.details }),
    };
  }

  logger.error({ err: error }, 'socket_event_failed');
  return {
    success: false,
    code: ERROR_CODES.INTERNAL_ERROR,
    message: 'ÄÃ£ xáº£y ra lá»—i há»‡ thá»‘ng, vui lÃ²ng thá»­ láº¡i sau',
  };
}

function validationFailure(message: string): SocketAckResponse {
  return {
    success: false,
    code: ERROR_CODES.VALIDATION_ERROR,
    message,
  };
}

function parseTripId(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function parseSeatList(value: unknown): string[] | null {
  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    value.length > config.booking.maxSeatsPerOrder ||
    !value.every(
      (seat) => typeof seat === 'string' && SEAT_CODE_PATTERN.test(seat.trim().toUpperCase()),
    )
  ) {
    return null;
  }

  return Array.from(new Set(value.map((seat) => seat.trim().toUpperCase())));
}

function parseOwnerRef(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }

  const ownerRef = value.trim();
  return OWNER_REF_PATTERN.test(ownerRef) ? ownerRef : null;
}

function extractToken(socket: Socket): string | null {
  const authToken = socket.handshake.auth?.token;
  if (typeof authToken === 'string' && authToken.trim()) {
    return authToken.trim();
  }

  const header = socket.handshake.headers.authorization;
  if (typeof header !== 'string') {
    return null;
  }

  return BEARER_PATTERN.exec(header)?.[1] ?? null;
}

function ensureSession(socket: Socket): SocketSession {
  return socket.data as unknown as SocketSession;
}

function socketTripScope(session: SocketSession) {
  if (!session.user || !isBranchScopedRole(session.user.ten_vai_tro)) {
    return { all: true, ma_chi_nhanh: null, tinh_thanh: null };
  }

  return resolveBranchScope(session.user);
}

export async function createRealtimeServer(
  server: http.Server,
  dependencies: RealtimeDependencies,
): Promise<RealtimeServer> {
  const io = new Server(server, {
    path: config.socket.path,
    cors: {
      origin: config.socket.corsOrigins,
      credentials: true,
    },
    pingInterval: config.socket.pingIntervalMs,
    pingTimeout: config.socket.pingTimeoutMs,
  });

  let pubClient: Redis | null = null;
  let subClient: Redis | null = null;

  if (!config.isTest) {
    try {
      pubClient = redis.duplicate();
      subClient = redis.duplicate();
      pubClient.on('error', (error) => logger.warn({ err: error }, 'socket_redis_pub_error'));
      subClient.on('error', (error) => logger.warn({ err: error }, 'socket_redis_sub_error'));
      await Promise.all([pubClient.connect(), subClient.connect()]);
      io.adapter(createAdapter(pubClient, subClient));
      logger.info('socket_redis_adapter_connected');
    } catch (error) {
      logger.warn({ err: error }, 'socket_redis_adapter_unavailable');
      pubClient?.disconnect();
      subClient?.disconnect();
      pubClient = null;
      subClient = null;
    }
  }

  async function authorizeSocket(socket: Socket, token: string) {
    const claims = await dependencies.tokenService.authorizeAccess(token);
    ensureSession(socket).user = {
      ma_nguoi_dung: claims.sub,
      ten_vai_tro: claims.ten_vai_tro,
      ma_chi_nhanh: claims.ma_chi_nhanh,
      tinh_thanh_chi_nhanh: claims.tinh_thanh_chi_nhanh ?? null,
    };
  }

  // Revalidate the affected sockets, including passive listeners. A delayed
  // notification must not disconnect a fresh login for the same account.
  let changes = 0;
  const handshakeVersion = new WeakMap<Socket, number>();
  async function recheck(userId?: string) {
    if (userId) changes++;
    const pending: Promise<void>[] = [];
    for (const socket of io.of('/').sockets.values()) {
      const user = ensureSession(socket).user;
      if (!user || (userId && user.ma_nguoi_dung !== userId)) continue;
      pending.push(authorizeSocket(socket, extractToken(socket) ?? '').catch(() => {
        socket.disconnect(true);
      }));
    }
    await Promise.all(pending);
  }

  io.on('session:recheck', (id: string) => void recheck(id));
  const unsubscribeAccess = onAccessChanged(async (id) => {
    if (pubClient) {
      try {
        io.serverSideEmit('session:recheck', id);
      } catch {
        logger.warn('socket_session_notification_failed');
      }
    }
    await recheck(id);
  });
  // Fallback for lost inter-server notifications.
  const checkTimer = setInterval(() => void recheck(), 60_000);
  checkTimer.unref();

  io.use(async (socket, next) => {
    const token = extractToken(socket);
    const session = ensureSession(socket);
    session.owner_ref = null;
    session.holdTimestamps = [];
    session.user = null;

    if (!token) {
      next();
      return;
    }

    try {
      handshakeVersion.set(socket, changes);
      await authorizeSocket(socket, token);
      next();
    } catch (error) {
      next(new Error(error instanceof AppError && error.code === ERROR_CODES.SERVICE_UNAVAILABLE
        ? ERROR_CODES.SERVICE_UNAVAILABLE : ERROR_CODES.AUTH_TOKEN_INVALID));
    }
  });

  io.on('connection', (socket) => {
    const session = ensureSession(socket);

    const token = extractToken(socket);
    if (token) {
      if (handshakeVersion.get(socket) !== changes) {
        void authorizeSocket(socket, token).catch(() => socket.disconnect(true));
      }
      socket.use(async (packet, next) => {
        try {
          await authorizeSocket(socket, token);
          if (socket.connected) next();
        } catch (error) {
          reply(packet.at(-1), toSocketError(error));
          socket.disconnect(true);
        }
      });
    }

    socket.on('trip:join', async (payload: unknown, ack: unknown) => {
      try {
        const body = payload as { ma_chuyen?: unknown } | null;
        const tripId = parseTripId(body?.ma_chuyen);
        if (tripId === null) {
          reply(ack, validationFailure('MÃ£ chuyáº¿n khÃ´ng há»£p lá»‡'));
          return;
        }

        const scope = socketTripScope(session);
        const room = tripRoom(tripId);
        const alreadyJoined = socket.rooms.has(room);
        if (!alreadyJoined) {
          await dependencies.tripService.assertSaleTripScope(tripId, scope);
          await socket.join(room);
        }
        try {
          const seatMap = await dependencies.tripService.getSaleSeatMap(tripId, scope);
          const held = seatMap.ghe.filter((seat) => seat.trang_thai === 'DANG_GIU');
          if (held.length) {
            const ids = await dependencies.seatLockService.getHoldIds(
              tripId, held.map((seat) => seat.ky_hieu_ghe),
            );
            for (const seat of held) {
              const id = ids[seat.ky_hieu_ghe];
              if (id) Object.assign(seat, { hold_id: id });
            }
          }
          reply(ack, { success: true, data: { so_do_ghe: seatMap } });
        } catch (error) {
          if (!alreadyJoined) await socket.leave(room);
          throw error;
        }
      } catch (error) {
        reply(ack, toSocketError(error));
      }
    });

    socket.on('trip:leave', async (payload: unknown, ack: unknown) => {
      const body = payload as { ma_chuyen?: unknown } | null;
      const tripId = parseTripId(body?.ma_chuyen);
      if (tripId === null) {
        reply(ack, validationFailure('MÃ£ chuyáº¿n khÃ´ng há»£p lá»‡'));
        return;
      }

      await socket.leave(tripRoom(tripId));
      reply(ack, { success: true });
    });

    socket.on('seat:hold', async (payload: unknown, ack: unknown) => {
      try {
        const now = Date.now();
        session.holdTimestamps = session.holdTimestamps.filter(
          (timestamp) => now - timestamp < config.rateLimit.windowMs,
        );

        if (session.holdTimestamps.length >= config.rateLimit.holdMax) {
          reply(ack, {
            success: false,
            code: ERROR_CODES.RATE_LIMITED,
            message: 'Báº¡n thao tÃ¡c giá»¯ gháº¿ quÃ¡ nhanh, vui lÃ²ng thá»­ láº¡i sau',
          });
          return;
        }

        const body = payload as {
          ma_chuyen?: unknown;
          danh_sach_ghe?: unknown;
          owner_ref?: unknown;
          track_hold?: unknown;
        } | null;
        const tripId = parseTripId(body?.ma_chuyen);
        const seats = parseSeatList(body?.danh_sach_ghe);
        const ownerRef = parseOwnerRef(body?.owner_ref);

        if (tripId === null || !seats || !ownerRef) {
          reply(ack, validationFailure('Dá»¯ liá»‡u giá»¯ gháº¿ khÃ´ng há»£p lá»‡'));
          return;
        }

        session.holdTimestamps.push(now);
        session.owner_ref = ownerRef;

        await dependencies.tripService.assertSaleTripScope(tripId, socketTripScope(session));

        const { addedSeats, newExpiresAt, ...result } = await dependencies.seatLockService.hold({
          ma_chuyen: tripId,
          danh_sach_ghe: seats,
          owner_ref: ownerRef,
          // Keep the composite reference within the existing 50-character column.
          ...(body?.track_hold === true && ownerRef.length <= 37
            ? { hold_id: randomBytes(9).toString('base64url') }
            : {}),
          socket_id: socket.id,
          ma_nguoi_dung: session.user?.ma_nguoi_dung ?? null,
        });

        if (addedSeats.length) {
          publishSeatHeld({ ...result, danh_sach_ghe: addedSeats, expires_at: newExpiresAt,
            ttl_seconds: config.seatLock.ttlSeconds });
        }

        reply(ack, { success: true, data: result });
      } catch (error) {
        reply(ack, toSocketError(error));
      }
    });

    socket.on('seat:extend', async (payload: unknown, ack: unknown) => {
      try {
        const body = payload as { ma_chuyen?: unknown; owner_ref?: unknown } | null;
        const tripId = parseTripId(body?.ma_chuyen);
        const ownerRef = parseOwnerRef(body?.owner_ref);

        if (tripId === null || !ownerRef) {
          reply(ack, validationFailure('Dá»¯ liá»‡u gia háº¡n giá»¯ gháº¿ khÃ´ng há»£p lá»‡'));
          return;
        }

        session.owner_ref = ownerRef;

        await dependencies.tripService.assertSaleTripScope(tripId, socketTripScope(session));

        const result = await dependencies.seatLockService.extend({
          ma_chuyen: tripId,
          owner_ref: ownerRef,
        });

        publishSeatHeld({
          ma_chuyen: result.ma_chuyen,
          danh_sach_ghe: result.danh_sach_ghe,
          owner_ref: result.owner_ref,
          expires_at: result.expires_at,
          ttl_seconds: result.ttl_seconds,
          extend_count: result.extend_count,
          extensions_remaining: result.extensions_remaining,
          can_extend: result.can_extend,
        });

        reply(ack, { success: true, data: result });
      } catch (error) {
        reply(ack, toSocketError(error));
      }
    });

    socket.on('seat:release', async (payload: unknown, ack: unknown) => {
      try {
        const body = payload as {
          ma_chuyen?: unknown;
          danh_sach_ghe?: unknown;
          owner_ref?: unknown;
          hold_ids?: unknown;
        } | null;
        const tripId = parseTripId(body?.ma_chuyen);
        const ownerRef = parseOwnerRef(body?.owner_ref);
        const seats =
          body?.danh_sach_ghe === undefined ? undefined : parseSeatList(body.danh_sach_ghe);

        if (tripId === null || !ownerRef || seats === null) {
          reply(ack, validationFailure('Dữ liệu hủy giữ ghế không hợp lệ'));
          return;
        }

        await dependencies.tripService.assertSaleTripScope(tripId, socketTripScope(session));

        const ids = body?.hold_ids;
        if (ids !== undefined && (!ids || typeof ids !== 'object' || Array.isArray(ids) ||
          Object.values(ids).some((id) => typeof id !== 'string' || !/^[\w-]{12}$/.test(id)))) {
          reply(ack, validationFailure('Mã lượt giữ ghế không hợp lệ'));
          return;
        }
        const result = await dependencies.seatLockService.release({
          hold_ids: ids as Record<string, string> | undefined,
          ma_chuyen: tripId,
          owner_ref: ownerRef,
          danh_sach_ghe: seats,
          reason: 'RELEASED',
        });

        if (result.danh_sach_ghe.length > 0) {
          publishSeatReleased({
            ma_chuyen: tripId,
            ...result,
            owner_ref: ownerRef,
            reason: 'RELEASED',
          });
        }

        reply(ack, { success: true, data: result });
      } catch (error) {
        reply(ack, toSocketError(error));
      }
    });
  });

  const unsubscribeHeld = onSeatHeld((event) => emitHeld(io, event));
  const unsubscribeReleased = onSeatReleased((event) => emitReleased(io, event));
  const unsubscribeBooked = onSeatBooked((event) => emitBooked(io, event));

  return {
    io,
    async close(): Promise<void> {
      clearInterval(checkTimer);
      unsubscribeAccess();
      unsubscribeHeld();
      unsubscribeReleased();
      unsubscribeBooked();

      await new Promise<void>((resolve) => {
        io.close(() => {
          resolve();
        });
      });

      await Promise.allSettled([
        pubClient ? pubClient.quit() : Promise.resolve(),
        subClient ? subClient.quit() : Promise.resolve(),
      ]);
    },
  };
}
