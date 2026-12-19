import { useMutation, useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { bookingsApi, type RefundRequest } from '@/api/endpoints/bookings';
import { sessionSignal } from '@/api/session';
import { paymentsApi } from '@/api/endpoints/payments';
import { queryKeys } from '@/api/query-keys';
import type { BookingDetail, BookingListFilters } from '@/types/booking';

const CHECKIN_POLL_INTERVAL_MS = 3_000;

export function bookingNeedsCheckinPolling(booking: BookingDetail | undefined): boolean {
  if (!booking || booking.trang_thai_don !== 'DA_THANH_TOAN') {
    return false;
  }

  return booking.chi_tiet_ve.some(
    (ticket) => ticket.trang_thai_ve === 'HIEU_LUC' && ticket.trang_thai_soat_ve !== 'DA_LEN_XE',
  );
}

export function useBookings(filters: BookingListFilters) {
  return useQuery({
    queryKey: queryKeys.bookings.list(filters),
    queryFn: () => bookingsApi.list(filters),
    placeholderData: (previous) => previous,
  });
}

export function useBookingDetail(id: string | null, pollingEnabled = false) {
  return useQuery({
    queryKey: queryKeys.bookings.detail(id ?? ''),
    queryFn: async () => {
      const order = await bookingsApi.getById(id as string);
      if (order?.ma_don_ve !== id || !Array.isArray(order.chi_tiet_ve) ||
          order.chi_tiet_ve.some(ticket => !ticket) || !Array.isArray(order.thanh_toan)) {
        throw new Error('Chi tiết đơn không hợp lệ');
      }
      return order;
    },
    enabled: Boolean(id),
    refetchInterval: (query) =>
      pollingEnabled && bookingNeedsCheckinPolling(query.state.data)
        ? CHECKIN_POLL_INTERVAL_MS
        : false,
    refetchIntervalInBackground: false,
  });
}

export function useCancelBooking() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (id: string) => bookingsApi.cancel(id),
    onSuccess: (booking) => {
      queryClient.setQueryData(queryKeys.bookings.detail(booking.ma_don_ve), booking);
      return queryClient.invalidateQueries({ queryKey: queryKeys.bookings.all });
    },
  });
}

export function useCreateVnpayPayment() {
  return useMutation({
    mutationFn: (id: string) => paymentsApi.createVnpayUrl(id),
  });
}

export function useRefundBooking() {
  const session = sessionSignal();
  const client = useQueryClient();
  const mutation = useMutation({
    retry: false,
    mutationFn: ({ id, input }: { id: string; input: RefundRequest }) => {
      session.throwIfAborted();
      return bookingsApi.refund(id, input);
    },
  });

  async function refresh(order: BookingDetail, ids: string[], updated?: BookingDetail) {
    if (session.aborted) return false;
    const detail = queryKeys.bookings.detail(order.ma_don_ve);
    await client.cancelQueries({ queryKey: detail });
    if (session.aborted) return false;
    if (updated) client.setQueryData(detail, updated);
    const keys: QueryKey[] = [detail, ['bookings', 'list'], queryKeys.trips.all, ['counter', 'trips']];
    if (order.ma_chuyen !== null) {
      keys.push(queryKeys.counter.seatMap(order.ma_chuyen), ['counter', 'quote', order.ma_chuyen]);
    }
    const results = await Promise.allSettled([
      ...keys.map(queryKey => client.invalidateQueries({ queryKey }, { throwOnError: true })),
      ...ids.map(id => client.invalidateQueries({ queryKey: queryKeys.tickets.qr(id), refetchType: 'none' })),
    ]);
    return results.every(result => result.status === 'fulfilled');
  }

  return { ...mutation, refresh };
}

export function useConfirmCashBooking() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (id: string) => bookingsApi.confirmCash(id),
    onSuccess: (booking) => {
      queryClient.setQueryData(queryKeys.bookings.detail(booking.ma_don_ve), booking);
      return queryClient.invalidateQueries({ queryKey: queryKeys.bookings.all });
    },
  });
}
