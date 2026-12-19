import type { PoolConnection } from 'mysql2/promise';
import { HUB_PROVINCE } from '../../common/constants';
import { isSameProvince } from '../../common/branch-scope';
import { bookingWindow } from './booking-window';
import { AppError } from '../../common/errors/AppError';
import { ERROR_CODES } from '../../common/errors/error-codes';
import { HTTP_STATUS } from '../../common/http-status';
import { withTransaction } from '../../db/transaction';
import {
  hasTimezoneOffset,
  nowDatabaseDateTime,
  toDatabaseDateTime,
  toIsoUtc,
  vietnamDayRange,
} from '../../utils/datetime';
import { normalizeMoney } from '../../utils/money';
import { buildPaginationMeta, resolvePagination } from '../../utils/pagination';
import { publishSeatReleased } from '../../realtime/events';
import { logger } from '../../config/logger';
import {
  TRIP_STATUS,
  TRIP_STATUS_VALUES,
  type TripDetailRecord,
  type TripListFilters,
  type TripRecord,
  type TripRepositoryPort,
  type TripScheduleCandidate,
  type TripSeatMap,
  type TripStatus,
  type TripVehicleInfo,
} from './trips.types';

export interface TripServiceScope {
  all: boolean;
  ma_chi_nhanh: number | null;
  tinh_thanh?: string | null;
}

export interface SeatHoldInspector {
  getActiveSeatCodes(tripId: number): Promise<Set<string>>;
  hasLiveSeatLocks?(tripId: number, seatCodes: string[]): Promise<boolean>;
  getActiveSeatExpirations?(tripId: number): Promise<Map<string, string>>;
}

const DEFAULT_SEARCH_DAYS = 30;
const MAX_TRIP_DURATION_MINUTES = 72 * 60;
const TURNAROUND_BUFFER_MINUTES = 60;

function invalidTime(message: string): AppError {
  return new AppError(HTTP_STATUS.UNPROCESSABLE_ENTITY, ERROR_CODES.TRIP_TIME_INVALID, message);
}

function normalizeTripStatus(value: string | undefined): TripStatus {
  const status = (value ?? TRIP_STATUS.SAP_CHAY) as TripStatus;

  if (!TRIP_STATUS_VALUES.includes(status)) {
    throw new AppError(
      HTTP_STATUS.UNPROCESSABLE_ENTITY,
      ERROR_CODES.VALIDATION_ERROR,
      'Trạng thái chuyến không hợp lệ',
    );
  }

  return status;
}

function parseTimes(startValue: string, endValue: string): { start: string; end: string } {
  if (!hasTimezoneOffset(startValue) || !hasTimezoneOffset(endValue)) {
    throw invalidTime('Thời gian xuất bến và đến dự kiến phải có múi giờ (ví dụ +07:00 hoặc Z)');
  }

  const startDate = new Date(startValue);
  const endDate = new Date(endValue);

  if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime())) {
    throw invalidTime('Thời gian chuyến xe không hợp lệ');
  }

  const durationMinutes = (endDate.getTime() - startDate.getTime()) / 60_000;
  if (durationMinutes <= 0) {
    throw invalidTime('Thời gian đến dự kiến phải sau thời gian xuất bến');
  }

  if (durationMinutes > MAX_TRIP_DURATION_MINUTES) {
    throw invalidTime('Thời lượng chuyến xe không được vượt quá 72 giờ');
  }

  return {
    start: toDatabaseDateTime(startDate),
    end: toDatabaseDateTime(endDate),
  };
}

interface ScheduleConflict {
  candidate: TripScheduleCandidate;
  relation: 'overlap' | 'previous' | 'next';
  earliestStart: string | null;
  latestStart: string | null;
}

function scheduleMillis(value: string): number {
  return new Date(toIsoUtc(value) ?? value).getTime();
}

function requiredTurnaroundMinutes(
  previousDestination: string,
  previousDurationMinutes: number,
  nextOrigin: string,
  nextDest: string,
  nextDurationMinutes: number,
): number {
  if (previousDestination === nextOrigin) {
    return TURNAROUND_BUFFER_MINUTES;
  }

  if (previousDestination !== HUB_PROVINCE && nextOrigin === HUB_PROVINCE) {
    return previousDurationMinutes + TURNAROUND_BUFFER_MINUTES;
  }

  if (previousDestination === HUB_PROVINCE && nextOrigin !== HUB_PROVINCE) {
    return nextDurationMinutes + TURNAROUND_BUFFER_MINUTES;
  }

  if (previousDestination !== nextDest) {
    return previousDurationMinutes + nextDurationMinutes + TURNAROUND_BUFFER_MINUTES;
  }

  return previousDurationMinutes + TURNAROUND_BUFFER_MINUTES;
}

function formatVietnamDateTime(value: string): string {
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(value));
}

