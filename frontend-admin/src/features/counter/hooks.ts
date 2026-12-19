import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { sessionSignal } from '@/api/session';
import { counterApi } from '@/api/endpoints/counter';
import { tripsApi } from '@/api/endpoints/trips';
import { queryKeys } from '@/api/query-keys';
import { connectSocket, getSocket, joinTrip, leaveTrip } from '@/lib/socket';
import type {
  CounterQuote,
  CounterSeatMap,
  CreateCounterBookingInput,
  CreateCounterBookingResult,
  SeatBookedEvent,
  SeatHeldEvent,
  SeatReleasedEvent,
} from '@/types/counter';
import type { Trip } from '@/types/trip';

interface CounterTripFilters {
  ma_tuyen?: number;
  ngay?: string;
}

interface RealtimeHandlers {
  selectedSeats?: () => string[];
  onSeatsReleased?: (seats: string[]) => void;
  onHoldChanged?: (seat: string, id: string) => void;
  onSeatsBooked?: (event: SeatBookedEvent) => void;
}

export function useCounterTrips(filters: CounterTripFilters) {
  return useQuery({
    queryKey: queryKeys.counter.trips(filters),
    queryFn: async (): Promise<Trip[]> => {
      const result = await tripsApi.listForSale({
        ...(filters.ma_tuyen ? { ma_tuyen: filters.ma_tuyen } : {}),
        ...(filters.ngay ? { ngay: filters.ngay } : {}),
        page: 1,
        limit: 100,
      });
      return result.items;
    },
    staleTime: 30_000,
  });
}

export function useCounterTripDetail(tripId: number | null) {
  return useQuery({
    queryKey: queryKeys.trips.detail(tripId ?? 0),
    queryFn: () => counterApi.getTrip(tripId as number),
    enabled: Boolean(tripId),
    staleTime: 60_000,
  });
}

