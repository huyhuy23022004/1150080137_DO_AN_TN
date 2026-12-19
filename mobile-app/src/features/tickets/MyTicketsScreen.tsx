import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { bookingsApi } from '../../api/endpoints/bookings';
import { paymentsApi } from '../../api/endpoints/payments';
import { ticketsApi } from '../../api/endpoints/tickets';
import { getErrorMessage } from '../../api/errors';
import { BrandMark } from '../../components/BrandMark';
import { Button } from '../../components/Button';
import { InlineNotice } from '../../components/InlineNotice';
import { Screen } from '../../components/Screen';
import { EmptyView, LoadingView } from '../../components/StatusView';
import { useAppResume } from '../../hooks/useAppResume';
import type { AppStackParamList } from '../../navigation/types';
import { colors, radius, spacing } from '../../theme/colors';
import type { BookingStatus } from '../../types/booking';
import type { TicketOrderGroup } from '../../types/ticket';
import { formatCurrency, formatDate, formatTime } from '../../utils/format';
import { ORDER_STATUS_LABELS } from '../../utils/status';
import { getTicketDisplayState, groupTicketsByOrder, orderRefundAmount } from '../../utils/tickets';

type Filter = 'ALL' | BookingStatus;

const FILTERS: { key: Filter; label: string }[] = [
  { key: 'ALL', label: 'Tất cả' },
  { key: 'CHO_THANH_TOAN', label: 'Chờ thanh toán' },
  { key: 'DA_THANH_TOAN', label: 'Đã thanh toán' },
  { key: 'DA_HUY', label: 'Đã hủy' },
];

const toneForStatus = {
  CHO_THANH_TOAN: { background: colors.warningSoft, foreground: colors.warning },
  DA_THANH_TOAN: { background: colors.successSoft, foreground: colors.success },
  DA_HUY: { background: colors.dangerSoft, foreground: colors.danger },
} as const;