function evaluateScheduleConflict(
  candidates: TripScheduleCandidate[],
  input: {
    start: string;
    end: string;
    tinh_di: string;
    tinh_den: string;
  },
): ScheduleConflict | null {
  const newStart = scheduleMillis(input.start);
  const newEnd = scheduleMillis(input.end);
  const newDuration = (newEnd - newStart) / 60_000;

  for (const candidate of candidates) {
    const candidateStart = scheduleMillis(candidate.thoi_gian_xuat_ben);
    const candidateEnd = scheduleMillis(candidate.thoi_gian_den_du_kien);
    const candidateDuration = (candidateEnd - candidateStart) / 60_000;

    if (candidateStart < newEnd && candidateEnd > newStart) {
      const required = requiredTurnaroundMinutes(
        candidate.tinh_den,
        candidateDuration,
        input.tinh_di,
        input.tinh_den,
        newDuration,
      );

      return {
        candidate,
        relation: 'overlap',
        earliestStart: new Date(candidateEnd + required * 60_000).toISOString(),
        latestStart: null,
      };
    }

    if (candidateEnd <= newStart) {
      const required = requiredTurnaroundMinutes(
        candidate.tinh_den,
        candidateDuration,
        input.tinh_di,
        input.tinh_den,
        newDuration,
      );
      const gap = (newStart - candidateEnd) / 60_000;

      if (gap < required) {
        return {
          candidate,
          relation: 'previous',
          earliestStart: new Date(candidateEnd + required * 60_000).toISOString(),
          latestStart: null,
        };
      }
    }

    if (candidateStart >= newEnd) {
      const required = requiredTurnaroundMinutes(
        input.tinh_den,
        newDuration,
        candidate.tinh_di,
        candidate.tinh_den,
        candidateDuration,
      );
      const gap = (candidateStart - newEnd) / 60_000;

      if (gap < required) {
        const latestEnd = candidateStart - required * 60_000;
        return {
          candidate,
          relation: 'next',
          earliestStart: null,
          latestStart: new Date(latestEnd - newDuration * 60_000).toISOString(),
        };
      }
    }
  }

  return null;
}

function conflictMessage(
  subject: string,
  conflict: ScheduleConflict,
  input: {
    start: string;
    end: string;
    tinh_di: string;
    tinh_den: string;
  },
): string {
  const candidate = conflict.candidate;

  if (conflict.relation === 'next' && conflict.latestStart) {
    const newDurationMinutes = (scheduleMillis(input.end) - scheduleMillis(input.start)) / 60_000;
    const latestEnd = new Date(
      scheduleMillis(conflict.latestStart) + newDurationMinutes * 60_000,
    ).toISOString();

    return `${subject} có chuyến kế tiếp tại ${candidate.tinh_di} lúc ${formatVietnamDateTime(candidate.thoi_gian_xuat_ben)}. Chuyến mới phải kết thúc trước ${formatVietnamDateTime(latestEnd)}, tức khởi hành muộn nhất ${formatVietnamDateTime(conflict.latestStart)} để đủ thời gian nghỉ/quay đầu.`;
  }

  const earliestStart = conflict.earliestStart
    ? formatVietnamDateTime(conflict.earliestStart)
    : 'không xác định';
  const sameEndpoint = candidate.tinh_den === input.tinh_di;
  const bufferDescription = sameEndpoint
    ? `${TURNAROUND_BUFFER_MINUTES} phút nghỉ`
    : `thời gian quay đầu + ${TURNAROUND_BUFFER_MINUTES} phút nghỉ`;

  return `${subject} kết thúc tại ${candidate.tinh_den} lúc ${formatVietnamDateTime(candidate.thoi_gian_den_du_kien)}. Cần ${bufferDescription}; mốc khởi hành sớm nhất cho chuyến mới là ${earliestStart}.`;
}

function parsePrice(value: string | number): string {
  let price: string;

  try {
    price = normalizeMoney(value);
  } catch {
    throw new AppError(
      HTTP_STATUS.UNPROCESSABLE_ENTITY,
      ERROR_CODES.VALIDATION_ERROR,
      'Giá vé không hợp lệ',
    );
  }

  if (price === '0.00') {
    throw new AppError(
      HTTP_STATUS.UNPROCESSABLE_ENTITY,
      ERROR_CODES.VALIDATION_ERROR,
      'Giá vé phải lớn hơn 0',
    );
  }

  return price;
}

function normalizeScope(scope: TripServiceScope | undefined): TripServiceScope {
  return scope ?? { all: true, ma_chi_nhanh: null, tinh_thanh: null };
}

function ensureSalesScope(record: TripRecord, scope: TripServiceScope): void {
  if (scope.all) {
    return;
  }

  if (!scope.tinh_thanh || !isSameProvince(record.tinh_di, scope.tinh_thanh)) {
    throw new AppError(
      HTTP_STATUS.FORBIDDEN,
      ERROR_CODES.FORBIDDEN,
      'Bạn không có quyền bán vé cho chuyến xe thuộc chi nhánh khác',
    );
  }
}

function ensureBranchScope(record: TripRecord, scope: TripServiceScope): void {
  if (
    !scope.all &&
    (scope.ma_chi_nhanh === null || record.ma_chi_nhanh_tai_xe !== scope.ma_chi_nhanh)
  ) {
    throw new AppError(
      HTTP_STATUS.FORBIDDEN,
      ERROR_CODES.FORBIDDEN,
      'Bạn không có quyền quản lý chuyến xe của chi nhánh khác',
    );
  }
}

