import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { ticketsApi } from '../../api/endpoints/tickets';
import { tripsApi } from '../../api/endpoints/trips';
import { getErrorMessage } from '../../api/errors';
import { AccountQuickActions } from '../../components/AccountQuickActions';
import { Button } from '../../components/Button';
import { InlineNotice } from '../../components/InlineNotice';
import { Screen } from '../../components/Screen';
import { ErrorView, LoadingView } from '../../components/StatusView';
import { useAppResume } from '../../hooks/useAppResume';
import type { AppStackParamList } from '../../navigation/types';
import { subscribeTicketCheckedIn } from '../../services/ticket-events';
import { colors, radius, spacing } from '../../theme/colors';
import type { Passenger, TripPassengers } from '../../types/ticket';
import type { TripDetail } from '../../types/trip';
import { formatDate, formatDateTime, formatTime } from '../../utils/format';
import { TRIP_STATUS_LABELS } from '../../utils/status';
import { selectTripAgain, useCheckinScope, useScreenRequest, validTripId } from './useCheckinScope';

type Props = NativeStackScreenProps<AppStackParamList, 'DriverTripDetail'>;

const CHECKIN_OPEN_MINUTES = 120;
const CHECKIN_OPEN_WINDOW_MS = CHECKIN_OPEN_MINUTES * 60_000;

const statusTone = {
  SAP_CHAY: { background: colors.warningSoft, foreground: colors.warning },
  DANG_CHAY: { background: colors.successSoft, foreground: colors.success },
  HOAN_THANH: { background: colors.surfaceMuted, foreground: colors.muted },
  HUY: { background: colors.dangerSoft, foreground: colors.danger },
} as const;

function getCheckinOpenAt(departure: string): Date {
  return new Date(new Date(departure).getTime() - CHECKIN_OPEN_WINDOW_MS);
}

function isCheckinAvailable(trip: TripDetail, nowMs: number): boolean {
  if (trip.trang_thai !== 'SAP_CHAY' && trip.trang_thai !== 'DANG_CHAY') {
    return false;
  }

  return nowMs >= getCheckinOpenAt(trip.thoi_gian_xuat_ben).getTime();
}

function getCheckinNotice(trip: TripDetail, nowMs: number): string | null {
  if (trip.trang_thai === 'HOAN_THANH') {
    return 'Chuyến đã hoàn thành, không thể soát vé.';
  }

  if (trip.trang_thai === 'HUY') {
    return 'Chuyến đã hủy, không thể soát vé.';
  }

  const openAt = getCheckinOpenAt(trip.thoi_gian_xuat_ben);
  if (nowMs < openAt.getTime()) {
    return `Mở soát vé từ ${formatTime(openAt)} ${formatDate(openAt)} (trước giờ chạy 2 tiếng)`;
  }

  return null;
}

