import { create } from 'zustand';
import { authApi } from '@/api/endpoints/auth';
import { refreshSession } from '@/api/http';
import { registerRefreshHandler, registerUnauthorizedHandler, setAccessToken } from '@/api/token';
import { nextSession, sessionSignal } from '@/api/session';
import { isAdminRole } from '@/lib/roles';
import type { AdminUser, AuthPayload, LoginInput, PublicUser } from '@/types/auth';

export type AuthStatus = 'bootstrapping' | 'authenticated' | 'guest';

interface AuthState {
  generation: number;
  status: AuthStatus;
  user: AdminUser | null;
  login: (input: LoginInput) => Promise<void>;
  bootstrap: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  logout: () => Promise<void>;
  logoutAll: () => Promise<void>;
  setSession: (payload: AuthPayload) => void;
  clearSession: () => void;
}

let bootstrapPromise: Promise<void> | null = null;

function toAdminUser(user: PublicUser): AdminUser {
  if (!isAdminRole(user.ten_vai_tro)) {
    throw new Error('Tài khoản không có quyền truy cập trang quản trị');
  }

  return {
    ...user,
    ten_vai_tro: user.ten_vai_tro,
  };
}

export const useAuthStore = create<AuthState>()((set, get) => ({
  generation: 0,
  status: 'bootstrapping',
  user: null,

  setSession: (payload) => {
    const user = toAdminUser(payload.nguoi_dung);
    setAccessToken(payload.access_token);
    set({ status: 'authenticated', user, generation: nextSession() });
  },

  clearSession: () => {
    setAccessToken(null);
    set({ status: 'guest', user: null, generation: nextSession() });
  },

  login: async (input) => {
    const session = sessionSignal();
    const payload = await authApi.login(input);
    if (session.aborted) throw new Error('Phiên đăng nhập đã thay đổi');

    if (!isAdminRole(payload.nguoi_dung.ten_vai_tro)) {
      await authApi.logout().catch(() => undefined);
      throw new Error('Tài khoản không có quyền truy cập trang quản trị');
    }

    get().setSession(payload);
  },

  bootstrap: () => {
    if (bootstrapPromise) {
      return bootstrapPromise;
    }

    if (get().status !== 'bootstrapping') return Promise.resolve();
    const session = sessionSignal();
    bootstrapPromise = (async () => {
      try {
        const payload = await refreshSession();
        if (session.aborted) return;

        if (!isAdminRole(payload.nguoi_dung.ten_vai_tro)) {
          await authApi.logout().catch(() => undefined);
          if (!session.aborted) get().clearSession();
          return;
        }

        get().setSession(payload);
      } catch {
        if (!session.aborted) get().clearSession();
      }
    })();

    return bootstrapPromise;
  },

  refreshProfile: async () => {
    const session = sessionSignal();
    const profile = await authApi.getProfile();
    if (!session.aborted) updateProfile(profile);
  },

  logout: () => {
    const remote = authApi.logout().catch(() => undefined);
    get().clearSession();
    return remote;
  },

  logoutAll: () => {
    const remote = authApi.logoutAll().catch(() => undefined);
    get().clearSession();
    return remote;
  },
}));

function updateProfile(profile: PublicUser) {
  const { user, clearSession } = useAuthStore.getState();
  if (!user) return;
  if (!isAdminRole(profile.ten_vai_tro)) {
    clearSession();
    return;
  }
  const changed = profile.ma_nguoi_dung !== user.ma_nguoi_dung ||
    profile.ten_vai_tro !== user.ten_vai_tro || profile.ma_chi_nhanh !== user.ma_chi_nhanh;
  useAuthStore.setState({
    user: toAdminUser(profile),
    ...(changed ? { generation: nextSession() } : {}),
  });
}

registerRefreshHandler(payload => updateProfile(payload.nguoi_dung));

registerUnauthorizedHandler(() => {
  useAuthStore.getState().clearSession();
});