const ALLOWED_TRANSITIONS: Record<TripStatus, readonly TripStatus[]> = {
  SAP_CHAY: [TRIP_STATUS.DANG_CHAY, TRIP_STATUS.HUY],
  DANG_CHAY: [TRIP_STATUS.HOAN_THANH],
  HOAN_THANH: [],
  HUY: [],
};

const EXPIRY_GRACE_MINUTES = 30;
const AUTO_CANCEL_REASON_WITH_DRIVER =
  'Tự động hủy do quá giờ xuất bến mà chuyến xe không khởi hành';
const AUTO_CANCEL_REASON_WITHOUT_DRIVER =
  'Tự động hủy do quá giờ xuất bến nhưng chưa phân công tài xế';
const MANUAL_CANCEL_REASON = 'Quản trị viên hủy chuyến';

export interface TripListResult {
  items: TripRecord[];
  meta: ReturnType<typeof buildPaginationMeta>;
}

export class TripService {
  public constructor(
    private readonly repository: TripRepositoryPort,
    private readonly seatHoldInspector?: SeatHoldInspector,
  ) {}

  public async search(query: {
    tinh_di?: string;
    tinh_den?: string;
    ma_tuyen?: unknown;
    ngay?: string;
    page?: unknown;
    limit?: unknown;
  }): Promise<TripListResult> {
    const pagination = resolvePagination(query.page, query.limit);
    const now = nowDatabaseDateTime();
    let startUtc: string;
    let endUtc: string;

    if (query.ngay) {
      const range = vietnamDayRange(query.ngay);
      startUtc = range.start < now ? now : range.start;
      endUtc = range.end;
    } else {
      startUtc = now;
      endUtc = toDatabaseDateTime(new Date(Date.now() + DEFAULT_SEARCH_DAYS * 86_400_000));
    }

    const filters: TripListFilters = {
      tinh_di: query.tinh_di?.trim() || null,
      tinh_den: query.tinh_den?.trim() || null,
      ma_tuyen: this.parseOptionalId(query.ma_tuyen),
      ma_xe: null,
      ma_tai_xe: null,
      branchId: null,
      trang_thai: null,
      startUtc,
      endUtc,
      pagination,
    };

    const result = await this.repository.search(filters);
    const serverTime = Date.now();
    return {
      items: result.items.map((trip) => ({ ...trip, booking_window: bookingWindow(trip, serverTime) })),
      meta: buildPaginationMeta(result.total, pagination),
    };
  }

  public async searchForSale(
    query: {
      tinh_di?: string;
      tinh_den?: string;
      ma_tuyen?: unknown;
      ngay?: string;
      page?: unknown;
      limit?: unknown;
    },
    scopeValue?: TripServiceScope,
  ): Promise<TripListResult> {
    const scope = normalizeScope(scopeValue);

    if (!scope.all && !scope.tinh_thanh) {
      throw new AppError(
        HTTP_STATUS.FORBIDDEN,
        ERROR_CODES.FORBIDDEN,
        'Tài khoản chưa được gán chi nhánh',
      );
    }

    return this.search({
      ...query,
      tinh_di: scope.all ? query.tinh_di : (scope.tinh_thanh ?? undefined),
    });
  }

  public async list(
    query: {
      tinh_di?: string;
      tinh_den?: string;
      ma_tuyen?: unknown;
      ma_xe?: unknown;
      ma_tai_xe?: string;
      trang_thai?: string;
      tu_ngay?: string;
      den_ngay?: string;
      page?: unknown;
      limit?: unknown;
    },
    scopeValue?: TripServiceScope,
  ): Promise<TripListResult> {
    const scope = normalizeScope(scopeValue);
    const pagination = resolvePagination(query.page, query.limit);

    if (!scope.all && scope.ma_chi_nhanh === null) {
      throw new AppError(
        HTTP_STATUS.FORBIDDEN,
        ERROR_CODES.FORBIDDEN,
        'Tài khoản chưa được gán chi nhánh',
      );
    }

    let startUtc: string | null = null;
    let endUtc: string | null = null;

    if (query.tu_ngay) {
      startUtc = vietnamDayRange(query.tu_ngay).start;
    }

    if (query.den_ngay) {
      endUtc = vietnamDayRange(query.den_ngay).end;
    }

    const filters: TripListFilters = {
      tinh_di: query.tinh_di?.trim() || null,
      tinh_den: query.tinh_den?.trim() || null,
      ma_tuyen: this.parseOptionalId(query.ma_tuyen),
      ma_xe: this.parseOptionalId(query.ma_xe),
      ma_tai_xe: query.ma_tai_xe?.trim() || null,
      branchId: scope.all ? null : scope.ma_chi_nhanh,
      trang_thai: query.trang_thai === undefined ? null : (query.trang_thai as TripStatus),
      startUtc,
      endUtc,
      pagination,
    };

    if (filters.trang_thai !== null && !TRIP_STATUS_VALUES.includes(filters.trang_thai)) {
      throw new AppError(
        HTTP_STATUS.UNPROCESSABLE_ENTITY,
        ERROR_CODES.VALIDATION_ERROR,
        'Trạng thái chuyến không hợp lệ',
      );
    }

    const result = await this.repository.list(filters);
    return {
      items: result.items,
      meta: buildPaginationMeta(result.total, pagination),
    };
  }

