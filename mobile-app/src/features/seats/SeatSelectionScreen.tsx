import { Ionicons } from '@expo/vector-icons';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { getAccessToken, refreshAccessToken } from '../../api/client';
import { bookingsApi } from '../../api/endpoints/bookings';
import { tripsApi } from '../../api/endpoints/trips';
import { getErrorMessage, normalizeApiError } from '../../api/errors';
import { Button } from '../../components/Button';
import { InlineNotice } from '../../components/InlineNotice';
import { Screen } from '../../components/Screen';
import { ErrorView, LoadingView } from '../../components/StatusView';
import { useBookingRefresh, useBookingWindow } from '../trips/useBookingWindow';
import type { AppStackParamList } from '../../navigation/types';
import {
  connectTripSocket,
  createTripSocket,
  extendSeatHold,
  holdSeats,
  joinTrip,
  leaveTrip,
  releaseSeats,
  untrackTripSocket,
  type SeatBookedEvent,
  type SeatHeldEvent,
  type SeatReleasedEvent,
  type TripSocket,
} from '../../services/socket';
import { colors, radius, spacing, typography } from '../../theme/colors';
import type { BookingQuote } from '../../types/booking';
import type { SeatAvailability, SeatMap, TripDetail, TripSeat } from '../../types/trip';
import { formatCountdown, formatCurrency, formatDateTime } from '../../utils/format';
import { createOwnerRef } from '../../utils/owner-ref';
import { groupSeatsByFloor } from '../../utils/seat-layout';
import {
  calculateSeatPrice,
  calculateTicketPrices,
  seatTypeLabel,
} from '../../utils/ticket-pricing';

type Props = NativeStackScreenProps<AppStackParamList, 'SeatSelection'>;

const MAX_SEATS = 5;

function seatCaption(seat: TripSeat, selected: boolean) {
  if (selected) return seat.loai_cho === 'VIP' ? '✓ VIP' : '✓ Chọn';
  if (seat.trang_thai === 'DANG_GIU') return 'Đang giữ';
  if (seat.trang_thai === 'DA_DAT') return 'Đã đặt';
  return seatTypeLabel(seat.loai_cho);
}

function seatTone(seat: TripSeat, selected: boolean, pending: boolean) {
  if (selected) {
    return {
      container: styles.seatSelected,
      label: styles.seatLabelSelected,
      caption: styles.seatCaptionSelected,
    };
  }

  if (pending) {
    return {
      container: styles.seatPending,
      label: styles.seatLabelMuted,
      caption: styles.seatCaptionMuted,
    };
  }

  if (seat.trang_thai === 'DA_DAT') {
    return {
      container: styles.seatBooked,
      label: styles.seatLabelMuted,
      caption: styles.seatCaptionMuted,
    };
  }

  if (seat.trang_thai === 'DANG_GIU') {
    return {
      container: styles.seatHeld,
      label: styles.seatLabelHeld,
      caption: styles.seatCaptionHeld,
    };
  }

  return {
    container: styles.seatAvailable,
    label: styles.seatLabel,
    caption: styles.seatCaption,
  };
}

