import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useCallback, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import { driverApi } from '../../api/endpoints/driver';
import { normalizeApiError } from '../../api/errors';
import { AccountQuickActions } from '../../components/AccountQuickActions';
import { BrandMark } from '../../components/BrandMark';
import { InlineNotice } from '../../components/InlineNotice';
import { Screen } from '../../components/Screen';
import { EmptyView, LoadingView } from '../../components/StatusView';
import type { AppStackParamList } from '../../navigation/types';
import { useAppSelector } from '../../store/hooks';
import { selectAuth } from '../../store/authSlice';
import { colors, radius, spacing } from '../../theme/colors';
import type { PublicUser } from '../../types/auth';
import type { Trip, TripStatus } from '../../types/trip';
import { formatDateChip, formatTime } from '../../utils/format';
import { TRIP_STATUS_LABELS } from '../../utils/status';

type Filter = 'ALL' | TripStatus;

const TRIP_REFRESH_MS = 15_000;

const FILTERS: { key: Filter; label: string }[] = [
  { key: 'ALL', label: 'Tất cả' },
  { key: 'DANG_CHAY', label: 'Đang chạy' },
  { key: 'SAP_CHAY', label: 'Sắp chạy' },
  { key: 'HOAN_THANH', label: 'Hoàn thành' },
];

const statusTone: Record<TripStatus, { background: string; foreground: string }> = {
  SAP_CHAY: { background: colors.warningSoft, foreground: colors.warning },
  DANG_CHAY: { background: colors.successSoft, foreground: colors.success },
  HOAN_THANH: { background: colors.surfaceMuted, foreground: colors.muted },
  HUY: { background: colors.dangerSoft, foreground: colors.danger },
};

export function DriverHomeScreen() {
  const { user, status, isLoggingOut } = useAppSelector(selectAuth);
  const request = useRef<Promise<void> | null>(null);
  if (status !== 'authenticated' || isLoggingOut || user?.ten_vai_tro !== 'TAI_XE' ||
      user.trang_thai_tai_khoan !== 'HOAT_DONG') {
    return null;
  }

  return <DriverTripList key={`${user.ma_nguoi_dung}:${user.ma_chi_nhanh}`} user={user} request={request} />;
}

