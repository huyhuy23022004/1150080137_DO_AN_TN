import type { DbExecutor } from '../../db/types';
import type { SeatRecord } from '../vehicle-types/vehicle-types.types';

export interface SeatLockTripRecord {
  ma_chuyen: number;
  ma_loai_xe: number;
  gia_ve_co_ban: string;
  trang_thai: string;
  thoi_gian_xuat_ben: string;
}

export interface SeatCatalogPort {
  withSeatLayoutLock<T>(
    tripId: number, work: (trip: SeatLockTripRecord | null, executor?: DbExecutor) => Promise<T>,
  ): Promise<T>;
  findSeatLayout(vehicleTypeId: number, executor?: DbExecutor): Promise<SeatRecord[]>;
  findBookedSeatCodes(tripId: number, executor?: DbExecutor): Promise<Set<string>>;
}

export interface SeatLockMirrorEntry {
  ma_chuyen: number;
  ky_hieu_ghe: string;
  owner_ref: string;
  expires_at: Date;
}

export interface SeatLockMirrorPort {
  findActiveSeatCodes(tripId: number): Promise<Set<string>>;
  findActiveEntries(tripId: number, executor?: DbExecutor): Promise<SeatLockMirrorEntry[]>;
  findExpiredEntries(limit?: number): Promise<SeatLockMirrorEntry[]>;
  upsertMany(entries: SeatLockMirrorEntry[], executor?: DbExecutor): Promise<void>;
  extendMany(entries: SeatLockMirrorEntry[], executor?: DbExecutor): Promise<void>;
  deleteMany(tripId: number, seatCodes: string[], lockRef: string): Promise<void>;
  deleteExpired(entry: SeatLockMirrorEntry): Promise<number>;
}

export interface AcquireResult {
  ok: true;
  addedSeats: string[];
  remainingMs: number;
}

export interface AcquireConflict {
  ok: false;
  conflictSeat: string;
}

export type SeatAcquireResult = AcquireResult | AcquireConflict | { ok: false; limitExceeded: true };

export type AcquireOptions = { maxSeats: number } | { restore: true };

export interface TripSeatLock {
  ky_hieu_ghe: string;
  owner_ref: string;
  ttl_ms: number;
}

export interface SeatLockStorePort {
  acquire(
    tripId: number, seats: string[], lockRef: string, ttlMs: number, options: AcquireOptions,
  ): Promise<SeatAcquireResult>;
  release(tripId: number, seats: string[], ownerRef: string, lockRefs: string[]): Promise<string[]>;
  cleanupExpired(tripId: number, seat: string, lockRef: string): Promise<boolean>;
  extend(keys: string[], lockRefs: string[], ttlMs: number): Promise<boolean>;
  findInvalidBookingLocks(keys: string[], refs: string[], minimumTtlMs: number): Promise<number[]>;
  getOwners(keys: string[]): Promise<Array<string | null>>;
  getTripLocks(tripId: number, seatCodes?: string[]): Promise<TripSeatLock[]>;
  getSessionMembers(ownerRef: string): Promise<string[]>;
  saveMeta(ownerRef: string, meta: string, ttlSeconds: number): Promise<void>;
  getExtensionCount(ownerRef: string, tripId: number): Promise<number>;
  tryIncrementExtension(
    ownerRef: string,
    tripId: number,
    maxExtensions: number,
    ttlSeconds: number,
  ): Promise<{ allowed: boolean; count: number }>;
  clearExtension(ownerRef: string, tripId: number): Promise<void>;
}

export interface ReleasedSeatResult {
  danh_sach_ghe: string[];
  hold_ids?: Record<string, string>;
}

export interface HeldSeatResult {
  hold_id?: string;
  ma_chuyen: number;
  danh_sach_ghe: string[];
  owner_ref: string;
  expires_at: string;
  ttl_seconds: number;
  extend_count: number;
  extensions_remaining: number;
  can_extend: boolean;
}

export interface HoldSeatRequest {
  hold_id?: string;
  ma_chuyen: number;
  danh_sach_ghe: string[];
  owner_ref: string;
  socket_id?: string | null;
  ma_nguoi_dung?: string | null;
}

export interface ExtendSeatRequest {
  ma_chuyen: number;
  owner_ref: string;
}

export interface ReleaseSeatRequest {
  hold_ids?: Record<string, string>;
  ma_chuyen: number;
  danh_sach_ghe?: string[];
  owner_ref: string;
  reason?: string;
}
