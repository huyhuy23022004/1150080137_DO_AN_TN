import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type ScrollViewInstance,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { getErrorMessage } from '../../api/errors';
import { routesApi } from '../../api/endpoints/routes';
import { AccountQuickActions } from '../../components/AccountQuickActions';
import { BrandMark } from '../../components/BrandMark';
import { Button } from '../../components/Button';
import { InlineNotice } from '../../components/InlineNotice';
import { ProvincePicker } from '../../components/ProvincePicker';
import { Screen } from '../../components/Screen';
import { EmptyView, ErrorView, LoadingView } from '../../components/StatusView';
import { useAppResume } from '../../hooks/useAppResume';
import type { AppStackParamList } from '../../navigation/types';
import { useAppDispatch, useAppSelector } from '../../store/hooks';
import { selectCurrentUser } from '../../store/authSlice';
import { loadMoreTrips, searchTrips, selectTrips } from '../../store/tripsSlice';
import { colors, radius, spacing, typography } from '../../theme/colors';
import type { RouteSummary } from '../../types/route';
import type { Trip } from '../../types/trip';
import { nextDays, toVietnamDateString } from '../../utils/datetime';
import {
  formatCurrency,
  formatDateChip,
  formatDuration,
  formatDurationBetween,
  formatTime,
} from '../../utils/format';

type IconName = keyof typeof Ionicons.glyphMap;

const SERVICE_COMMITMENTS: readonly {
  icon: IconName;
  title: string;
  description: string;
}[] = [
  {
    icon: 'shield-checkmark-outline',
    title: 'Thanh toán VNPAY an toàn',
    description: 'Xác thực giao dịch qua cổng VNPAY.',
  },
  {
    icon: 'qr-code-outline',
    title: 'Vé điện tử QR soát nhanh',
    description: 'Xuất trình mã QR khi lên xe.',
  },
  {
    icon: 'refresh-circle-outline',
    title: 'Hủy & hoàn vé trước giờ chạy',
    description: 'Chủ động thay đổi kế hoạch.',
  },
  {
    icon: 'bus-outline',
    title: 'Đội xe chất lượng cao',
    description: 'Xe limousine tiện nghi, sạch sẽ.',
  },
];

const TICKET_OFFICES: readonly {
  name: string;
  area: string;
  address: string;
  phone: string;
}[] = [
  {
    name: 'Phòng vé Bến xe Miền Tây',
    area: 'TP. Hồ Chí Minh',
    address: '395 Kinh Dương Vương, An Lạc, Bình Tân',
    phone: '028 3875 2875',
  },
  {
    name: 'Phòng vé Lê Hồng Phong',
    area: 'TP. Hồ Chí Minh',
    address: '272 Đề Thám, Quận 1',
    phone: '028 3832 3456',
  },
  {
    name: 'Chi nhánh Bến xe Liên tỉnh Đà Lạt',
    area: 'Lâm Đồng',
    address: '01 Tô Hiến Thành, Phường 3',
    phone: '0263 358 5858',
  },
];

function formatDistance(value: string): string {
  const distance = Number(value);
  return Number.isFinite(distance) ? `${distance.toLocaleString('vi-VN')} km` : '--';
}