  public async listForExport(
    query: {
      tinh_di?: string;
      tinh_den?: string;
      ma_tuyen?: unknown;
      ma_xe?: unknown;
      ma_tai_xe?: string;
      trang_thai?: string;
      tu_ngay?: string;
      den_ngay?: string;
    },
    scopeValue?: TripServiceScope,
  ): Promise<TripRecord[]> {
    const scope = normalizeScope(scopeValue);

    if (!scope.all && scope.ma_chi_nhanh === null) {
      throw new AppError(
        HTTP_STATUS.FORBIDDEN,
        ERROR_CODES.FORBIDDEN,
        'Tài khoản chưa được gán chi nhánh',
      );
    }

    const status = query.trang_thai === undefined ? null : (query.trang_thai as TripStatus);
    if (status !== null && !TRIP_STATUS_VALUES.includes(status)) {
      throw new AppError(
        HTTP_STATUS.UNPROCESSABLE_ENTITY,
        ERROR_CODES.VALIDATION_ERROR,
        'Trạng thái chuyến không hợp lệ',
      );
    }

    return this.repository.listForExport({
      tinh_di: query.tinh_di?.trim() || null,
      tinh_den: query.tinh_den?.trim() || null,
      ma_tuyen: this.parseOptionalId(query.ma_tuyen),
      ma_xe: this.parseOptionalId(query.ma_xe),
      ma_tai_xe: query.ma_tai_xe?.trim() || null,
      branchId: scope.all ? null : scope.ma_chi_nhanh,
      trang_thai: status,
      startUtc: query.tu_ngay ? vietnamDayRange(query.tu_ngay).start : null,
      endUtc: query.den_ngay ? vietnamDayRange(query.den_ngay).end : null,
      pagination: { page: 1, limit: 1, offset: 0 },
    });
  }

  public async cancel(
    id: number,
    reasonValue: string | undefined,
    scopeValue?: TripServiceScope,
    actorId: string | null = null,
  ): Promise<TripDetailRecord> {
    const scope = normalizeScope(scopeValue);
    const reason = (reasonValue ?? '').trim() || MANUAL_CANCEL_REASON;

    if (reason.length > 255) {
      throw new AppError(
        HTTP_STATUS.UNPROCESSABLE_ENTITY,
        ERROR_CODES.VALIDATION_ERROR,
        'Lý do hủy chuyến tối đa 255 ký tự',
      );
    }

    const { trip } = await this.cancelScheduledTrip(id, reason, scope, actorId);
    return this.attachStops(trip);
  }

  private async cancelScheduledTrip(
    id: number,
    reason: string,
    scope: TripServiceScope,
    actorId: string | null,
  ) {
    // Only the committed attempt may publish releases, even if the transaction is retried.
    const { trip, released } = await withTransaction(async (connection) => {
      const existing = await this.repository.lockTripRow(id, connection);
      if (!existing) {
        throw new AppError(
          HTTP_STATUS.NOT_FOUND,
          ERROR_CODES.TRIP_NOT_FOUND,
          'Không tìm thấy chuyến xe',
        );
      }

      ensureBranchScope(existing, scope);

      if (existing.trang_thai === TRIP_STATUS.HUY) {
        return { trip: existing, released: null };
      }

      if (existing.trang_thai !== TRIP_STATUS.SAP_CHAY) {
        throw new AppError(
          HTTP_STATUS.CONFLICT,
          ERROR_CODES.TRIP_INVALID_STATUS_TRANSITION,
          'Chỉ có thể hủy chuyến xe đang ở trạng thái Sắp chạy',
        );
      }

      const result = await this.repository.cancelTrip(id, reason, actorId, connection);

      const updated = await this.repository.findById(id, connection);
      if (!updated) {
        throw new Error('Trip was cancelled but could not be reloaded');
      }

      return { trip: updated, released: result };
    });

    if (released && released.danh_sach_ghe.length > 0) {
      publishSeatReleased({
        ma_chuyen: released.ma_chuyen,
        danh_sach_ghe: released.danh_sach_ghe,
        reason: 'CANCELLED',
      });
    }

    return { trip, changed: released !== null };
  }

  public async autoCancelExpiredTrips(limit = 50): Promise<number[]> {
    const cutoff = toDatabaseDateTime(new Date(Date.now() - EXPIRY_GRACE_MINUTES * 60_000));
    const trips = await this.repository.findExpiredSapChayTrips(cutoff, limit);
    const cancelled: number[] = [];

    for (const trip of trips) {
      try {
        const reason = trip.ma_tai_xe
          ? AUTO_CANCEL_REASON_WITH_DRIVER
          : AUTO_CANCEL_REASON_WITHOUT_DRIVER;
        const { changed } = await this.cancelScheduledTrip(
          trip.ma_chuyen, reason, { all: true, ma_chi_nhanh: null }, null,
        );
        if (changed) cancelled.push(trip.ma_chuyen);
      } catch (error) {
        logger.error({ err: error, tripId: trip.ma_chuyen }, 'trip_expiry_cancel_failed');
      }
    }

    return cancelled;
  }