function PassengerRow({
  passenger,
  checkingIn,
  checkinAvailable,
  onCheckIn,
}: {
  passenger: Passenger;
  checkingIn: boolean;
  checkinAvailable: boolean;
  onCheckIn: (passenger: Passenger) => void;
}) {
  const checkedIn = passenger.trang_thai_soat_ve === 'DA_LEN_XE';

  return (
    <View style={styles.passengerRow}>
      <View style={styles.passengerMain}>
        <View style={[styles.passengerIcon, checkedIn ? styles.passengerIconChecked : null]}>
          <Ionicons
            name={checkedIn ? 'checkmark' : 'person-outline'}
            size={18}
            color={checkedIn ? colors.success : colors.muted}
          />
        </View>
        <View style={styles.passengerInfo}>
          <Text style={styles.passengerName}>{passenger.ho_ten_khach}</Text>
          <Text style={styles.passengerMeta}>
            {passenger.so_dien_thoai_khach} · {passenger.ma_dinh_danh_don}
          </Text>
          <Text style={[styles.passengerStatus, checkedIn ? styles.passengerStatusChecked : null]}>
            {checkedIn ? 'Đã lên xe' : 'Chưa lên xe'}
          </Text>
          {checkedIn && passenger.thoi_gian_soat_ve ? (
            <Text style={styles.checkedTime}>
              Đã lên xe lúc {formatDateTime(passenger.thoi_gian_soat_ve)}
            </Text>
          ) : null}
        </View>
        <View style={styles.seatBadge}>
          <Text style={styles.seatText}>{passenger.ky_hieu_ghe}</Text>
        </View>
      </View>

      {!checkedIn ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Xác nhận ${passenger.ho_ten_khach} lên xe`}
          accessibilityState={{ disabled: checkingIn || !checkinAvailable }}
          disabled={checkingIn || !checkinAvailable}
          onPress={() => onCheckIn(passenger)}
          style={({ pressed }) => [
            styles.checkInButton,
            pressed && !checkingIn && checkinAvailable ? styles.checkInButtonPressed : null,
            checkingIn || !checkinAvailable ? styles.checkInButtonDisabled : null,
          ]}
        >
          {checkingIn ? (
            <ActivityIndicator size="small" color={colors.brand} />
          ) : (
            <Ionicons name="checkmark-circle-outline" size={18} color={colors.brand} />
          )}
          <Text style={styles.checkInText}>
            {checkingIn ? 'Đang xác nhận...' : 'Xác nhận lên xe'}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

export function DriverTripDetailScreen({ route, navigation }: Props) {
  const driver = useCheckinScope();
  const tripId = route.params?.tripId;
  if (!driver) return null;
  if (!validTripId(tripId)) return <ErrorView message={selectTripAgain} />;

  return <TripView key={driver + ':' + tripId} tripId={tripId} navigation={navigation} />;
}

function TripView({ tripId, navigation }: { tripId: number; navigation: Props['navigation'] }) {
  const getSignal = useScreenRequest();
  const checking = useRef(false);
  const loadVersion = useRef(0);
  const [trip, setTrip] = useState<TripDetail | null>(null);
  const [passengers, setPassengers] = useState<TripPassengers | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [checkingInId, setCheckingInId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  useLayoutEffect(() => {
    navigation.setOptions({
      headerRight: () => <AccountQuickActions />,
    });
  }, [navigation]);

  const load = useCallback(
    async (refresh = false, silent = false) => {
      const signal = getSignal();
      if (!signal || signal.aborted) return;
      const version = ++loadVersion.current;
      if (!silent) {
        if (refresh) {
          setRefreshing(true);
        } else {
          setLoading(true);
        }
      }

      setError(null);

      try {
        const [detail, passengerList] = await Promise.all([
          tripsApi.getDetail(tripId),
          ticketsApi.listPassengers(tripId),
        ]);
        if (signal.aborted || version !== loadVersion.current) return;
        if (detail.ma_chuyen !== tripId || passengerList.ma_chuyen !== tripId) {
          throw new Error(selectTripAgain);
        }
        setTrip(detail);
        setPassengers(passengerList);
        setNowMs(Date.now());
      } catch (loadError) {
        if (!signal.aborted && version === loadVersion.current) setError(getErrorMessage(loadError));
      } finally {
        if (!signal.aborted && version === loadVersion.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [getSignal, tripId],
  );

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  useAppResume(() => {
    void load(true);
  });

  useEffect(
    () =>
      subscribeTicketCheckedIn((event) => {
        if (event.ma_chuyen === tripId) {
          void load(false, true);
        }
      }),
    [load, tripId],
  );

  const checkinAvailable = trip ? isCheckinAvailable(trip, nowMs) : false;
  const checkinNotice = trip ? getCheckinNotice(trip, nowMs) : null;

  const handleCheckIn = async (passenger: Passenger): Promise<void> => {
    const signal = getSignal();
    if (!signal || signal.aborted || checking.current || passengers?.ma_chuyen !== tripId) return;
    checking.current = true;
    setCheckingInId(passenger.ma_ve);

    try {
      const result = await ticketsApi.checkIn({ ma_ve: passenger.ma_ve, ma_chuyen: tripId }, signal);
      if (signal.aborted) return;
      if (result.ve.ma_chuyen !== tripId || result.ve.ma_ve !== passenger.ma_ve) {
        throw new Error('Vé không khớp danh sách đang mở. Vui lòng tải lại chuyến.');
      }
      const checkedAt = result.ve.thoi_gian_soat_ve ?? new Date().toISOString();

      setPassengers((current) => {
        if (!current) {
          return current;
        }

        const danhSach = current.danh_sach.map((item) =>
          item.ma_ve === passenger.ma_ve
            ? {
                ...item,
                trang_thai_soat_ve: 'DA_LEN_XE' as const,
                thoi_gian_soat_ve: checkedAt,
              }
            : item,
        );
        const daLenXe = danhSach.filter((item) => item.trang_thai_soat_ve === 'DA_LEN_XE').length;

        return {
          ...current,
          danh_sach: danhSach,
          da_len_xe: daLenXe,
          chua_len_xe: danhSach.length - daLenXe,
        };
      });

      Alert.alert(
        result.already_checked_in ? 'Đã soát vé trước đó' : 'Xác nhận lên xe thành công',
        result.already_checked_in
          ? `Khách ${passenger.ho_ten_khach} đã được xác nhận lên xe.`
          : `Đã xác nhận ${passenger.ho_ten_khach} lên xe.`,
      );
    } catch (checkInError) {
      if (!signal.aborted) Alert.alert('Không thể soát vé', getErrorMessage(checkInError));
    } finally {
      checking.current = false;
      if (!signal.aborted) setCheckingInId(null);
    }
  };

  const confirmCheckIn = (passenger: Passenger): void => {
    const signal = getSignal();
    if (!signal || signal.aborted || !checkinAvailable || checkingInId) {
      return;
    }

    Alert.alert(
      'Xác nhận lên xe',
      `Xác nhận khách ${passenger.ho_ten_khach} (Ghế ${passenger.ky_hieu_ghe}) đã lên xe?`,
      [
        { text: 'Hủy', style: 'cancel' },
        {
          text: 'Xác nhận',
          onPress: () => {
            void handleCheckIn(passenger);
          },
        },
      ],
    );
  };

  if (loading && !trip) {
    return <LoadingView message="Đang tải chi tiết chuyến..." />;
  }

  if (error && !trip) {
    return <ErrorView message={error} onRetry={() => void load()} />;
  }

  if (!trip) {
    return <ErrorView message="Không tìm thấy chuyến xe." />;
  }

  const tone = statusTone[trip.trang_thai];
  const list = passengers?.danh_sach ?? [];

  return (
    <Screen
      scroll
      edges={['left', 'right', 'bottom']}
      contentContainerStyle={styles.content}
      refreshing={refreshing}
      onRefresh={() => void load(true)}
    >
      <View style={styles.hero}>
        <View style={styles.heroTop}>
          <View style={[styles.statusPill, { backgroundColor: tone.background }]}>
            <Text style={[styles.statusText, { color: tone.foreground }]}>
              {TRIP_STATUS_LABELS[trip.trang_thai]}
            </Text>
          </View>
          <Text style={styles.plate}>{trip.bien_so_xe}</Text>
        </View>

        <Text style={styles.route}>{trip.ten_tuyen}</Text>
        <View style={styles.timeRow}>
          <Ionicons name="time-outline" size={18} color={colors.brand} />
          <Text style={styles.timeText}>
            {formatTime(trip.thoi_gian_xuat_ben)} · {formatDate(trip.thoi_gian_xuat_ben)}
          </Text>
        </View>
        <Text style={styles.driver}>
          {trip.ten_tai_xe} · {trip.ten_loai_xe}
        </Text>

        <View style={styles.stats}>
          <View style={styles.stat}>
            <Text style={styles.statValue}>{passengers?.tong_so_hanh_khach ?? 0}</Text>
            <Text style={styles.statLabel}>Tổng khách</Text>
          </View>
          <View style={styles.statDivider} />
          <View style={styles.stat}>
            <Text style={styles.statValue}>{passengers?.da_len_xe ?? 0}</Text>
            <Text style={styles.statLabel}>Đã lên</Text>
          </View>
          <View style={styles.statDivider} />
          <View style={styles.stat}>
            <Text style={styles.statValue}>{passengers?.chua_len_xe ?? 0}</Text>
            <Text style={styles.statLabel}>Chưa lên</Text>
          </View>
        </View>
      </View>

      {error ? <InlineNotice tone="error" message={error} /> : null}

      <Button
        title="Quét mã vé"
        testID="driver-scan-button"
        disabled={!checkinAvailable}
        onPress={() => navigation.navigate('DriverScan', {
          tripId,
          summary: {
            ma_chuyen: trip.ma_chuyen,
            ten_tuyen: trip.ten_tuyen,
            thoi_gian_xuat_ben: trip.thoi_gian_xuat_ben,
            bien_so_xe: trip.bien_so_xe,
          },
        })}
        left={<Ionicons name="qr-code-outline" size={20} color={colors.white} />}
      />
      {checkinNotice ? <Text style={styles.checkinNotice}>{checkinNotice}</Text> : null}

      <View style={styles.section}>
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>Danh sách hành khách</Text>
          <Text style={styles.sectionCount}>{list.length}</Text>
        </View>

        {list.length === 0 ? (
          <View style={styles.emptyState}>
            <Ionicons name="people-outline" size={34} color={colors.muted} />
            <Text style={styles.emptyTitle}>Chưa có hành khách</Text>
            <Text style={styles.emptyText}>
              Danh sách sẽ cập nhật khi khách thanh toán vé thành công.
            </Text>
          </View>
        ) : (
          <View style={styles.passengerList}>
            {list.map((passenger) => (
              <PassengerRow
                key={passenger.ma_ve}
                passenger={passenger}
                checkingIn={checkingInId === passenger.ma_ve}
                checkinAvailable={checkinAvailable}
                onCheckIn={confirmCheckIn}
              />
            ))}
          </View>
        )}
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Lịch trình</Text>
        {trip.diem_dung.map((stop) => (
          <View key={stop.ma_diem_dung} style={styles.stopRow}>
            <View style={styles.stopTimeline}>
              <View style={styles.stopDot} />
              <View style={styles.stopLine} />
            </View>
            <View style={styles.stopInfo}>
              <Text style={styles.stopName}>{stop.ten_diem_dung}</Text>
              {stop.dia_chi ? <Text style={styles.stopAddress}>{stop.dia_chi}</Text> : null}
            </View>
            <Text style={styles.stopType}>{stop.loai_diem}</Text>
          </View>
        ))}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingBottom: spacing.xxl,
  },
  hero: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  heroTop: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  statusPill: {
    borderRadius: radius.pill,
    paddingHorizontal: spacing.md,
    paddingVertical: 4,
  },
  statusText: {
    fontSize: 14,
    fontWeight: '800',
  },
  plate: {
    color: colors.text,
    fontSize: 17,
    fontWeight: '700',
  },
  route: {
    color: colors.text,
    fontSize: 22,
    fontWeight: '800',
    marginTop: spacing.xs,
  },
  timeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  timeText: {
    color: colors.brand,
    flexShrink: 1,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
    fontSize: 20,
  },
  driver: {
    color: colors.muted,
    fontSize: 15,
  },
  stats: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surfaceMuted,
    borderRadius: radius.md,
    paddingVertical: spacing.md,
    marginTop: spacing.sm,
  },
  stat: {
    flex: 1,
    alignItems: 'center',
    gap: 2,
  },
  statValue: {
    color: colors.text,
    fontSize: 22,
    fontWeight: '800',
  },
  statLabel: {
    color: colors.muted,
    fontSize: 14,
    textAlign: 'center',
  },
  statDivider: {
    width: 1,
    height: 26,
    backgroundColor: colors.border,
  },
  section: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.md,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sectionTitle: {
    flexShrink: 1,
    fontSize: 18,
    fontWeight: '800',
    color: colors.text,
  },
  sectionCount: {
    fontSize: 15,
    fontWeight: '800',
    color: colors.brand,
    backgroundColor: colors.brandSoft,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
  },
  passengerList: {
    gap: spacing.sm,
  },
  passengerRow: {
    gap: spacing.sm,
    backgroundColor: colors.surfaceMuted,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  passengerMain: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  passengerIcon: {
    width: 36,
    height: 36,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  passengerIconChecked: {
    backgroundColor: colors.successSoft,
  },
  passengerInfo: {
    flex: 1,
    gap: 1,
  },
  passengerName: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.text,
  },
  passengerMeta: {
    fontSize: 16,
    color: colors.muted,
  },
  passengerStatus: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.warning,
  },
  passengerStatusChecked: {
    color: colors.success,
  },
  checkedTime: {
    fontSize: 14,
    color: colors.success,
    fontWeight: '600',
  },
  seatBadge: {
    minWidth: 44,
    paddingHorizontal: spacing.xs,
    paddingVertical: spacing.xs,
    borderRadius: radius.sm,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
  },
  seatText: {
    fontSize: 18,
    fontWeight: '800',
    color: colors.text,
  },
  checkInButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    minHeight: 48,
    borderRadius: radius.sm,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.brand,
    paddingHorizontal: spacing.md,
  },
  checkInButtonPressed: {
    opacity: 0.82,
  },
  checkInButtonDisabled: {
    opacity: 0.5,
  },
  checkInText: {
    flexShrink: 1,
    textAlign: 'center',
    color: colors.brand,
    fontSize: 16,
    fontWeight: '800',
  },
  checkinNotice: {
    fontSize: 16,
    lineHeight: 22,
    color: colors.muted,
    textAlign: 'center',
    marginTop: -spacing.xs,
  },
  emptyState: {
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.lg,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.text,
  },
  emptyText: {
    fontSize: 15,
    lineHeight: 21,
    color: colors.muted,
    textAlign: 'center',
  },
  stopRow: {
    flexDirection: 'row',
    gap: spacing.md,
  },
  stopTimeline: {
    width: 14,
    alignItems: 'center',
  },
  stopDot: {
    width: 10,
    height: 10,
    borderRadius: radius.pill,
    backgroundColor: colors.brand,
    marginTop: 4,
  },
  stopLine: {
    flex: 1,
    width: 2,
    backgroundColor: colors.border,
    marginTop: 2,
  },
  stopInfo: {
    flex: 1,
    paddingBottom: spacing.md,
    gap: 1,
  },
  stopName: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.text,
  },
  stopAddress: {
    fontSize: 14,
    color: colors.muted,
  },
  stopType: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.muted,
  },
});