function TripCard({ trip, onPress }: { trip: Trip; onPress: () => void }) {
  const soldOut = trip.so_ghe_trong <= 0;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Chuyến ${trip.ten_tuyen} lúc ${formatTime(trip.thoi_gian_xuat_ben)}`}
      onPress={onPress}
      style={({ pressed }) => [styles.tripCard, pressed ? styles.cardPressed : null]}
    >
      <View style={styles.tripTop}>
        <View style={styles.timeColumn}>
          <Text style={styles.timeText}>{formatTime(trip.thoi_gian_xuat_ben)}</Text>
          <Text style={styles.timeSub}>{formatTime(trip.thoi_gian_den_du_kien)}</Text>
        </View>

        <View style={styles.routeColumn}>
          <Text style={styles.routeText}>
            {trip.tinh_di}
          </Text>
          <View style={styles.routeLine}>
            <View style={styles.routeDot} />
            <View style={styles.routeDash} />
            <Ionicons name="arrow-forward" size={13} color={colors.brand} />
          </View>
          <Text style={styles.routeText}>
            {trip.tinh_den}
          </Text>
          <Text style={styles.duration}>
            {formatDurationBetween(trip.thoi_gian_xuat_ben, trip.thoi_gian_den_du_kien)}
          </Text>
        </View>

      </View>

      <View style={styles.tripFooter}>
        <View style={styles.metaChip}>
          <Ionicons name="bus-outline" size={14} color={colors.muted} />
          <Text style={styles.metaText}>{trip.ten_loai_xe}</Text>
        </View>
        <View style={styles.metaChip}>
          <Ionicons name="card-outline" size={14} color={colors.muted} />
          <Text style={styles.metaText}>{trip.bien_so_xe}</Text>
        </View>
      </View>

      <View style={styles.priceRow}>
        <View style={[styles.seatChip, soldOut ? styles.seatChipSoldOut : null]}>
          <Text style={[styles.seatText, soldOut ? styles.seatTextSoldOut : null]}>
            {soldOut ? 'Hết ghế' : `${trip.so_ghe_trong} ghế trống`}
          </Text>
        </View>
        <View style={styles.priceColumn}>
          <Text style={styles.priceLabel}>Giá từ</Text>
          <Text style={styles.price}>{formatCurrency(trip.gia_ve_co_ban)}</Text>
        </View>
      </View>
    </Pressable>
  );
}

function PopularRouteCard({
  route,
  selected,
  onPress,
}: {
  route: RouteSummary;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Chọn tuyến ${route.tinh_di} đến ${route.tinh_den}`}
      accessibilityState={{ selected }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.routeCard,
        selected ? styles.routeCardSelected : null,
        pressed ? styles.cardPressed : null,
      ]}
    >
      <View style={styles.routeCardTop}>
        <View style={styles.routeCardIcon}>
          <Ionicons name="navigate-outline" size={18} color={colors.brand} />
        </View>
        <View style={[styles.routeTag, selected ? styles.routeTagSelected : null]}>
          <Text style={[styles.routeTagText, selected ? styles.routeTagTextSelected : null]}>
            {selected ? 'Đang chọn' : 'Tuyến cố định'}
          </Text>
        </View>
      </View>

      <Text style={styles.routeCardTitle}>
        {route.tinh_di} → {route.tinh_den}
      </Text>

      <View style={styles.routeMetaRow}>
        <View style={styles.routeMeta}>
          <Ionicons name="map-outline" size={14} color={colors.muted} />
          <Text style={styles.routeMetaText}>{formatDistance(route.khoang_cach_km)}</Text>
        </View>
        <View style={styles.routeMeta}>
          <Ionicons name="time-outline" size={14} color={colors.muted} />
          <Text style={styles.routeMetaText}>{formatDuration(route.thoi_gian_chay_du_kien)}</Text>
        </View>
      </View>

      <View style={styles.routeCardFooter}>
        <Text style={[styles.routeAction, selected ? styles.routeActionSelected : null]}>
          {selected ? 'Đã chọn tuyến' : 'Chọn tuyến'}
        </Text>
        <Ionicons
          name={selected ? 'checkmark-circle' : 'arrow-forward-circle-outline'}
          size={20}
          color={selected ? colors.brand : colors.muted}
        />
      </View>
    </Pressable>
  );
}

function SectionHeading({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <View style={styles.sectionHeading}>
      <Text style={styles.sectionTitle}>{title}</Text>
      <Text style={styles.sectionSubtitle}>{subtitle}</Text>
    </View>
  );
}