  public async listAssignedToDriver(
    driverId: string,
    query: {
      trang_thai?: string;
      tu_ngay?: string;
      den_ngay?: string;
      page?: unknown;
      limit?: unknown;
    },
  ): Promise<TripListResult> {
    if (!driverId) {
      throw new AppError(
        HTTP_STATUS.UNAUTHORIZED,
        ERROR_CODES.AUTH_TOKEN_MISSING,
        'Không xác định được tài xế',
      );
    }

    const pagination = resolvePagination(query.page, query.limit);
    const status = query.trang_thai === undefined ? null : (query.trang_thai as TripStatus);

    if (status !== null && !TRIP_STATUS_VALUES.includes(status)) {
      throw new AppError(
        HTTP_STATUS.UNPROCESSABLE_ENTITY,
        ERROR_CODES.VALIDATION_ERROR,
        'Trạng thái chuyến không hợp lệ',
      );
    }

    const filters: TripListFilters = {
      tinh_di: null,
      tinh_den: null,
      ma_tuyen: null,
      ma_xe: null,
      ma_tai_xe: driverId,
      branchId: null,
      trang_thai: status,
      startUtc: query.tu_ngay ? vietnamDayRange(query.tu_ngay).start : null,
      endUtc: query.den_ngay ? vietnamDayRange(query.den_ngay).end : null,
      pagination,
      orderBy: 'driverPriority',
    };

    const result = await this.repository.list(filters);
    return {
      items: result.items,
      meta: buildPaginationMeta(result.total, pagination),
    };
  }

  public async getById(id: number): Promise<TripDetailRecord> {
    const trip = await this.repository.findById(id);
    if (!trip) {
      throw new AppError(
        HTTP_STATUS.NOT_FOUND,
        ERROR_CODES.TRIP_NOT_FOUND,
        'Không tìm thấy chuyến xe',
      );
    }

    return this.attachStops(trip);
  }

  public async getManagedById(
    id: number,
    scopeValue?: TripServiceScope,
  ): Promise<TripDetailRecord> {
    const trip = await this.getById(id);
    ensureBranchScope(trip, normalizeScope(scopeValue));
    return trip;
  }

  public async getSaleById(id: number, scopeValue?: TripServiceScope): Promise<TripDetailRecord> {
    const trip = await this.getById(id);
    ensureSalesScope(trip, normalizeScope(scopeValue));
    return { ...trip, booking_window: bookingWindow(trip) };
  }

  public async assertSaleTripScope(id: number, scopeValue?: TripServiceScope): Promise<void> {
    const trip = await this.repository.findById(id);
    if (!trip) {
      throw new AppError(
        HTTP_STATUS.NOT_FOUND,
        ERROR_CODES.TRIP_NOT_FOUND,
        'Không tìm thấy chuyến xe',
      );
    }

    ensureSalesScope(trip, normalizeScope(scopeValue));
  }

  public async getPublicById(id: number): Promise<TripDetailRecord> {
    const trip = await this.getById(id);

    if (trip.trang_thai === TRIP_STATUS.HUY) {
      throw new AppError(
        HTTP_STATUS.NOT_FOUND,
        ERROR_CODES.TRIP_NOT_FOUND,
        'Chuyến xe đã hủy.',
      );
    }

    return { ...trip, booking_window: bookingWindow(trip) };
  }

  public async create(
    input: {
      ma_tuyen: number;
      ma_xe: number;
      ma_tai_xe: string | number;
      thoi_gian_xuat_ben: string;
      thoi_gian_den_du_kien: string;
      gia_ve_co_ban: string | number;
      trang_thai?: string;
    },
    scopeValue?: TripServiceScope,
  ): Promise<TripDetailRecord> {
    const scope = normalizeScope(scopeValue);
    const times = parseTimes(input.thoi_gian_xuat_ben, input.thoi_gian_den_du_kien);
    const price = parsePrice(input.gia_ve_co_ban);
    const status = normalizeTripStatus(input.trang_thai);
    const driverId = String(input.ma_tai_xe);

    if (status !== TRIP_STATUS.SAP_CHAY) {
      throw new AppError(
        HTTP_STATUS.UNPROCESSABLE_ENTITY,
        ERROR_CODES.VALIDATION_ERROR,
        'Chuyến xe mới phải ở trạng thái SAP_CHAY',
      );
    }

    return withTransaction(async (connection) => {
      await this.validateAssignment(
        connection,
        {
          ma_tuyen: input.ma_tuyen,
          ma_xe: input.ma_xe,
          ma_tai_xe: driverId,
          start: times.start,
          end: times.end,
        },
        scope,
        null,
      );

      const id = await this.repository.create(
        {
          ma_tuyen: input.ma_tuyen,
          ma_xe: input.ma_xe,
          ma_tai_xe: driverId,
          thoi_gian_xuat_ben: times.start,
          thoi_gian_den_du_kien: times.end,
          gia_ve_co_ban: price,
          trang_thai: status,
        },
        connection,
      );

      const created = await this.repository.findById(id, connection);
      if (!created) {
        throw new Error('Trip was created but could not be reloaded');
      }

      return this.attachStops(created);
    });
  }

