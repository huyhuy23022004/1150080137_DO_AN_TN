import type { AuthPayload } from '@/types/auth';

let accessToken: string | null = null;
let refreshHandler: ((payload: AuthPayload) => void) | null = null;

export function registerRefreshHandler(handler: (payload: AuthPayload) => void): void {
  refreshHandler = handler;
}

export function notifyRefreshed(payload: AuthPayload): void {
  refreshHandler?.(payload);
}
let unauthorizedHandler: (() => void) | null = null;

export function getAccessToken(): string | null {
  return accessToken;
}

export function setAccessToken(token: string | null): void {
  accessToken = token;
}

export function registerUnauthorizedHandler(handler: () => void): () => void {
  unauthorizedHandler = handler;
  return () => {
    if (unauthorizedHandler === handler) {
      unauthorizedHandler = null;
    }
  };
}

export function notifyUnauthorized(): void {
  unauthorizedHandler?.();
}