export function SearchScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<AppStackParamList>>();
  const dispatch = useAppDispatch();
  const trips = useAppSelector(selectTrips);
  const user = useAppSelector(selectCurrentUser);
  const insets = useSafeAreaInsets();
  const dates = nextDays(7);
  const [from, setFrom] = useState(trips.lastQuery.tinh_di);
  const [to, setTo] = useState(trips.lastQuery.tinh_den);
  const [provinces, setProvinces] = useState<string[]>([]);
  const [provincesLoading, setProvincesLoading] = useState(true);
  const [departureDate, setDepartureDate] = useState(trips.lastQuery.ngay || toVietnamDateString());
  const [routes, setRoutes] = useState<RouteSummary[]>([]);
  const [routesLoading, setRoutesLoading] = useState(true);
  const [routesError, setRoutesError] = useState<string | null>(null);
  const didAutoSearch = useRef(false);
  const scrollRef = useRef<ScrollViewInstance>(null);
  const resultsOffset = useRef(0);
  const displayName = user?.ho_va_ten?.trim() || 'hành khách';

  useEffect(() => {
    let active = true;

    void routesApi
      .getProvinces()
      .then((data) => {
        if (!active) {
          return;
        }

        setProvinces(data.provinces);
        setFrom((current) => current || data.hub);
      })
      .catch(() => {
        if (active) {
          setProvinces([]);
        }
      })
      .finally(() => {
        if (active) {
          setProvincesLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;

    void routesApi
      .list()
      .then((data) => {
        if (active) {
          setRoutes(data);
        }
      })
      .catch((error: unknown) => {
        if (active) {
          setRoutesError(getErrorMessage(error));
        }
      })
      .finally(() => {
        if (active) {
          setRoutesLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, []);

  const scrollToResults = () => {
    requestAnimationFrame(() => {
      scrollRef.current?.scrollTo({
        y: Math.max(0, resultsOffset.current - spacing.md),
        animated: true,
      });
    });
  };

  const executeSearch = (
    params: { tinh_di?: string; tinh_den?: string; ngay?: string },
    shouldScrollToResults = false,
  ) => {
    Keyboard.dismiss();
    void dispatch(searchTrips(params));

    if (shouldScrollToResults) {
      scrollToResults();
    }
  };

  const runSearch = (date = departureDate, shouldScrollToResults = false) => {
    executeSearch(
      {
        tinh_di: from.trim() || undefined,
        tinh_den: to.trim() || undefined,
        ngay: date,
      },
      shouldScrollToResults,
    );
  };

  const chooseRoute = (route: RouteSummary) => {
    setFrom(route.tinh_di);
    setTo(route.tinh_den);
    executeSearch(
      {
        tinh_di: route.tinh_di,
        tinh_den: route.tinh_den,
        ngay: departureDate,
      },
      true,
    );
  };

  useAppResume(() => {
    void dispatch(searchTrips(trips.lastQuery));
  });

  useEffect(() => {
    if (didAutoSearch.current) {
      return;
    }

    didAutoSearch.current = true;

    if (trips.status === 'idle') {
      void dispatch(searchTrips({ ngay: departureDate }));
    }
  }, [departureDate, dispatch, trips.status]);

  const swapLocations = () => {
    setFrom(to);
    setTo(from);
  };

  const showEmpty =
    trips.status !== 'loading' && trips.status !== 'failed' && trips.items.length === 0;

  return (
    <Screen
      scroll
      padded={false}
      edges={['left', 'right']}
      scrollViewRef={scrollRef}
      contentContainerStyle={styles.screenContent}
      refreshing={trips.status === 'loading' && trips.items.length > 0}
      onRefresh={() => runSearch()}
    >
      <StatusBar style="dark" />

      <View style={styles.heroBand}>
        <View style={[styles.hero, { paddingTop: insets.top + spacing.md }]}>
          <View style={styles.heroTop}>
            <View style={styles.heroBrand}>
              <BrandMark compact subtitle="Xe khách liên tỉnh" />
            </View>
            <AccountQuickActions />
          </View>

          <View style={styles.heroCopy}>
            <Text style={styles.heroGreeting}>
              Xin chào, {displayName}
            </Text>
            <Text style={styles.heroTitle}>Đi đâu hôm nay?</Text>
          </View>
        </View>

        <View style={styles.searchCard}>
          <View style={styles.locationRow}>
            <View style={styles.locationFields}>
              <ProvincePicker
                label="Điểm đi"
                placeholder="Chọn tỉnh/thành phố đi"
                value={from}
                provinces={provinces}
                loading={provincesLoading}
                onChange={setFrom}
                testID="search-from"
              />
              <ProvincePicker
                label="Điểm đến"
                placeholder="Chọn tỉnh/thành phố đến"
                value={to}
                provinces={provinces}
                loading={provincesLoading}
                onChange={setTo}
                testID="search-to"
              />
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Đổi điểm đi và điểm đến"
              onPress={swapLocations}
              style={({ pressed }) => [styles.swapButton, pressed ? styles.cardPressed : null]}
            >
              <Ionicons name="swap-vertical" size={20} color={colors.brand} />
            </Pressable>
          </View>

          <View style={styles.dateSection}>
            <Text style={styles.fieldLabel}>Ngày khởi hành</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.dateList}
            >
              {dates.map((date) => {
                const selected = date === departureDate;
                return (
                  <Pressable
                    key={date}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    onPress={() => {
                      setDepartureDate(date);
                      runSearch(date);
                    }}
                    style={[styles.dateChip, selected ? styles.dateChipSelected : null]}
                  >
                    <Text style={[styles.dateText, selected ? styles.dateTextSelected : null]}>
                      {formatDateChip(date)}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>

          <Button
            title="Tìm chuyến xe"
            left={<Ionicons name="search" size={18} color={colors.white} />}
            onPress={() => runSearch(departureDate, true)}
            loading={trips.status === 'loading'}
            testID="search-submit"
          />
        </View>
      </View>

      <View style={styles.section}>
        <SectionHeading
          title="Tuyến đường phổ biến"
          subtitle="Chạm vào một tuyến để chọn nhanh và xem chuyến."
        />

        {routesLoading ? (
          <View style={styles.routesState}>
            <ActivityIndicator size="small" color={colors.brand} />
            <Text style={styles.routesStateText}>Đang tải tuyến đường...</Text>
          </View>
        ) : null}

        {!routesLoading && routesError ? (
          <View style={styles.sectionNotice}>
            <InlineNotice tone="error" message="Chưa tải được danh sách tuyến đường." />
          </View>
        ) : null}

        {!routesLoading && !routesError && routes.length > 0 ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.routeList}
          >
            {routes.map((route) => {
              const selected = from === route.tinh_di && to === route.tinh_den;
              return (
                <PopularRouteCard
                  key={route.ma_tuyen}
                  route={route}
                  selected={selected}
                  onPress={() => chooseRoute(route)}
                />
              );
            })}
          </ScrollView>
        ) : null}
      </View>

      <View
        style={[styles.section, styles.resultsSection]}
        onLayout={(event) => {
          resultsOffset.current = event.nativeEvent.layout.y;
        }}
      >
        <View style={styles.resultsHeader}>
          <View style={styles.resultsHeading}>
            <Text style={styles.resultsTitle}>Chuyến xe phù hợp</Text>
            <Text style={styles.resultsSubtitle}>
              {trips.lastQuery.ngay ? formatDateChip(trips.lastQuery.ngay) : 'Tất cả ngày'} · {trips.meta.total} chuyến
            </Text>
          </View>
          {trips.status === 'loading' ? (
            <ActivityIndicator size="small" color={colors.brand} />
          ) : null}
        </View>

        {trips.error && trips.items.length > 0 ? <InlineNotice tone="error" message={trips.error} /> : null}

        {trips.loadMoreError ? <InlineNotice tone="error" message={trips.loadMoreError} /> : null}

        {trips.items.map((trip) => (
          <TripCard
            key={trip.ma_chuyen}
            trip={trip}
            onPress={() => navigation.navigate('TripDetail', { tripId: trip.ma_chuyen })}
          />
        ))}

        {trips.status === 'loading' && trips.items.length === 0 ? (
          <LoadingView message="Đang tìm chuyến xe..." />
        ) : null}

        {trips.status === 'failed' && trips.items.length === 0 ? (
          <ErrorView
            message={trips.error ?? 'Không thể tải chuyến xe.'}
            onRetry={() => executeSearch(trips.lastQuery)}
          />
        ) : null}

        {showEmpty ? (
          <EmptyView
            title="Chưa có chuyến phù hợp"
            message="Thử đổi điểm đi, điểm đến hoặc chọn một ngày khác."
          />
        ) : null}

        {trips.status === 'succeeded' && trips.meta.page < trips.meta.total_pages ? (
          <Button
            title="Xem thêm chuyến"
            variant="secondary"
            loading={trips.isLoadingMore}
            onPress={() => {
              if (trips.searchRequestId) {
                void dispatch(loadMoreTrips(trips.searchRequestId));
              }
            }}
            style={styles.loadMoreButton}
          />
        ) : null}
      </View>

      <View style={styles.section}>
        <SectionHeading
          title="Cam kết dịch vụ"
          subtitle="Những tiện ích có thật trên mỗi hành trình Mikey Bus."
        />
        <View style={styles.serviceGrid}>
          {SERVICE_COMMITMENTS.map((service) => (
            <View key={service.title} style={styles.serviceCard}>
              <View style={styles.serviceIcon}>
                <Ionicons name={service.icon} size={20} color={colors.brand} />
              </View>
              <Text style={styles.serviceTitle}>{service.title}</Text>
              <Text style={styles.serviceDescription}>{service.description}</Text>
            </View>
          ))}
        </View>
      </View>

      <View style={styles.section}>
        <SectionHeading title="Phòng vé & hỗ trợ" subtitle="Thông tin tham khảo cho hành khách." />
        <View style={styles.officeCard}>
          {TICKET_OFFICES.map((office, index) => (
            <View
              key={office.name}
              style={[styles.officeRow, index > 0 ? styles.officeRowDivider : null]}
            >
              <View style={styles.officeIcon}>
                <Ionicons name="location-outline" size={19} color={colors.brand} />
              </View>
              <View style={styles.officeContent}>
                <Text style={styles.officeName}>{office.name}</Text>
                <Text style={styles.officeAddress}>
                  {office.address} · {office.area}
                </Text>
                <View style={styles.officePhoneRow}>
                  <Ionicons name="call-outline" size={14} color={colors.muted} />
                  <Text selectable style={styles.officePhone}>
                    {office.phone}
                  </Text>
                </View>
              </View>
            </View>
          ))}
        </View>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  screenContent: {
    paddingBottom: spacing.xxl,
    gap: spacing.xl,
  },
  heroBand: {
    backgroundColor: colors.background,
  },
  hero: {
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.md,
    gap: spacing.lg,
  },
  heroTop: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.md,
  },
  heroBrand: {
    flex: 1,
    minWidth: 0,
  },
  heroCopy: {
    gap: spacing.xs,
  },
  heroGreeting: {
    ...typography.caption,
  },
  heroTitle: {
    color: colors.text,
    fontSize: 26,
    fontWeight: '800',
    letterSpacing: -0.4,
  },
  searchCard: {
    marginHorizontal: spacing.lg,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: spacing.lg,
    borderColor: colors.border,
    borderWidth: 1,
  },
  locationRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  locationFields: {
    flex: 1,
    gap: spacing.md,
  },
  swapButton: {
    marginTop: 24,
    width: 48,
    height: 48,
    borderRadius: radius.pill,
    backgroundColor: colors.brandSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dateSection: {
    gap: spacing.sm,
  },
  fieldLabel: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.text,
  },
  dateList: {
    gap: spacing.sm,
    paddingRight: spacing.sm,
  },
  dateChip: {
    minHeight: 48,
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  dateChipSelected: {
    backgroundColor: colors.brand,
    borderColor: colors.brand,
  },
  dateText: {
    fontSize: 16,
    fontWeight: '600',
    color: colors.muted,
  },
  dateTextSelected: {
    color: colors.white,
  },
  section: {
    gap: spacing.md,
  },
  sectionHeading: {
    paddingHorizontal: spacing.lg,
    gap: 3,
  },
  sectionTitle: {
    fontSize: 22,
    fontWeight: '800',
    color: colors.text,
  },
  sectionSubtitle: {
    fontSize: 15,
    lineHeight: 21,
    color: colors.muted,
  },
  sectionNotice: {
    paddingHorizontal: spacing.lg,
  },
  routesState: {
    minHeight: 80,
    paddingHorizontal: spacing.lg,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  routesStateText: {
    flexShrink: 1,
    color: colors.muted,
    fontSize: 16,
  },
  routeList: {
    paddingHorizontal: spacing.lg,
    gap: spacing.md,
  },
  routeCard: {
    width: 248,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    padding: spacing.lg,
    gap: spacing.md,
  },
  routeCardSelected: {
    borderColor: colors.brand,
    backgroundColor: colors.brandSoft,
  },
  routeCardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  routeCardIcon: {
    width: 38,
    height: 38,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
  },
  routeTag: {
    flexShrink: 1,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceMuted,
  },
  routeTagSelected: {
    backgroundColor: colors.brand,
  },
  routeTagText: {
    color: colors.muted,
    fontSize: 16,
    fontWeight: '700',
  },
  routeTagTextSelected: {
    color: colors.white,
  },
  routeCardTitle: {
    minHeight: 44,
    color: colors.text,
    fontSize: 18,
    lineHeight: 25,
    fontWeight: '800',
  },
  routeMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: spacing.md,
  },
  routeMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  routeMetaText: {
    flexShrink: 1,
    color: colors.muted,
    fontSize: 15,
    fontWeight: '600',
  },
  routeCardFooter: {
    paddingTop: spacing.md,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  routeAction: {
    flexShrink: 1,
    color: colors.muted,
    fontSize: 16,
    fontWeight: '700',
  },
  routeActionSelected: {
    color: colors.brand,
  },
  serviceGrid: {
    paddingHorizontal: spacing.lg,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.md,
  },
  serviceCard: {
    width: '48%',
    minHeight: 150,
    padding: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    gap: spacing.sm,
  },
  serviceIcon: {
    width: 40,
    height: 40,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.brandSoft,
  },
  serviceTitle: {
    color: colors.text,
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '800',
  },
  serviceDescription: {
    color: colors.muted,
    fontSize: 16,
    lineHeight: 22,
  },
  officeCard: {
    marginHorizontal: spacing.lg,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    paddingHorizontal: spacing.lg,
  },
  officeRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.md,
    paddingVertical: spacing.md,
  },
  officeRowDivider: {
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  officeIcon: {
    width: 38,
    height: 38,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.brandSoft,
  },
  officeContent: {
    flex: 1,
    gap: 3,
  },
  officeName: {
    color: colors.text,
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '800',
  },
  officeAddress: {
    color: colors.muted,
    fontSize: 15,
    lineHeight: 21,
  },
  officePhoneRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginTop: 2,
  },
  officePhone: {
    flexShrink: 1,
    color: colors.muted,
    fontSize: 16,
    fontWeight: '700',
  },
  resultsSection: {
    paddingHorizontal: spacing.lg,
  },
  resultsHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  resultsHeading: {
    flex: 1,
  },
  resultsTitle: {
    fontSize: 22,
    fontWeight: '800',
    color: colors.text,
  },
  resultsSubtitle: {
    fontSize: 15,
    color: colors.muted,
    marginTop: 2,
  },
  loadMoreButton: {
    marginTop: spacing.xs,
  },
  tripCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
  },
  cardPressed: {
    opacity: 0.82,
  },
  tripTop: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.md,
  },
  timeColumn: {
    alignItems: 'flex-start',
    gap: 2,
  },
  timeText: {
    ...typography.title,
    fontSize: 24,
    fontVariant: ['tabular-nums'],
  },
  timeSub: {
    fontSize: 15,
    color: colors.muted,
  },
  routeColumn: {
    flexBasis: 130,
    flexGrow: 1,
    gap: 2,
  },
  routeText: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.text,
  },
  routeLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    marginVertical: 1,
  },
  routeDot: {
    width: 5,
    height: 5,
    borderRadius: radius.pill,
    backgroundColor: colors.brand,
  },
  routeDash: {
    flex: 1,
    height: 1,
    backgroundColor: colors.border,
  },
  duration: {
    fontSize: 15,
    color: colors.muted,
    marginTop: 2,
  },
  priceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  priceColumn: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
    alignItems: 'baseline',
  },
  price: typography.amount,
  priceLabel: {
    fontSize: 14,
    color: colors.muted,
  },
  tripFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingTop: spacing.md,
  },
  metaChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  metaText: {
    flexShrink: 1,
    fontSize: 15,
    color: colors.muted,
  },
  seatChip: {
    backgroundColor: colors.successSoft,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
  },
  seatChipSoldOut: {
    backgroundColor: colors.dangerSoft,
  },
  seatText: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.success,
  },
  seatTextSoldOut: {
    color: colors.danger,
  },
});