  public async update(
    id: number,
    input: {
      ma_tuyen: number;
      ma_xe: number;
      ma_tai_xe: string | number;
      thoi_gian_xuat_ben: string;
      thoi_gian_den_du_kien: string;
      gia_ve_co_ban: string | number;
    },
    scopeValue?: TripServiceScope,
  ): Promise<TripDetailRecord> {
    const scope = normalizeScope(scopeValue);
    const times = parseTimes(input.thoi_gian_xuat_ben, input.thoi_gian_den_du_kien);
    const price = parsePrice(input.gia_ve_co_ban);
    const driverId = String(input.ma_tai_xe);

    return withTransaction(async (connection) => {
      const existing = await this.repository.lockTripRow(id, connection);
      if (!existing) {
        throw new AppError(
          HTTP_STATUS.NOT_FOUND,
          ERROR_CODES.TRIP_NOT_FOUND,
          'Không tìm thấy chuyến xe',
        );
      }

      ensureBranchScope(existing, scope);

      if (existing.trang_thai !== TRIP_STATUS.SAP_CHAY) {
        throw new AppError(
          HTTP_STATUS.CONFLICT,
          ERROR_CODES.TRIP_INVALID_STATUS_TRANSITION,
          'Chỉ có thể cập nhật chuyến xe đang ở trạng thái SAP_CHAY',
        );
      }

      const assignedVehicle = await this.validateAssignment(
        connection,
        {
          ma_tuyen: input.ma_tuyen,
          ma_xe: input.ma_xe,
          ma_tai_xe: driverId,
          start: times.start,
          end: times.end,
        },
        scope,
        id,
      );

      const [ticketCount, heldSeatCodes] = await Promise.all([
        this.repository.countTickets(id, connection),
        this.repository.findHeldSeatCodes(id, connection),
      ]);
      const vehicleChanged = existing.ma_xe !== input.ma_xe;
      const currentVehicle = vehicleChanged
        ? await this.repository.lockVehicle(existing.ma_xe, connection)
        : assignedVehicle;
      if (!currentVehicle) {
        throw new AppError(HTTP_STATUS.NOT_FOUND, ERROR_CODES.VEHICLE_NOT_FOUND, 'Không tìm thấy xe');
      }
      const nonVehicleAssignmentChanged =
        existing.ma_tuyen !== input.ma_tuyen ||
        existing.ma_tai_xe !== driverId ||
        existing.thoi_gian_xuat_ben !== toIsoUtc(times.start) ||
        existing.thoi_gian_den_du_kien !== toIsoUtc(times.end);

      let hasCommittedSeats = ticketCount > 0 || heldSeatCodes.size > 0;
      const typeChanged = currentVehicle.ma_loai_xe !== assignedVehicle.ma_loai_xe;
      if (!hasCommittedSeats && (typeChanged || nonVehicleAssignmentChanged) &&
          this.seatHoldInspector?.hasLiveSeatLocks) {
        const seats = (await this.repository.findSeatLayout(currentVehicle.ma_loai_xe, connection))
          .map(seat => seat.ky_hieu_ghe);
        hasCommittedSeats = await this.seatHoldInspector.hasLiveSeatLocks(id, seats);
      }

      if (hasCommittedSeats && nonVehicleAssignmentChanged) {
        throw new AppError(
          HTTP_STATUS.CONFLICT,
          ERROR_CODES.TRIP_IN_USE,
          'Không thể thay đổi tuyến, tài xế hoặc giờ chạy khi chuyến đã phát sinh vé hoặc ghế đang giữ. Chỉ được đổi xe thay thế.',
        );
      }

      if (hasCommittedSeats && typeChanged) {
        throw new AppError(
          HTTP_STATUS.CONFLICT,
          ERROR_CODES.TRIP_IN_USE,
          'Không thể đổi sang xe khác loại hoặc khác sơ đồ ghế khi chuyến đã có vé đặt hoặc ghế đang giữ. Vui lòng chọn xe cùng loại.',
        );
      }

      await this.repository.update(
        id,
        {
          ma_tuyen: input.ma_tuyen,
          ma_xe: input.ma_xe,
          ma_tai_xe: driverId,
          thoi_gian_xuat_ben: times.start,
          thoi_gian_den_du_kien: times.end,
          gia_ve_co_ban: price,
        },
        connection,
      );

      const updated = await this.repository.findById(id, connection);
      if (!updated) {
        throw new Error('Trip was updated but could not be reloaded');
      }

      return this.attachStops(updated);
    });
  }

