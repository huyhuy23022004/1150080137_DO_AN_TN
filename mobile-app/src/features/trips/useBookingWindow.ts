import { useEffect, useMemo, useReducer, useRef } from 'react';
import { useAppResume } from '../../hooks/useAppResume';
import type { BookingWindow } from '../../types/trip';

// Anchor to server time on receipt. A constant device clock offset cancels out.
function observeWindow(snapshot?: BookingWindow) {
  const received = Date.now();
  return () => {
    if (!snapshot) return { reason: 'Chưa xác định được giờ đóng bán.' };
    const { status, departure_ms, closes_at_ms, server_time_ms } = snapshot;
    const now = server_time_ms + Math.max(0, Date.now() - received);
    if (status === 'HUY') return { reason: 'Chuyến xe đã hủy.' };
    if (![now, departure_ms, closes_at_ms].every(Number.isFinite)) {
      return { reason: 'Chưa xác định được giờ đóng bán.' };
    }
    if (status !== 'SAP_CHAY' || now >= departure_ms) return { reason: 'Chuyến xe đã khởi hành.' };
    if (now > closes_at_ms) {
      return { reason: 'Chuyến xe đã ngừng nhận đặt vé.', delay: departure_ms - now };
    }
    // The close instant is inclusive, but departure itself is never bookable.
    return { reason: null, delay: Math.min(closes_at_ms + 1, departure_ms) - now };
  };
}

export function useBookingWindow(snapshot?: BookingWindow) {
  const read = useMemo(() => observeWindow(snapshot), [snapshot]);
  const [, tick] = useReducer((n: number) => n + 1, 0);
  const { reason, delay } = read();
  useEffect(() => {
    if (delay === undefined) return;
    const timer = setTimeout(tick, Math.min(delay, 2_147_483_647));
    return () => clearTimeout(timer);
  }, [delay, read]);

  return { reason, isClosed: () => Boolean(read().reason) };
}

type FocusEvents = {
  addListener: (event: 'blur' | 'focus', listener: () => void) => () => void;
};

export function useBookingRefresh(navigation: FocusEvents, reload: () => void) {
  const refresh = useRef(reload);
  useEffect(() => { refresh.current = reload; }, [reload]);
  useAppResume(reload);
  useEffect(() => {
    let returning = false;
    const blur = navigation.addListener?.('blur', () => { returning = true; });
    const focus = navigation.addListener?.('focus', () => {
      if (returning) refresh.current();
      returning = false;
    });
    return () => {
      blur?.();
      focus?.();
    };
  }, [navigation]);
}
