import axios, { type InternalAxiosRequestConfig } from 'axios';
import type { ApiEnvelope, ApiErrorEnvelope } from '@/types/api';
import type { AuthPayload } from '@/types/auth';
import { getAccessToken, notifyRefreshed, notifyUnauthorized, setAccessToken } from './token';
import { sessionSignal } from './session';

const baseURL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:3000/api/v1';

const AUTH_ENDPOINTS_WITHOUT_REFRESH = [
  '/auth/login',
  '/auth/register',
  '/auth/refresh',
  '/auth/forgot-password',
  '/auth/reset-password',
];

interface RetryableRequestConfig extends InternalAxiosRequestConfig {
  _retry?: boolean;
  _session?: AbortSignal;
}

export class ApiError extends Error {
  readonly status: number | undefined;
  readonly code: string;
  readonly details: unknown;
  readonly traceId: string | undefined;

  constructor(
    message: string,
    status?: number,
    code = 'UNKNOWN_ERROR',
    details?: unknown,
    traceId?: string,
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.traceId = traceId;
  }
}

export const http = axios.create({
  baseURL,
  withCredentials: true,
  timeout: 30_000,
  headers: {
    'Content-Type': 'application/json',
  },
});

const refreshClient = axios.create({
  baseURL,
  withCredentials: true,
  timeout: 30_000,
});

let refreshing: { session: AbortSignal; promise: Promise<AuthPayload> } | null = null;

function sessionEnded() {
  return new ApiError('Phiên làm việc đã thay đổi', undefined, 'SESSION_CHANGED');
}

function isAuthEndpoint(url: string | undefined): boolean {
  return AUTH_ENDPOINTS_WITHOUT_REFRESH.some((endpoint) => url?.includes(endpoint));
}

function unwrap<T>(envelope: ApiEnvelope<T>): T {
  return envelope.data;
}

export function normalizeApiError(error: unknown): ApiError {
  if (error instanceof ApiError) {
    return error;
  }

  if (axios.isAxiosError<ApiErrorEnvelope>(error)) {
    const response = error.response;
    const body = response?.data;

    if (body && typeof body.message === 'string') {
      return new ApiError(body.message, response?.status, body.code, body.details, body.trace_id);
    }

    if (error.code === 'ECONNABORTED') {
      return new ApiError('Yêu cầu quá thời gian chờ, vui lòng thử lại', undefined, 'TIMEOUT');
    }

    if (!response) {
      return new ApiError(
        'Không thể kết nối đến máy chủ, vui lòng kiểm tra kết nối mạng',
        undefined,
        'NETWORK_ERROR',
      );
    }

    return new ApiError('Đã có lỗi xảy ra, vui lòng thử lại', response.status, 'HTTP_ERROR');
  }

  if (error instanceof Error) {
    return new ApiError(error.message);
  }

  return new ApiError('Đã có lỗi xảy ra, vui lòng thử lại');
}

function firstDetailMessage(details: unknown): string | null {
  if (!Array.isArray(details) || details.length === 0) {
    return null;
  }

  const first = details[0];
  if (typeof first !== 'object' || first === null || !('message' in first)) {
    return null;
  }

  const message = (first as { message?: unknown }).message;
  return typeof message === 'string' && message.trim() ? message.trim() : null;
}

export function getApiErrorMessage(error: unknown): string {
  const normalized = normalizeApiError(error);
  return firstDetailMessage(normalized.details) ?? normalized.message;
}

export function refreshSession(): Promise<AuthPayload> {
  const session = sessionSignal();
  if (refreshing?.session === session) return refreshing.promise;

  const promise = refreshClient
    .post<ApiEnvelope<AuthPayload>>('/auth/refresh', undefined, { signal: session })
    .then((response) => {
      if (session.aborted) throw sessionEnded();
      const payload = unwrap(response.data);
      setAccessToken(payload.access_token);
      notifyRefreshed(payload);
      return payload;
    })
    .catch((error: unknown) => {
      if (session.aborted) throw sessionEnded();
      setAccessToken(null);
      notifyUnauthorized();
      throw normalizeApiError(error);
    })
    .finally(() => {
      if (refreshing?.session === session) refreshing = null;
    });

  refreshing = { session, promise };
  return promise;
}

// Chụp phiên ngay lúc gọi, trước khi logout hoặc login có thể thay token.
http.interceptors.request.use((config: RetryableRequestConfig) => {
  if (config._session?.aborted) throw sessionEnded();
  config._session = sessionSignal();
  const token = getAccessToken();
  if (token) config.headers.set('Authorization', `Bearer ${token}`);

  // Logout phải được gửi với phiên cũ ngay cả khi giao diện đã chuyển về khách.
  if (config.method === 'get' && !config.signal) config.signal = config._session;
  return config;
}, (error: unknown) => { throw error; }, { synchronous: true });

http.interceptors.response.use(
  (response) => {
    if ((response.config as RetryableRequestConfig)._session?.aborted) throw sessionEnded();
    return response;
  },
  async (error: unknown) => {
    if (axios.isAxiosError(error)) {
      const original = error.config as RetryableRequestConfig | undefined;

      if (original?._session?.aborted) throw sessionEnded();
      if (
        error.response?.status === 401 &&
        original?._session &&
        !original.url?.startsWith('/auth/logout') &&
        !original._retry &&
        !isAuthEndpoint(original.url)
      ) {
        original._retry = true;

        try {
          await refreshSession();
          if (original._session.aborted) throw sessionEnded();
          return http(original);
        } catch (refreshError) {
          return Promise.reject(normalizeApiError(refreshError));
        }
      }
    }

    return Promise.reject(normalizeApiError(error));
  },
);