  public async changeStatus(
    id: number,
    statusValue: string,
    scopeValue?: TripServiceScope,
  ): Promise<TripDetailRecord> {
    const scope = normalizeScope(scopeValue);
    const status = normalizeTripStatus(statusValue);
    const trip = await withTransaction(async (connection) => {
      const existing = await this.repository.lockTripRow(id, connection);
      if (!existing) {
        throw new AppError(HTTP_STATUS.NOT_FOUND, ERROR_CODES.TRIP_NOT_FOUND, 'Không tìm thấy chuyến xe');
      }
      ensureBranchScope(existing, scope);

      if (existing.trang_thai === status) {
        return existing;
      }

      const allowed = ALLOWED_TRANSITIONS[existing.trang_thai];
      if (!allowed.includes(status)) {
        throw new AppError(
          HTTP_STATUS.CONFLICT,
          ERROR_CODES.TRIP_INVALID_STATUS_TRANSITION,
          `Không thể chuyển trạng thái từ ${existing.trang_thai} sang ${status}`,
        );
      }

      if (status === TRIP_STATUS.HUY && (await this.repository.countTickets(id, connection)) > 0) {
        throw new AppError(
          HTTP_STATUS.CONFLICT,
          ERROR_CODES.TRIP_IN_USE,
          'Không thể hủy chuyến đã phát sinh vé',
        );
      }

      if (status === TRIP_STATUS.DANG_CHAY) {
        const vehicle = await this.repository.lockVehicle(existing.ma_xe, connection);
        if (!vehicle) {
          throw new AppError(
            HTTP_STATUS.CONFLICT,
            ERROR_CODES.VEHICLE_NOT_FOUND,
            'Không tìm thấy xe được phân công cho chuyến',
          );
        }

        if (vehicle.trang_thai === 'BAO_DUONG') {
          throw new AppError(
            HTTP_STATUS.CONFLICT,
            ERROR_CODES.VEHICLE_NOT_AVAILABLE,
            `Xe ${vehicle.bien_so_xe} đang bảo dưỡng, không thể bắt đầu chuyến.`,
          );
        }
      }

      await this.repository.updateStatus(id, status, connection);
      const updated = await this.repository.findById(id, connection);
      if (!updated) {
        throw new Error('Trip status was changed but could not be reloaded');
      }
      return updated;
    });

    return this.attachStops(trip);
  }

  public async delete(id: number, scopeValue?: TripServiceScope): Promise<void> {
    const scope = normalizeScope(scopeValue);
    const existing = await this.getById(id);
    ensureBranchScope(existing, scope);

    if (
      existing.trang_thai === TRIP_STATUS.DANG_CHAY ||
      existing.trang_thai === TRIP_STATUS.HOAN_THANH
    ) {
      throw new AppError(
        HTTP_STATUS.CONFLICT,
        ERROR_CODES.TRIP_IN_USE,
        'Không thể xóa chuyến đang chạy hoặc đã hoàn thành',
      );
    }

    if ((await this.repository.countTickets(id)) > 0) {
      throw new AppError(
        HTTP_STATUS.CONFLICT,
        ERROR_CODES.TRIP_IN_USE,
        'Không thể xóa chuyến đã phát sinh vé',
      );
    }

    const deleted = await this.repository.delete(id);
    if (!deleted) {
      throw new AppError(
        HTTP_STATUS.NOT_FOUND,
        ERROR_CODES.TRIP_NOT_FOUND,
        'Không tìm thấy chuyến xe',
      );
    }
  }

  public async getSeatMap(id: number): Promise<TripSeatMap> {
    return this.buildSeatMap(await this.getPublicById(id));
  }

  public async getSaleSeatMap(id: number, scopeValue?: TripServiceScope): Promise<TripSeatMap> {
    const trip = await this.getById(id);
    ensureSalesScope(trip, normalizeScope(scopeValue));
    return this.buildSeatMap(trip);
  }

  private async buildSeatMap(trip: TripDetailRecord): Promise<TripSeatMap> {
    const id = trip.ma_chuyen;
    const heldSeatsPromise = this.seatHoldInspector
      ? this.seatHoldInspector.getActiveSeatExpirations
        ? this.seatHoldInspector.getActiveSeatExpirations(id)
        : this.seatHoldInspector
            .getActiveSeatCodes(id)
            .then((seats) => new Map([...seats].map((seat) => [seat, null])))
      : Promise.resolve(new Map<string, string | null>());
    const [layout, bookedSeats, mirrorHeldSeats, inspectorHeldSeats] = await Promise.all([
      this.repository.findSeatLayout(trip.ma_loai_xe),
      this.repository.findBookedSeatCodes(id),
      this.repository.findHeldSeatCodes(id),
      heldSeatsPromise,
    ]);

    const seats = layout.map((seat) => {
      let status: 'TRONG' | 'DANG_GIU' | 'DA_DAT' = 'TRONG';
      let expiresAt: string | null = null;

      if (bookedSeats.has(seat.ky_hieu_ghe)) {
        status = 'DA_DAT';
      } else if (
        mirrorHeldSeats.has(seat.ky_hieu_ghe) ||
        inspectorHeldSeats.has(seat.ky_hieu_ghe)
      ) {
        status = 'DANG_GIU';
        expiresAt = inspectorHeldSeats.get(seat.ky_hieu_ghe) ?? null;
      }

      return { ...seat, trang_thai: status, expires_at: expiresAt };
    });

    return {
      ma_chuyen: trip.ma_chuyen,
      booking_window: bookingWindow(trip),
      ma_xe: trip.ma_xe,
      bien_so_xe: trip.bien_so_xe,
      ma_loai_xe: trip.ma_loai_xe,
      ten_loai_xe: trip.ten_loai_xe,
      tong_so_ghe: seats.length,
      so_ghe_trong: seats.filter((seat) => seat.trang_thai === 'TRONG').length,
      ghe: seats,
    };
  }