export function SeatSelectionScreen({ route, navigation }: Props) {
  const { tripId } = route.params;
  const { fontScale } = useWindowDimensions();
  const seatSize = { width: Math.ceil(52 * Math.max(1, fontScale)) };
  const rowLabelSize = { width: Math.ceil(24 * Math.max(1, fontScale)) };
  const [trip, setTrip] = useState<TripDetail | null>(null);
  const [seatMap, setSeatMap] = useState<SeatMap | null>(null);
  const [quote, setQuote] = useState<BookingQuote | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [socketError, setSocketError] = useState<string | null>(null);
  const [isConnected, setIsConnected] = useState(false);
  const [selectedCodes, setSelectedCodes] = useState<string[]>([]);
  const [pendingCode, setPendingCode] = useState<string | null>(null);
  const [holdExpiresAt, setHoldExpiresAt] = useState<string | null>(null);
  const [now, setNow] = useState<number | null>(null);
  const [canExtend, setCanExtend] = useState(false);
  const [extending, setExtending] = useState(false);
  const [activeFloor, setActiveFloor] = useState(1);
  const [reloadKey, setReloadKey] = useState(0);

  const ownerRefRef = useRef(createOwnerRef());
  const socketRef = useRef<TripSocket | null>(null);
  const selectedRef = useRef<string[]>([]);
  const holdIds = useRef<Record<string, string>>({});
  const observed = useRef(new Map<string, string>());
  const revision = useRef(0);
  const mountedRef = useRef(true);

  const floors = useMemo(() => groupSeatsByFloor(seatMap?.ghe ?? []), [seatMap]);
  const currentFloor = floors.find((floor) => floor.tang === activeFloor) ?? floors[0];
  const layout = useMemo(() => {
    if (!currentFloor) return [];
    const columns = Math.max(...currentFloor.rows.flatMap((row) => row.seats.map((seat) => seat.cot)));
    return currentFloor.rows.map((row) => ({
      hang: row.hang,
      cells: Array.from({ length: columns }, (_, index) =>
        row.seats.find((seat) => seat.cot === index + 1),
      ),
    }));
  }, [currentFloor]);
  const selectedSeats = useMemo(
    () => (seatMap?.ghe ?? []).filter((seat) => selectedCodes.includes(seat.ky_hieu_ghe)),
    [seatMap, selectedCodes],
  );
  const quoteMatchesSelection = useMemo(
    () =>
      quote !== null &&
      quote.danh_sach_ghe.length === selectedCodes.length &&
      quote.danh_sach_ghe.every((seat) => selectedCodes.includes(seat.ky_hieu_ghe)),
    [quote, selectedCodes],
  );
  const quotePriceByCode = useMemo(
    () =>
      new Map(
        (quoteMatchesSelection ? (quote?.danh_sach_ghe ?? []) : []).map((seat) => [
          seat.ky_hieu_ghe,
          seat.gia_ve,
        ]),
      ),
    [quote, quoteMatchesSelection],
  );
  const ticketPrices = useMemo(
    () => calculateTicketPrices(trip?.gia_ve_co_ban ?? 0),
    [trip?.gia_ve_co_ban],
  );
  const totalPrice = quoteMatchesSelection
    ? Number(quote?.tong_tien ?? 0)
    : selectedSeats.reduce(
        (total, seat) => total + calculateSeatPrice(trip?.gia_ve_co_ban ?? 0, seat.loai_cho),
        0,
      );
  const priceForSeat = (seat: TripSeat): number => {
    const quotedPrice = quotePriceByCode.get(seat.ky_hieu_ghe);
    return quotedPrice !== undefined
      ? Number(quotedPrice)
      : calculateSeatPrice(trip?.gia_ve_co_ban ?? 0, seat.loai_cho);
  };
  const secondsLeft =
    holdExpiresAt && now !== null
      ? Math.max(0, Math.floor((new Date(holdExpiresAt).getTime() - now) / 1000))
      : null;

  const changeSelection = useCallback((mutator: (current: string[]) => string[]) => {
    const next = mutator(selectedRef.current);
    for (const code of selectedRef.current) {
      if (!next.includes(code)) delete holdIds.current[code];
    }
    selectedRef.current = next;
    setSelectedCodes(next);

    if (next.length === 0) {
      setQuote(null);
      setHoldExpiresAt(null);
      setCanExtend(false);
    }
  }, []);

  const applySeatStatus = useCallback((codes: string[], status: SeatAvailability) => {
    ++revision.current;
    const target = new Set(codes);

    setSeatMap((current) => {
      if (!current) {
        return current;
      }

      const ghe = current.ghe.map((seat) => {
        if (!target.has(seat.ky_hieu_ghe) || seat.trang_thai === 'DA_DAT') {
          return seat;
        }

        return { ...seat, trang_thai: status };
      });

      return {
        ...current,
        ghe,
        so_ghe_trong: ghe.filter((seat) => seat.trang_thai === 'TRONG').length,
      };
    });
  }, []);

  const applySnapshot = useCallback((map: SeatMap) => {
    const next = new Map<string, string>();
    for (const seat of map.ghe) {
      if (seat.trang_thai === 'DA_DAT') next.set(seat.ky_hieu_ghe, '#booked');
      if (seat.trang_thai === 'DANG_GIU') {
        const id = (seat as TripSeat & { hold_id?: string }).hold_id;
        next.set(seat.ky_hieu_ghe, id ?? '');
      }
    }
    observed.current = next;
    const valid = selectedRef.current.filter((code) => {
      const id = next.get(code);
      return id !== undefined && id !== '#booked' && (!id || id === holdIds.current[code]);
    });
    if (valid.length !== selectedRef.current.length) changeSelection(() => valid);
    setSeatMap(map);
  }, [changeSelection]);

  const refreshSeatMap = useCallback(async () => {
    const version = ++revision.current;
    try {
      const socket = socketRef.current;
      // A socket snapshot also identifies a replacement hold on the same seat.
      const snapshot = socket?.connected && selectedRef.current.length
        ? (await joinTrip(socket, tripId)).data?.so_do_ghe
        : undefined;
      const latest = snapshot ?? await tripsApi.getSeatMap(tripId);
      if (mountedRef.current && version === revision.current) applySnapshot(latest);
    } catch (error) {
      const failure = normalizeApiError(error);
      if (mountedRef.current && version === revision.current && failure.code === 'TRIP_NOT_FOUND') {
        setLoadError(failure.message);
      }
    }
  }, [applySnapshot, tripId]);

  const sale = useBookingWindow(seatMap?.booking_window ?? trip?.booking_window);
  useBookingRefresh(navigation, () => {
    void refreshSeatMap();
  });

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    let active = true;

    const load = async () => {
      setLoading(true);
      setLoadError(null);

      try {
        const version = ++revision.current;
        const [detail, seats] = await Promise.all([
          tripsApi.getDetail(tripId),
          tripsApi.getSeatMap(tripId),
        ]);

        if (active) {
          setTrip(detail);
          if (version === revision.current) applySnapshot(seats);
          else setSeatMap((current) => current ?? seats);
        }
      } catch (error) {
        if (active) {
          setLoadError(getErrorMessage(error));
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    };

    void load();

    return () => {
      active = false;
    };
  }, [applySnapshot, reloadKey, tripId]);

  useEffect(() => {
    if (selectedCodes.length === 0) {
      return undefined;
    }

    let active = true;

    bookingsApi
      .quote(tripId, selectedCodes)
      .then((quotation) => {
        if (active) {
          setQuote(quotation);
        }
      })
      .catch(() => {
        if (active) {
          setQuote(null);
        }
      });

    return () => {
      active = false;
    };
  }, [selectedCodes, tripId]);

  useEffect(() => {
    const token = getAccessToken();
    if (!token) {
      const timer = setTimeout(() => {
        setSocketError('Phiên đăng nhập không hợp lệ. Vui lòng đăng nhập lại.');
      }, 0);

      return () => clearTimeout(timer);
    }

    const ownerRef = ownerRefRef.current;
    const sessionIds = holdIds.current;
    const invalidateSnapshot = () => { ++revision.current; };
    const socket = createTripSocket(token);
    socketRef.current = socket;
    let recheck: ReturnType<typeof setTimeout> | undefined;
    const scheduleRefresh = () => {
      if (recheck !== undefined) return;
      recheck = setTimeout(() => {
        recheck = undefined;
        void refreshSeatMap();
      }, 100);
    };

    const handleHeld = (event: SeatHeldEvent) => {
      if (event.ma_chuyen !== tripId) {
        return;
      }

      for (const code of event.danh_sach_ghe) {
        if (observed.current.get(code) === '#booked') continue;
        if (event.hold_id || !event.extend_count) observed.current.set(code, event.hold_id ?? '');
        if (event.hold_id && holdIds.current[code] && holdIds.current[code] !== event.hold_id) {
          changeSelection((current) => current.filter((seat) => seat !== code));
        }
      }
      applySeatStatus(event.danh_sach_ghe, 'DANG_GIU');

      if (event.danh_sach_ghe.some((code) => selectedRef.current.includes(code))) {
        setNow(null);
        setHoldExpiresAt(event.expires_at);
        setCanExtend(event.can_extend);
      }
    };

    const handleReleased = (event: SeatReleasedEvent) => {
      if (event.ma_chuyen !== tripId) return;
      const released = event.danh_sach_ghe.filter((code) => {
        const current = observed.current.get(code);
        const id = event.hold_ids?.[code];
        if (event.reason === 'RELEASED' || event.reason === 'EXPIRED') {
          if (current === '#booked') return false;
          if (id && current) return current === id;
        }
        scheduleRefresh();
        return false;
      });
      if (!released.length) return;
      for (const code of released) observed.current.delete(code);
      if (selectedRef.current.some((code) => released.includes(code))) {
        changeSelection((current) => current.filter((code) => !released.includes(code)));
      }
      applySeatStatus(released, 'TRONG');
    };

    const handleBooked = (event: SeatBookedEvent) => {
      if (event.ma_chuyen !== tripId) {
        return;
      }

      for (const code of event.danh_sach_ghe) observed.current.set(code, '#booked');
      changeSelection((current) => current.filter((code) => !event.danh_sach_ghe.includes(code)));
      applySeatStatus(event.danh_sach_ghe, 'DA_DAT');
    };

    const handleConnect = async () => {
      setIsConnected(true);
      setSocketError(null);

      const version = ++revision.current;
      const ack = await joinTrip(socket, tripId);
      if (socketRef.current !== socket || !socket.connected) return;
      if (!ack.success) {
        setSocketError(ack.message ?? 'Không thể tham gia phòng chuyến xe.');
        return;
      }

      if (ack.data?.so_do_ghe && mountedRef.current) {
        if (version === revision.current) applySnapshot(ack.data.so_do_ghe);
        else scheduleRefresh();
      }
    };

    let refreshing = false;

    const handleDisconnect = () => {
      ++revision.current;
      setIsConnected(false);
    };

    const handleConnectError = async (error: Error) => {
      setIsConnected(false);

      if (error.message.includes('AUTH_TOKEN_INVALID') && !refreshing) {
        refreshing = true;

        try {
          const token = await refreshAccessToken();
          if (!mountedRef.current) {
            return;
          }

          socket.auth = { token };
          socket.connect();
          return;
        } catch {
          if (mountedRef.current) {
            setSocketError('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
          }
          return;
        } finally {
          refreshing = false;
        }
      }

      setSocketError(error.message || 'Không thể kết nối realtime.');
    };

    socket.on('seat:held', handleHeld);
    socket.on('seat:released', handleReleased);
    socket.on('seat:booked', handleBooked);
    socket.on('connect', () => {
      void handleConnect();
    });
    socket.on('disconnect', handleDisconnect);
    socket.on('connect_error', handleConnectError);
    connectTripSocket(socket);

    if (socket.connected) {
      void handleConnect();
    }

    return () => {
      invalidateSnapshot();
      clearTimeout(recheck);
      untrackTripSocket(socket);
      socket.off('seat:held', handleHeld);
      socket.off('seat:released', handleReleased);
      socket.off('seat:booked', handleBooked);
      socket.off('connect');
      socket.off('disconnect', handleDisconnect);
      socket.off('connect_error', handleConnectError);

      if (socket.connected) {
        const codes = selectedRef.current;
        const release = codes.length > 0
          ? releaseSeats(socket, tripId, ownerRef, codes, { ...sessionIds })
          : Promise.resolve();
        void release
          .then(() => leaveTrip(socket, tripId))
          .finally(() => socket.disconnect());
      } else {
        socket.disconnect();
      }

      socketRef.current = null;
    };
  }, [applySeatStatus, applySnapshot, changeSelection, refreshSeatMap, tripId]);

  useEffect(() => {
    if (!isConnected) {
      return;
    }

    const timer = setInterval(() => {
      void refreshSeatMap();
    }, 20_000);

    return () => clearInterval(timer);
  }, [isConnected, refreshSeatMap]);

  useEffect(() => {
    if (!holdExpiresAt) {
      return;
    }

    const expiresAt = new Date(holdExpiresAt).getTime();
    const updateClock = () => setNow(Date.now());
    const initialTimer = setTimeout(updateClock, 0);
    const clockTimer = setInterval(updateClock, 1_000);
    const expiryTimer = setTimeout(
      () => {
        const socket = socketRef.current;
        const codes = selectedRef.current;

        if (socket?.connected && codes.length > 0) {
          void releaseSeats(socket, tripId, ownerRefRef.current, codes, { ...holdIds.current })
            .catch(() => undefined);
        }

        setHoldExpiresAt(null);
        setNow(null);
        setCanExtend(false);
        changeSelection(() => []);

        void refreshSeatMap();
        Alert.alert('Hết thời gian giữ ghế', 'Vui lòng chọn lại ghế để tiếp tục.');
      },
      Math.max(0, expiresAt - Date.now()),
    );

    return () => {
      clearTimeout(initialTimer);
      clearInterval(clockTimer);
      clearTimeout(expiryTimer);
    };
  }, [changeSelection, holdExpiresAt, refreshSeatMap, tripId]);

  const handleSeatPress = async (seat: TripSeat) => {
    if (pendingCode) {
      return;
    }

    const isSelected = selectedRef.current.includes(seat.ky_hieu_ghe);
    if (!isSelected && sale.isClosed()) return;

    if (!isSelected && (seat.trang_thai === 'DA_DAT' || seat.trang_thai === 'DANG_GIU')) {
      return;
    }

    const socket = socketRef.current;
    if (!socket?.connected) {
      Alert.alert('Chưa kết nối', 'Đang kết nối lại realtime. Vui lòng thử lại sau vài giây.');
      return;
    }

    if (!isSelected && selectedRef.current.length >= MAX_SEATS) {
      Alert.alert('Đã chọn tối đa', `Mỗi lần đặt vé chỉ được chọn tối đa ${MAX_SEATS} ghế.`);
      return;
    }

    setPendingCode(seat.ky_hieu_ghe);

    try {
      if (isSelected) {
        const code = seat.ky_hieu_ghe;
        const expected = holdIds.current[code];
        const ack = await releaseSeats(socket, tripId, ownerRefRef.current, [code], { ...holdIds.current });
        if (!selectedRef.current.includes(code) || holdIds.current[code] !== expected) return;

        if (ack.success) {
          if (!ack.data?.danh_sach_ghe.includes(code)) {
            await refreshSeatMap();
            return;
          }
          changeSelection((current) => current.filter((seatCode) => seatCode !== code));
          observed.current.delete(code);
          applySeatStatus([code], 'TRONG');

          if (selectedRef.current.length === 0) {
            setHoldExpiresAt(null);
            setNow(null);
            setCanExtend(false);
          }
        } else {
          Alert.alert('Không thể bỏ ghế', ack.message ?? 'Vui lòng thử lại.');
          await refreshSeatMap();
        }

        return;
      }

      const ack = await holdSeats(socket, tripId, [seat.ky_hieu_ghe], ownerRefRef.current);

      if (ack.success) {
        const code = seat.ky_hieu_ghe;
        const current = observed.current.get(code);
        if (current === '#booked' || (current && ack.data?.hold_id && current !== ack.data.hold_id)) {
          await refreshSeatMap();
          return;
        }
        if (ack.data?.hold_id) {
          holdIds.current[code] = ack.data.hold_id;
          observed.current.set(code, ack.data.hold_id);
        }
        changeSelection((current) => [...current, seat.ky_hieu_ghe]);
        applySeatStatus([seat.ky_hieu_ghe], 'DANG_GIU');
        if (ack.data?.expires_at) {
          setNow(null);
          setHoldExpiresAt(ack.data.expires_at);
          setCanExtend(ack.data.can_extend);
        }
      } else {
        Alert.alert('Không thể giữ ghế', ack.message ?? 'Ghế có thể vừa được người khác chọn.');
        await refreshSeatMap();
      }
    } finally {
      if (mountedRef.current) {
        setPendingCode(null);
      }
    }
  };

  const handleExtend = async () => {
    const socket = socketRef.current;
    if (sale.isClosed() || !socket?.connected || selectedRef.current.length === 0) {
      return;
    }

    setExtending(true);

    try {
      const ack = await extendSeatHold(socket, tripId, ownerRefRef.current);
      if (ack.success && ack.data?.expires_at) {
        setNow(null);
        setHoldExpiresAt(ack.data.expires_at);
        setCanExtend(ack.data.can_extend);
        Alert.alert('Đã gia hạn', 'Thời gian giữ ghế đã được gia hạn thêm 5 phút.');
      } else {
        Alert.alert('Không thể gia hạn', ack.message ?? 'Vui lòng chọn lại ghế.');
        setHoldExpiresAt(null);
        setNow(null);
        setCanExtend(false);
        changeSelection(() => []);
        await refreshSeatMap();
      }
    } finally {
      if (mountedRef.current) {
        setExtending(false);
      }
    }
  };

  if (loading) {
    return <LoadingView message="Đang tải sơ đồ ghế..." />;
  }

  if (loadError || !seatMap || !trip) {
    return (
      <ErrorView
        message={loadError ?? 'Không thể tải sơ đồ ghế.'}
        onRetry={() => setReloadKey((value) => value + 1)}
      />
    );
  }

  return (
    <Screen padded={false} edges={['left', 'right', 'bottom']} style={styles.screen}>
      <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
        <View style={styles.summaryCard}>
          <Text style={styles.routeName}>{trip.ten_tuyen}</Text>
          <View style={styles.summaryRow}>
            <Text style={styles.departure}>{formatDateTime(trip.thoi_gian_xuat_ben)}</Text>
            <Text style={styles.availability}>{seatMap.so_ghe_trong} ghế trống</Text>
          </View>
          <Text style={styles.busInfo}>{trip.ten_loai_xe} · {trip.bien_so_xe}</Text>
          <View style={styles.summaryRow}>
            <Text style={styles.price}>Thường: {formatCurrency(ticketPrices.thuong)}</Text>
            <Text style={styles.vipPrice}>VIP: {formatCurrency(ticketPrices.vip)}</Text>
          </View>

          <View style={styles.connectionRow}>
            <View
              style={[styles.connectionDot, isConnected ? styles.connected : styles.disconnected]}
            />
            <Text style={styles.connectionText}>
              {isConnected
                ? 'Đang cập nhật trực tiếp'
                : 'Đang kết nối lại...'}
            </Text>
          </View>
        </View>

        {socketError ? <InlineNotice tone="warning" message={socketError} /> : null}

        {floors.length > 1 ? (
          <View style={styles.floorTabs}>
            {floors.map((floor) => {
              const active = currentFloor?.tang === floor.tang;
              return (
                <Pressable
                  key={floor.tang}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  onPress={() => setActiveFloor(floor.tang)}
                  style={[styles.floorTab, active ? styles.floorTabActive : null]}
                >
                  <Text style={[styles.floorTabText, active ? styles.floorTabTextActive : null]}>
                    {floor.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        ) : null}

        <View style={styles.busCard}>
          <View style={styles.driverArea}>
            <Ionicons name="speedometer-outline" size={18} color={colors.muted} />
            <Text style={styles.driverLabel}>Khu vực tài xế</Text>
          </View>

          {currentFloor ? (
            <ScrollView horizontal contentContainerStyle={styles.rows}>
              {layout.map((row) => (
                <View key={row.hang} style={styles.seatRow}>
                  <Text style={[styles.rowNumber, rowLabelSize]}>{row.hang}</Text>
                  <View style={styles.seatRowContent}>
                    {row.cells.map((seat, col) => {
                      if (!seat) return <View key={`gap-${col}`} style={seatSize} />;
                      const selected = selectedCodes.includes(seat.ky_hieu_ghe);
                      const pending = pendingCode === seat.ky_hieu_ghe;
                      const tone = seatTone(seat, selected, pending);
                      const disabled =
                        (Boolean(sale.reason) && !selected) ||
                        seat.trang_thai === 'DA_DAT' ||
                        (seat.trang_thai === 'DANG_GIU' && !selected);

                      return (
                        <Pressable
                          key={seat.ma_ghe}
                          accessibilityRole="button"
                          accessibilityLabel={`Ghế ${seat.ky_hieu_ghe}, ${
                            selected
                              ? 'đang chọn'
                              : seat.trang_thai === 'TRONG'
                                ? 'còn trống'
                                : seat.trang_thai === 'DANG_GIU'
                                  ? 'đang được giữ'
                                  : 'đã đặt'
                          }`}
                          accessibilityState={{ disabled: disabled || pending, selected, busy: pending }}
                          accessibilityHint={seatTypeLabel(seat.loai_cho)}
                          disabled={disabled || pending}
                          onPress={() => {
                            void handleSeatPress(seat);
                          }}
                          style={[styles.seat, seatSize, tone.container]}
                        >
                          {pending ? (
                            <ActivityIndicator size="small" color={colors.muted} />
                          ) : (
                            <>
                              <Text style={[styles.seatLabel, tone.label]}>{seat.ky_hieu_ghe}</Text>
                              <Text style={[styles.seatCaption, tone.caption]}>
                                {seatCaption(seat, selected)}
                              </Text>
                            </>
                          )}
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              ))}
            </ScrollView>
          ) : (
            <Text style={styles.noSeats}>Chưa có sơ đồ ghế cho tầng này.</Text>
          )}

          <View style={styles.legend}>
            <View style={styles.legendItem}>
              <View style={[styles.legendBox, styles.seatAvailable]} />
              <Text style={styles.legendText}>Trống</Text>
            </View>
            <View style={styles.legendItem}>
              <View style={[styles.legendBox, styles.seatSelected]} />
              <Text style={styles.legendText}>Đang chọn</Text>
            </View>
            <View style={styles.legendItem}>
              <View style={[styles.legendBox, styles.seatHeld]} />
              <Text style={styles.legendText}>Đang giữ</Text>
            </View>
            <View style={styles.legendItem}>
              <View style={[styles.legendBox, styles.seatBooked]} />
              <Text style={styles.legendText}>Đã đặt</Text>
            </View>
          </View>
        </View>

        {selectedSeats.length > 0 ? (
          <View style={styles.breakdown}>
            {selectedSeats.map((seat) => (
              <View key={seat.ma_ghe} style={styles.summaryRow}>
                <Text style={styles.busInfo}>{seat.ky_hieu_ghe} · {seatTypeLabel(seat.loai_cho)}</Text>
                <Text style={styles.price}>{formatCurrency(priceForSeat(seat))}</Text>
              </View>
            ))}
          </View>
        ) : null}
        <InlineNotice
          tone={sale.reason ? 'warning' : 'info'}
          message={sale.reason ?? `Chọn tối đa ${MAX_SEATS} ghế. Nếu chưa đặt vé, ghế sẽ tự nhả khi hết thời gian giữ.`}
        />
      </ScrollView>

      <ScrollView style={styles.footerScroll} contentContainerStyle={styles.footer}>
        <Text style={styles.footerCount}>
          {selectedCodes.length > 0
            ? `${selectedCodes.length} ghế · ${selectedCodes.join(', ')}`
            : 'Chưa chọn ghế'}
        </Text>
        <View style={styles.summaryRow}>
          {selectedCodes.length > 0 ? (
            <Text style={styles.footerTotal}>{formatCurrency(totalPrice)}</Text>
          ) : (
            <Text style={styles.footerHint}>Chọn ghế trên sơ đồ để giữ chỗ</Text>
          )}
          {holdExpiresAt ? (
            <Text style={styles.countdown}>
              Giữ ghế còn {secondsLeft === null ? '--:--' : formatCountdown(secondsLeft)}
            </Text>
          ) : null}
        </View>

        {selectedCodes.length > 0 ? (
          <View style={styles.footerActions}>
            <Button
              title="Tiếp tục đặt vé"
              style={styles.action}
              disabled={Boolean(sale.reason)}
              onPress={() => {
                if (sale.isClosed()) return;
                navigation.navigate('BookingCheckout', {
                  tripId,
                  seatCodes: selectedCodes,
                  ownerRef: ownerRefRef.current,
                  holdIds: { ...holdIds.current },
                });
              }}
            />
            <Button
              title={canExtend ? 'Gia hạn giữ ghế' : 'Đã dùng lượt gia hạn (1/1)'}
              testID="extend-hold-button"
              variant="secondary"
              loading={extending}
              disabled={!canExtend || Boolean(sale.reason)}
              onPress={() => {
                void handleExtend();
              }}
              style={styles.action}
            />
          </View>
        ) : null}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  screen: {
    backgroundColor: colors.background,
  },
  scroll: {
    flex: 1,
  },
  content: {
    padding: spacing.lg,
    paddingBottom: spacing.xl,
    gap: spacing.md,
  },
  summaryCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  summaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  departure: {
    ...typography.body,
    fontSize: 18,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  availability: {
    ...typography.body,
    fontWeight: '700',
    color: colors.text,
  },
  routeName: typography.title,
  busInfo: typography.caption,
  price: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.brand,
  },
  vipPrice: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.brandDark,
  },
  connectionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  connectionDot: {
    width: 7,
    height: 7,
    borderRadius: radius.pill,
  },
  connected: {
    backgroundColor: colors.success,
  },
  disconnected: {
    backgroundColor: colors.warning,
  },
  connectionText: {
    ...typography.caption,
    flexShrink: 1,
  },
  floorTabs: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  floorTab: {
    flex: 1,
    minHeight: 48,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.sm,
  },
  floorTabActive: {
    backgroundColor: colors.brand,
    borderColor: colors.brand,
  },
  floorTabText: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.muted,
    textAlign: 'center',
  },
  floorTabTextActive: {
    color: colors.white,
  },
  busCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    gap: spacing.md,
  },
  driverArea: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: spacing.xs,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    paddingBottom: spacing.md,
  },
  driverLabel: {
    fontSize: 15,
    color: colors.muted,
  },
  rows: {
    flexDirection: 'column',
    flexGrow: 1,
    alignItems: 'center',
    gap: spacing.sm,
  },
  seatRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  rowNumber: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.muted,
    textAlign: 'center',
  },
  seatRowContent: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: spacing.xs,
  },
  seat: {
    minHeight: 52,
    paddingVertical: spacing.xs,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderBottomWidth: 3,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 1,
  },
  seatAvailable: {
    backgroundColor: colors.successSoft,
    borderColor: colors.success,
  },
  seatSelected: {
    backgroundColor: colors.brand,
    borderColor: colors.brandDark,
  },
  seatHeld: {
    backgroundColor: colors.warningSoft,
    borderColor: colors.warning,
  },
  seatBooked: {
    backgroundColor: colors.surfaceMuted,
    borderColor: colors.border,
  },
  seatPending: {
    backgroundColor: colors.brandSoft,
    borderColor: colors.brand,
  },
  seatLabel: {
    fontSize: 16,
    textAlign: 'center',
    fontWeight: '800',
    color: colors.text,
  },
  seatLabelSelected: {
    color: colors.white,
  },
  seatLabelHeld: {
    color: colors.warning,
  },
  seatLabelMuted: {
    color: colors.muted,
  },
  seatCaption: {
    fontSize: 14,
    fontWeight: '600',
    textAlign: 'center',
    color: colors.muted,
  },
  seatCaptionSelected: {
    color: colors.white,
  },
  seatCaptionHeld: {
    color: colors.warning,
  },
  seatCaptionMuted: {
    color: colors.muted,
  },
  noSeats: {
    textAlign: 'center',
    fontSize: 16,
    color: colors.muted,
    paddingVertical: spacing.lg,
  },
  legend: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.md,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingTop: spacing.md,
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  legendBox: {
    width: 16,
    height: 16,
    borderRadius: 4,
    borderWidth: 1,
  },
  legendText: {
    fontSize: 14,
    color: colors.muted,
  },
  footerScroll: {
    flexGrow: 0,
    maxHeight: '50%',
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  footer: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    gap: spacing.sm,
  },
  footerActions: {
    flexDirection: 'row-reverse',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  footerCount: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.text,
  },
  breakdown: {
    paddingHorizontal: spacing.sm,
    gap: spacing.sm,
  },
  footerTotal: typography.amount,
  footerHint: {
    fontSize: 15,
    color: colors.muted,
  },
  countdown: {
    fontVariant: ['tabular-nums'],
    fontSize: 16,
    color: colors.warning,
    fontWeight: '600',
  },
  action: {
    flexBasis: 140,
    flexGrow: 1,
  },
});