export function useCounterSeatMap(tripId: number | null, handlers: RealtimeHandlers = {}) {
  const session = sessionSignal();
  const [liveMap, setLiveMap] = useState<CounterSeatMap | null>(null);
  const [connected, setConnected] = useState(false);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const handlersRef = useRef(handlers);
  const refreshVersionRef = useRef(0);
  // The socket snapshot and subsequent events share one generation per occupied seat.
  const observed = useRef(new Map<string, string>());
  const applySnapshot = useCallback((map: CounterSeatMap) => {
    const next = new Map<string, string>();
    const cleared: string[] = [];
    const selected = new Set(handlersRef.current.selectedSeats?.());
    for (const seat of map.ghe) {
      const code = seat.ky_hieu_ghe;
      if (seat.trang_thai === 'DANG_GIU') {
        next.set(code, seat.hold_id ?? '');
        if (seat.hold_id) handlersRef.current.onHoldChanged?.(code, seat.hold_id);
      } else {
        if (seat.trang_thai === 'DA_DAT') next.set(code, '#booked');
        if (selected.has(code) || (observed.current.has(code) && observed.current.get(code) !== '#booked')) {
          cleared.push(code);
        }
      }
    }
    observed.current = next;
    if (cleared.length) handlersRef.current.onSeatsReleased?.(cleared);
    setLiveMap(map);
  }, []);
  const queryClient = useQueryClient();
  handlersRef.current = handlers;

  const query = useQuery({
    queryKey: queryKeys.counter.seatMap(tripId ?? 0),
    queryFn: () => counterApi.getSeatMap(tripId as number),
    enabled: Boolean(tripId),
  });

  const refresh = useCallback(async (): Promise<CounterSeatMap | null> => {
    if (!tripId || session.aborted) {
      return null;
    }

    const version = refreshVersionRef.current + 1;
    refreshVersionRef.current = version;

    try {
      // Only Socket.IO snapshots identify the current generation of a selected seat.
      const latest = handlersRef.current.selectedSeats?.().length && getSocket().connected
        ? await joinTrip(tripId)
        : await counterApi.getSeatMap(tripId);
      if (session.aborted || version !== refreshVersionRef.current) {
        return null;
      }

      queryClient.setQueryData(queryKeys.counter.seatMap(tripId), latest);
      applySnapshot(latest);
      return latest;
    } catch {
      return null;
    }
  }, [applySnapshot, queryClient, session, tripId]);

  useEffect(() => {
    // The initial HTTP request can finish after a more recent socket event.
    const initial = query.data;
    if (initial?.ma_chuyen === tripId) setLiveMap((current) => current ?? initial);
  }, [query.data, tripId]);

  useEffect(() => {
    if (!tripId) {
      setLiveMap(null);
      return undefined;
    }

    observed.current.clear();
    setLiveMap(null);
    const client = connectSocket();
    let disposed = false;
    let recheck: number | undefined;
    function scheduleRefresh() {
      if (recheck !== undefined) return;
      recheck = window.setTimeout(() => {
        recheck = undefined;
        void refresh();
      }, 100);
    }

    function applyStatus(
      seats: string[],
      status: 'TRONG' | 'DANG_GIU' | 'DA_DAT',
      expiresAt: string | null = null,
    ): void {
      ++refreshVersionRef.current;
      const codes = new Set(seats);
      setLiveMap((previous) => {
        if (!previous || previous.ma_chuyen !== tripId) {
          return previous;
        }

        const ghe = previous.ghe.map((seat) =>
          codes.has(seat.ky_hieu_ghe) && seat.trang_thai !== 'DA_DAT'
            ? {
                ...seat,
                trang_thai: status,
                expires_at: status === 'DANG_GIU' ? (expiresAt ?? seat.expires_at) : null,
              }
            : seat,
        );

        return {
          ...previous,
          ghe,
          so_ghe_trong: ghe.filter((seat) => seat.trang_thai === 'TRONG').length,
        };
      });
    }

    function handleHeld(payload: SeatHeldEvent): void {
      if (payload.ma_chuyen === tripId) {
        for (const seat of payload.danh_sach_ghe) {
          if (observed.current.get(seat) === '#booked') continue;
          if (payload.hold_id || !payload.extend_count) {
            observed.current.set(seat, payload.hold_id ?? '');
          }
          if (payload.hold_id) handlersRef.current.onHoldChanged?.(seat, payload.hold_id);
        }
        applyStatus(payload.danh_sach_ghe, 'DANG_GIU', payload.expires_at);
      }
    }

    function handleReleased(payload: SeatReleasedEvent): void {
      if (payload.ma_chuyen !== tripId) {
        return;
      }

      const released = payload.danh_sach_ghe.filter((seat) => {
        const current = observed.current.get(seat);
        const id = payload.hold_ids?.[seat];
        if (payload.reason === 'RELEASED' || payload.reason === 'EXPIRED') {
          if (current === '#booked') return false;
          if (id && current) return current === id;
        }
        // Refunds, cancellations and legacy messages need a fresh snapshot.
        scheduleRefresh();
        return false;
      });
      if (!released.length) return;
      for (const seat of released) observed.current.delete(seat);
      applyStatus(released, 'TRONG');
      handlersRef.current.onSeatsReleased?.(released);
    }

    function handleBooked(payload: SeatBookedEvent): void {
      if (payload.ma_chuyen !== tripId) {
        return;
      }

      for (const seat of payload.danh_sach_ghe) observed.current.set(seat, '#booked');
      applyStatus(payload.danh_sach_ghe, 'DA_DAT');
      handlersRef.current.onSeatsBooked?.(payload);
    }

    function handleConnect(): void {
      setConnected(true);
      setConnectionError(null);
      const version = ++refreshVersionRef.current;
      joinTrip(tripId as number)
        .then((map) => {
          if (disposed) return;
          if (version === refreshVersionRef.current) applySnapshot(map);
          else scheduleRefresh();
        })
        .catch((error: unknown) => {
          if (!disposed) {
            setConnectionError(
              error instanceof Error ? error.message : 'Không thể tham gia chuyến',
            );
          }
        });
    }

    function handleDisconnect(): void {
      ++refreshVersionRef.current;
      setConnected(false);
    }

    function handleConnectError(error: Error): void {
      setConnected(false);
      setConnectionError(error.message);
    }

    client.on('connect', handleConnect);
    client.on('disconnect', handleDisconnect);
    client.on('connect_error', handleConnectError);
    client.on('seat:held', handleHeld);
    client.on('seat:released', handleReleased);
    client.on('seat:booked', handleBooked);

    if (client.connected) {
      handleConnect();
    }

    return () => {
      disposed = true;
      ++refreshVersionRef.current;
      window.clearTimeout(recheck);
      client.off('connect', handleConnect);
      client.off('disconnect', handleDisconnect);
      client.off('connect_error', handleConnectError);
      client.off('seat:held', handleHeld);
      client.off('seat:released', handleReleased);
      client.off('seat:booked', handleBooked);

      if (client.connected) {
        leaveTrip(tripId).catch(() => undefined);
      }
    };
  }, [applySnapshot, refresh, tripId]);

  useEffect(() => {
    const expirations = (liveMap?.ghe ?? [])
      .filter((seat) => seat.trang_thai === 'DANG_GIU' && seat.expires_at)
      .map((seat) => new Date(seat.expires_at as string).getTime())
      .filter((value) => Number.isFinite(value));

    if (expirations.length === 0) {
      return undefined;
    }

    const nextExpiry = Math.min(...expirations);
    const delay = Math.max(0, nextExpiry - Date.now()) + 250;
    const timer = window.setTimeout(
      () => {
        void refresh();
      },
      Math.min(delay, 2_147_483_647),
    );

    return () => window.clearTimeout(timer);
  }, [liveMap, refresh]);

  return {
    ...query,
    data: liveMap ?? query.data,
    connected,
    connectionError,
    refresh,
  };
}

export function useCounterQuote(tripId: number | null, seats: string[]) {
  return useQuery<CounterQuote>({
    queryKey: queryKeys.counter.quote(tripId ?? 0, seats),
    queryFn: () => counterApi.quote(tripId as number, seats),
    enabled: Boolean(tripId) && seats.length > 0,
    staleTime: 10_000,
  });
}

export function useCreateCounterBooking() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      input,
      idempotencyKey,
    }: {
      input: CreateCounterBookingInput;
      idempotencyKey: string;
    }): Promise<CreateCounterBookingResult> => counterApi.create(input, idempotencyKey),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.bookings.all });
      void queryClient.invalidateQueries({ queryKey: queryKeys.trips.all });
      void queryClient.invalidateQueries({ queryKey: queryKeys.counter.all });
    },
  });
}