  private async validateAssignment(
    connection: PoolConnection,
    assignment: {
      ma_tuyen: number;
      ma_xe: number;
      ma_tai_xe: string;
      start: string;
      end: string;
    },
    scope: TripServiceScope,
    excludeId: number | null,
  ): Promise<TripVehicleInfo> {
    const route = await this.repository.lockRoute(assignment.ma_tuyen, connection);
    if (!route) {
      throw new AppError(
        HTTP_STATUS.UNPROCESSABLE_ENTITY,
        ERROR_CODES.ROUTE_NOT_FOUND,
        'Tuyến đường không tồn tại',
      );
    }

    if (!route.trang_thai) {
      throw new AppError(
        HTTP_STATUS.UNPROCESSABLE_ENTITY,
        ERROR_CODES.ROUTE_NOT_AVAILABLE,
        'Tuyến đường đang ngừng hoạt động',
      );
    }

    const vehicle = await this.repository.lockVehicle(assignment.ma_xe, connection);
    if (!vehicle) {
      throw new AppError(
        HTTP_STATUS.UNPROCESSABLE_ENTITY,
        ERROR_CODES.VEHICLE_NOT_FOUND,
        'Xe không tồn tại',
      );
    }

    if (vehicle.trang_thai !== 'HOAT_DONG' && vehicle.trang_thai !== 'DANG_CHAY') {
      throw new AppError(
        HTTP_STATUS.UNPROCESSABLE_ENTITY,
        ERROR_CODES.VEHICLE_NOT_AVAILABLE,
        'Xe không ở trạng thái hoạt động',
      );
    }

    const driver = await this.repository.lockDriver(assignment.ma_tai_xe, connection);
    if (!driver || driver.ten_vai_tro !== 'TAI_XE' || driver.trang_thai_tai_khoan !== 'HOAT_DONG') {
      throw new AppError(
        HTTP_STATUS.UNPROCESSABLE_ENTITY,
        ERROR_CODES.DRIVER_NOT_AVAILABLE,
        'Tài xế không tồn tại hoặc không khả dụng',
      );
    }

    if (!scope.all && driver.ma_chi_nhanh !== scope.ma_chi_nhanh) {
      throw new AppError(
        HTTP_STATUS.FORBIDDEN,
        ERROR_CODES.FORBIDDEN,
        'Bạn chỉ được phân công tài xế thuộc chi nhánh của mình',
      );
    }

    const schedule = {
      start: assignment.start,
      end: assignment.end,
      tinh_di: route.tinh_di,
      tinh_den: route.tinh_den,
    };

    const vehicleCandidates = await this.repository.findVehicleConflict(
      assignment.ma_xe,
      assignment.start,
      assignment.end,
      excludeId,
      connection,
    );
    const vehicleConflict = evaluateScheduleConflict(vehicleCandidates, schedule);

    if (vehicleConflict) {
      throw new AppError(
        HTTP_STATUS.CONFLICT,
        ERROR_CODES.TRIP_VEHICLE_CONFLICT,
        conflictMessage(`Xe ${vehicle.bien_so_xe}`, vehicleConflict, schedule),
        {
          ma_chuyen: vehicleConflict.candidate.ma_chuyen,
          ...(vehicleConflict.earliestStart
            ? { earliest_start: vehicleConflict.earliestStart }
            : {}),
          ...(vehicleConflict.latestStart ? { latest_start: vehicleConflict.latestStart } : {}),
        },
      );
    }

    const driverCandidates = await this.repository.findDriverConflict(
      assignment.ma_tai_xe,
      assignment.start,
      assignment.end,
      excludeId,
      connection,
    );
    const driverConflict = evaluateScheduleConflict(driverCandidates, schedule);

    if (driverConflict) {
      throw new AppError(
        HTTP_STATUS.CONFLICT,
        ERROR_CODES.TRIP_DRIVER_CONFLICT,
        conflictMessage(`Tài xế ${driver.ho_va_ten}`, driverConflict, schedule),
        {
          ma_chuyen: driverConflict.candidate.ma_chuyen,
          ...(driverConflict.earliestStart ? { earliest_start: driverConflict.earliestStart } : {}),
          ...(driverConflict.latestStart ? { latest_start: driverConflict.latestStart } : {}),
        },
      );
    }

    return vehicle;
  }

  private parseOptionalId(value: unknown): number | null {
    if (value === undefined || value === null || value === '') {
      return null;
    }

    const parsed = Number(value);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
  }

  private async attachStops(trip: TripRecord): Promise<TripDetailRecord> {
    const stops = await this.repository.findRouteStops(trip.ma_tuyen);
    return { ...trip, diem_dung: stops };
  }
}
