import { useIsFocused } from '@react-navigation/native';
import { useCallback, useLayoutEffect, useRef } from 'react';
import { selectCurrentUser } from '../../store/authSlice';
import { useAppSelector } from '../../store/hooks';

export const selectTripAgain = 'Mã chuyến không hợp lệ. Vui lòng chọn lại chuyến.';

export function validTripId(id: unknown): id is number {
  return typeof id === 'number' && Number.isSafeInteger(id) && id > 0;
}

// Mount a fresh view for each driver, trip and return to the screen.
export function useCheckinScope() {
  const focused = useIsFocused();
  const user = useAppSelector(selectCurrentUser);
  return focused ? user?.ma_nguoi_dung : undefined;
}

export function useScreenRequest() {
  const request = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    const controller = new AbortController();
    request.current = controller;
    return () => controller.abort();
  }, []);
  return useCallback(() => request.current?.signal, []);
}