function DriverTripList({
  user,
  request,
}: {
  user: PublicUser;
  request: MutableRefObject<Promise<void> | null>;
}) {
  const navigation = useNavigation<NativeStackNavigationProp<AppStackParamList>>();
  const [trips, setTrips] = useState<Trip[]>([]);
  const [filter, setFilter] = useState<Filter>('ALL');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hasActiveTrip = useRef(false);
  const pullToRefresh = useRef<(() => void) | null>(null);

  useFocusEffect(
    useCallback(() => {
      let focused = true;
      let foreground = (AppState.currentState ?? 'active') === 'active';
      let loadingForFocus = false;
      let timer: ReturnType<typeof setTimeout> | undefined;

      function stopTimer() {
        clearTimeout(timer);
        timer = undefined;
      }

      async function fetchTrips() {
        try {
          const { items } = await driverApi.listTrips({ limit: 100 });
          if (!focused) return;
          hasActiveTrip.current = items.some((trip) =>
            trip.trang_thai === 'SAP_CHAY' || trip.trang_thai === 'DANG_CHAY',
          );
          setTrips(items);
          setError(null);
        } catch (loadError) {
          if (!focused) return;
          const failure = normalizeApiError(loadError);
          if (failure.status === 401 || failure.status === 403) {
            hasActiveTrip.current = false;
            setTrips([]);
          }
          setError(failure.message);
        } finally {
          if (focused) {
            setLoading(false);
            setRefreshing(false);
          }
        }
      }

      async function load(manual = false) {
        if (!focused || !foreground || loadingForFocus) return;
        loadingForFocus = true;
        stopTimer();
        try {
          // Let a request from the previous focus or driver settle before starting another.
          if (request.current) await request.current;
          if (!focused || !foreground) return;
          setRefreshing(manual);
          request.current = fetchTrips().finally(() => { request.current = null; });
          await request.current;
        } finally {
          loadingForFocus = false;
          if (focused && foreground && hasActiveTrip.current) {
            timer = setTimeout(() => void load(), TRIP_REFRESH_MS);
          }
        }
      }

      pullToRefresh.current = () => void load(true);
      const subscription = AppState.addEventListener('change', (state) => {
        const nextForeground = state === 'active';
        if (foreground === nextForeground) return;
        foreground = nextForeground;
        if (foreground) void load();
        else stopTimer();
      });
      void load();

      return () => {
        focused = false;
        pullToRefresh.current = null;
        stopTimer();
        subscription.remove();
      };
    }, [request]),
  );

  const counts = useMemo(
    () => ({
      total: trips.length,
      running: trips.filter((trip) => trip.trang_thai === 'DANG_CHAY').length,
      upcoming: trips.filter((trip) => trip.trang_thai === 'SAP_CHAY').length,
    }),
    [trips],
  );

  const filtered = useMemo(
    () => (filter === 'ALL' ? trips : trips.filter((trip) => trip.trang_thai === filter)),
    [filter, trips],
  );

  if (loading) {
    return <LoadingView message="Đang tải chuyến được phân công..." />;
  }

  return (
    <Screen
      scroll
      testID="driver-trip-list"
      contentContainerStyle={styles.content}
      refreshing={refreshing}
      onRefresh={() => pullToRefresh.current?.()}
    >
      <View style={styles.topBar}>
        <View style={styles.topBarBrand}>
          <BrandMark compact subtitle="Không gian tài xế" />
        </View>
        <AccountQuickActions />
      </View>

      <View style={styles.hero}>
        <View style={styles.heroTop}>
          <View style={styles.heroText}>
            <Text style={styles.greeting}>Xin chào,</Text>
            <Text style={styles.name}>{user?.ho_va_ten ?? 'Tài xế'}</Text>
            <Text style={styles.date}>{formatDateChip(new Date())}</Text>
          </View>
          <View style={styles.heroIcon}>
            <Ionicons name="bus" size={28} color={colors.brandDark} />
          </View>
        </View>

        <View style={styles.stats}>
          <View style={styles.stat}>
            <Text style={styles.statValue}>{counts.total}</Text>
            <Text style={styles.statLabel}>Tổng chuyến</Text>
          </View>
          <View style={styles.statDivider} />
          <View style={styles.stat}>
            <Text style={styles.statValue}>{counts.running}</Text>
            <Text style={styles.statLabel}>Đang chạy</Text>
          </View>
          <View style={styles.statDivider} />
          <View style={styles.stat}>
            <Text style={styles.statValue}>{counts.upcoming}</Text>
            <Text style={styles.statLabel}>Sắp chạy</Text>
          </View>
        </View>

        <Pressable
          accessibilityRole="button"
          onPress={() => navigation.navigate('DriverScan', { mode: 'all' })}
          style={({ pressed }) => [styles.scanButton, pressed ? styles.pressed : null]}
        >
          <Ionicons name="qr-code-outline" size={22} color={colors.white} />
          <Text style={styles.scanText}>Quét mã vé lên xe</Text>
          <Ionicons name="chevron-forward" size={18} color={colors.white} />
        </Pressable>
      </View>

      {error ? <InlineNotice tone="error" message={error} /> : null}

      <View style={styles.filters}>
        {FILTERS.map((item) => {
          const active = filter === item.key;
          return (
            <Pressable
              key={item.key}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              onPress={() => setFilter(item.key)}
              style={[styles.filterChip, active ? styles.filterChipActive : null]}
            >
              <Text style={[styles.filterText, active ? styles.filterTextActive : null]}>
                {item.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {filtered.length > 0 && (
        <Text style={styles.metaText}>Ghế đã đặt gồm cả vé đang chờ thanh toán.</Text>
      )}

      {filtered.length === 0 ? (
        <EmptyView
          title="Chưa có chuyến"
          message="Bạn chưa được phân công chuyến nào phù hợp với bộ lọc hiện tại."
        />
      ) : null}

      {filtered.map((trip) => {
        const tone = statusTone[trip.trang_thai];
        return (
          <Pressable
            key={trip.ma_chuyen}
            accessibilityRole="button"
            onPress={() => navigation.navigate('DriverTripDetail', { tripId: trip.ma_chuyen })}
            style={({ pressed }) => [styles.tripCard, pressed ? styles.pressed : null]}
          >
            <View style={styles.tripTop}>
              <View style={styles.timeBox}>
                <Text style={styles.time}>{formatTime(trip.thoi_gian_xuat_ben)}</Text>
                <Text style={styles.dateText}>{formatDateChip(trip.thoi_gian_xuat_ben)}</Text>
              </View>
              <View style={styles.tripMain}>
                <Text style={styles.route}>
                  {trip.ten_tuyen}
                </Text>
                <Text style={styles.plate}>{trip.bien_so_xe}</Text>
              </View>
              <View style={[styles.statusPill, { backgroundColor: tone.background }]}>
                <Text style={[styles.statusText, { color: tone.foreground }]}>
                  {TRIP_STATUS_LABELS[trip.trang_thai]}
                </Text>
              </View>
            </View>

            <View style={styles.tripBottom}>
              <View style={styles.metaItem}>
                <Ionicons name="people-outline" size={16} color={colors.muted} />
                <Text style={styles.metaText}>
                  {trip.so_ghe_da_dat}/{trip.tong_so_ghe} ghế đã đặt
                </Text>
              </View>
              <View style={styles.metaItem}>
                <Ionicons name="time-outline" size={16} color={colors.muted} />
                <Text style={styles.metaText}>{formatTime(trip.thoi_gian_den_du_kien)} đến</Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={colors.muted} />
            </View>
          </Pressable>
        );
      })}
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingBottom: spacing.xxl,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  topBarBrand: {
    flex: 1,
    minWidth: 0,
  },
  hero: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: spacing.lg,
  },
  heroTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  heroText: {
    flex: 1,
    gap: 2,
  },
  greeting: {
    color: colors.muted,
    fontSize: 16,
  },
  name: {
    color: colors.text,
    fontSize: 23,
    fontWeight: '800',
  },
  date: {
    color: colors.muted,
    fontSize: 15,
    marginTop: spacing.xs,
  },
  heroIcon: {
    width: 54,
    height: 54,
    borderRadius: 18,
    backgroundColor: colors.brandSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stats: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surfaceMuted,
    borderRadius: radius.md,
    paddingVertical: spacing.md,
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
    height: 28,
    backgroundColor: colors.border,
  },
  scanButton: {
    flexDirection: 'row',
    minHeight: 52,
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.brand,
    borderRadius: radius.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  scanText: {
    flex: 1,
    fontSize: 16,
    fontWeight: '800',
    color: colors.white,
  },
  filters: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  filterChip: {
    minHeight: 48,
    justifyContent: 'center',
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    paddingHorizontal: spacing.md,
    paddingVertical: 7,
  },
  filterChipActive: {
    backgroundColor: colors.brand,
    borderColor: colors.brand,
  },
  filterText: {
    fontSize: 16,
    fontWeight: '600',
    color: colors.muted,
  },
  filterTextActive: {
    color: colors.white,
  },
  tripCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.md,
  },
  tripTop: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'flex-start',
    gap: spacing.md,
  },
  timeBox: {
    minWidth: 64,
    gap: 1,
  },
  time: {
    fontSize: 22,
    fontWeight: '800',
    color: colors.text,
  },
  dateText: {
    fontSize: 14,
    color: colors.muted,
  },
  tripMain: {
    flexGrow: 1,
    flexBasis: 125,
    gap: 3,
  },
  route: {
    fontSize: 18,
    fontWeight: '800',
    color: colors.text,
    lineHeight: 25,
  },
  plate: {
    fontSize: 16,
    color: colors.muted,
  },
  statusPill: {
    borderRadius: radius.pill,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
  },
  statusText: {
    fontSize: 14,
    fontWeight: '800',
  },
  tripBottom: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.md,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingTop: spacing.md,
  },
  metaItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  metaText: {
    flexShrink: 1,
    fontSize: 15,
    color: colors.muted,
  },
  pressed: {
    opacity: 0.8,
  },
});