export function MyTicketsScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<AppStackParamList>>();
  const [groups, setGroups] = useState<TicketOrderGroup[]>([]);
  const [filter, setFilter] = useState<Filter>('ALL');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busyOrder, setBusyOrder] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (refresh = false, silent = false) => {
    if (!silent) {
      if (refresh) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
    }

    setError(null);

    try {
      const result = await ticketsApi.listMine({ limit: 100 });
      setGroups(groupTicketsByOrder(result.items));
    } catch (loadError) {
      setError(getErrorMessage(loadError));
    } finally {
      if (!silent) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  useAppResume(() => {
    void load(true);
  });

  useEffect(() => {
    const expirations = groups
      .filter((group) => group.trang_thai_don === 'CHO_THANH_TOAN' && group.thoi_gian_het_han)
      .map((group) => new Date(group.thoi_gian_het_han as string).getTime())
      .filter((value) => Number.isFinite(value));

    if (expirations.length === 0) {
      return undefined;
    }

    const delay = Math.max(0, Math.min(...expirations) - Date.now()) + 500;
    const timer = setTimeout(
      () => {
        void load(false, true);
      },
      Math.min(delay, 2_147_483_647),
    );

    return () => clearTimeout(timer);
  }, [groups, load]);

  const filtered = useMemo(
    () => (filter === 'ALL' ? groups : groups.filter((group) => group.trang_thai_don === filter)),
    [filter, groups],
  );

  const handlePay = async (group: TicketOrderGroup) => {
    setBusyOrder(group.ma_don_ve);
    setError(null);

    try {
      const payment = await paymentsApi.createVnpayUrl(group.ma_don_ve);
      navigation.navigate('PaymentWebView', {
        bookingId: group.ma_don_ve,
        paymentUrl: payment.payment_url,
      });
    } catch (paymentError) {
      setError(getErrorMessage(paymentError));
    } finally {
      setBusyOrder(null);
    }
  };

  const confirmCancel = (group: TicketOrderGroup) => {
    Alert.alert('Hủy đơn vé', `Hủy đơn ${group.ma_dinh_danh_don}?`, [
      { text: 'Giữ đơn', style: 'cancel' },
      {
        text: 'Hủy đơn',
        style: 'destructive',
        onPress: () => {
          void (async () => {
            setBusyOrder(group.ma_don_ve);
            setError(null);
            try {
              await bookingsApi.cancel(group.ma_don_ve);
              await load(true);
            } catch (cancelError) {
              setError(getErrorMessage(cancelError));
            } finally {
              setBusyOrder(null);
            }
          })();
        },
      },
    ]);
  };

  if (loading) {
    return <LoadingView message="Đang tải vé của bạn..." />;
  }

  return (
    <Screen
      scroll
      contentContainerStyle={styles.content}
      refreshing={refreshing}
      onRefresh={() => void load(true)}
    >
      <BrandMark compact subtitle="Vé điện tử và đơn đặt vé" />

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

      {error ? <InlineNotice tone="error" message={error} /> : null}

      {filtered.length === 0 ? (
        <EmptyView
          title="Chưa có vé"
          message="Đặt vé trên trang chủ để xem vé điện tử và mã QR tại đây."
          actionLabel="Tìm chuyến xe"
          onAction={() => navigation.navigate('PassengerTabs', { screen: 'Search' })}
        />
      ) : null}

      {filtered.map((group) => {
        const pending = group.trang_thai_don === 'CHO_THANH_TOAN';
        const paid = group.trang_thai_don === 'DA_THANH_TOAN';
        const refunded = orderRefundAmount(group.so_tien_hoan) > 0;
        const groupStatusLabel =
          group.trang_thai_don === 'DA_HUY' && refunded
            ? 'Đã hoàn tiền'
            : ORDER_STATUS_LABELS[group.trang_thai_don];
        const tone = refunded
          ? { background: colors.successSoft, foreground: colors.success }
          : toneForStatus[group.trang_thai_don];

        return (
          <View key={group.ma_don_ve} style={styles.orderCard}>
            <View style={styles.orderHeader}>
              <View style={styles.routeBox}>
                <Text style={styles.routeName}>{group.ten_tuyen}</Text>
                <Text style={styles.routeMeta}>
                  {formatTime(group.thoi_gian_xuat_ben)} · {formatDate(group.thoi_gian_xuat_ben)}
                </Text>
              </View>
              <View style={[styles.statusPill, { backgroundColor: tone.background }]}>
                <Text style={[styles.statusText, { color: tone.foreground }]}>
                  {groupStatusLabel}
                </Text>
              </View>
            </View>

            <View style={styles.orderInfo}>
              <Text style={styles.orderCode}>{group.ma_dinh_danh_don}</Text>
              <View style={styles.amountBox}>
                <Text style={styles.amount}>{formatCurrency(group.tong_tien)}</Text>
                {refunded ? (
                  <Text style={styles.refundAmount}>
                    Đã hoàn: {formatCurrency(group.so_tien_hoan)}
                  </Text>
                ) : null}
              </View>
            </View>

            {pending && group.thoi_gian_het_han ? (
              <Text style={styles.expiryText}>
                Hết hạn thanh toán: {formatTime(group.thoi_gian_het_han)} ·{' '}
                {formatDate(group.thoi_gian_het_han)}
              </Text>
            ) : null}

            {group.ly_do_hoan ? (
              <View style={styles.reasonBox}>
                <Ionicons name="information-circle-outline" size={18} color={colors.warning} />
                <View style={styles.reasonContent}>
                  <Text style={styles.reasonLabel}>
                    {group.trang_thai_don === 'DA_HUY' ? 'Lý do hủy' : 'Lý do hoàn tiền'}
                  </Text>
                  <Text style={styles.reasonText}>{group.ly_do_hoan}</Text>
                </View>
              </View>
            ) : null}

            <View style={styles.ticketList}>
              {group.tickets.map((ticket) => {
                const display = getTicketDisplayState(ticket, group);
                const openable = paid || display.cancelled;

                return (
                  <Pressable
                    key={ticket.ma_ve}
                    accessibilityRole="button"
                    disabled={!openable}
                    onPress={() => navigation.navigate('TicketDetail', { ticketId: ticket.ma_ve })}
                    style={({ pressed }) => [
                      styles.ticketRow,
                      paid ? styles.ticketRowPaid : null,
                      display.refunded ? styles.ticketRowRefunded : null,
                      display.cancelled && !display.refunded ? styles.ticketRowCancelled : null,
                      pressed && openable ? styles.pressed : null,
                    ]}
                  >
                    <View style={styles.seatBadge}>
                      <Text style={styles.seatText}>{ticket.ky_hieu_ghe}</Text>
                    </View>
                    <View style={styles.ticketInfo}>
                      <Text style={styles.ticketName}>{ticket.ho_ten_khach}</Text>
                      <Text
                        style={[
                          styles.ticketMeta,
                          display.refunded ? styles.ticketMetaRefunded : null,
                          display.cancelled && !display.refunded
                            ? styles.ticketMetaCancelled
                            : null,
                        ]}
                      >
                        {display.cancelled
                          ? display.label
                          : `${display.label} · ${ticket.ten_tai_xe}`}
                      </Text>
                    </View>
                    {display.cancelled ? (
                      <Ionicons name="receipt-outline" size={20} color={colors.muted} />
                    ) : paid ? (
                      <Ionicons name="qr-code-outline" size={22} color={colors.brand} />
                    ) : (
                      <Ionicons name="lock-closed-outline" size={18} color={colors.muted} />
                    )}
                  </Pressable>
                );
              })}
            </View>

            {pending ? (
              <View style={styles.actions}>
                <Button
                  title="Thanh toán"
                  loading={busyOrder === group.ma_don_ve}
                  onPress={() => {
                    void handlePay(group);
                  }}
                  style={styles.flexButton}
                />
                <Button
                  title="Hủy đơn"
                  variant="danger"
                  disabled={busyOrder === group.ma_don_ve}
                  onPress={() => confirmCancel(group)}
                  style={styles.flexButton}
                />
              </View>
            ) : null}
          </View>
        );
      })}
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingBottom: spacing.xxl,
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
  orderCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.md,
  },
  orderHeader: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    alignItems: 'flex-start',
  },
  routeBox: {
    flexBasis: 150,
    flexGrow: 1,
    gap: 2,
  },
  routeName: {
    fontSize: 18,
    fontWeight: '800',
    color: colors.text,
  },
  routeMeta: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.text,
    fontVariant: ['tabular-nums'],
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
  orderInfo: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    alignItems: 'center',
    justifyContent: 'space-between',
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingTop: spacing.md,
  },
  orderCode: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.muted,
  },
  expiryText: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.warning,
    marginTop: -spacing.sm,
  },
  amountBox: {
    marginLeft: 'auto',
    alignItems: 'flex-end',
    gap: 2,
  },
  amount: {
    fontSize: 22,
    fontVariant: ['tabular-nums'],
    fontWeight: '800',
    color: colors.brand,
  },
  refundAmount: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.success,
  },
  reasonBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    borderRadius: radius.md,
    backgroundColor: colors.warningSoft,
    padding: spacing.md,
  },
  reasonContent: {
    flex: 1,
    gap: 2,
  },
  reasonLabel: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.warning,
  },
  reasonText: {
    fontSize: 16,
    lineHeight: 22,
    color: colors.text,
  },
  ticketList: {
    gap: spacing.sm,
  },
  ticketRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceMuted,
    padding: spacing.md,
  },
  ticketRowPaid: {
    backgroundColor: colors.infoSoft,
  },
  ticketRowRefunded: {
    backgroundColor: colors.successSoft,
  },
  ticketRowCancelled: {
    backgroundColor: colors.dangerSoft,
  },
  seatBadge: {
    minWidth: 48,
    minHeight: 40,
    borderRadius: radius.sm,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xs,
  },
  seatText: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.text,
  },
  ticketInfo: {
    flex: 1,
    gap: 2,
  },
  ticketName: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.text,
  },
  ticketMeta: {
    fontSize: 14,
    color: colors.muted,
  },
  ticketMetaRefunded: {
    color: colors.success,
    fontWeight: '800',
  },
  ticketMetaCancelled: {
    color: colors.danger,
    fontWeight: '800',
  },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  flexButton: {
    flexGrow: 1,
    flexBasis: 126,
  },
  pressed: {
    opacity: 0.78,
  },
});

