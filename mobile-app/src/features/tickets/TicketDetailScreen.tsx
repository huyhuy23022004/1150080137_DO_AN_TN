import { Ionicons } from '@expo/vector-icons';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Image, StyleSheet, Text, View } from 'react-native';
import { bookingsApi } from '../../api/endpoints/bookings';
import { ticketsApi } from '../../api/endpoints/tickets';
import { getErrorMessage } from '../../api/errors';
import { Button } from '../../components/Button';
import { InlineNotice } from '../../components/InlineNotice';
import { Screen } from '../../components/Screen';
import { ErrorView, LoadingView } from '../../components/StatusView';
import { useAppResume } from '../../hooks/useAppResume';
import { useTicketStatusPolling } from '../../hooks/useTicketStatusPolling';
import type { AppStackParamList } from '../../navigation/types';
import { colors, radius, spacing } from '../../theme/colors';
import type { Ticket, TicketQr } from '../../types/ticket';
import { formatCurrency, formatDate, formatDateTime, formatTime } from '../../utils/format';
import { getTicketDisplayState } from '../../utils/tickets';

type Props = NativeStackScreenProps<AppStackParamList, 'TicketDetail'>;

function InfoRow({
  icon,
  label,
  value,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  value: string;
}) {
  return (
    <View style={styles.infoRow}>
      <Ionicons name={icon} size={18} color={colors.muted} />
      <View style={styles.infoText}>
        <Text style={styles.infoLabel}>{label}</Text>
        <Text style={styles.infoValue}>{value}</Text>
      </View>
    </View>
  );
}

export function TicketDetailScreen({ route, navigation }: Props) {
  const { ticketId } = route.params;
  const [ticket, setTicket] = useState<Ticket | null>(null);
  const [qr, setQr] = useState<TicketQr | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [qrError, setQrError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [refunding, setRefunding] = useState(false);
  const [justCheckedIn, setJustCheckedIn] = useState(false);
  const ticketRef = useRef<Ticket | null>(null);

  useEffect(() => {
    let active = true;

    const load = async () => {
      if (!ticketRef.current) {
        setLoading(true);
      }
      setError(null);
      setQrError(null);

      try {
        const detail = await ticketsApi.getById(ticketId);
        if (!active) {
          return;
        }

        const previousTicket = ticketRef.current;
        ticketRef.current = detail;
        setTicket(detail);

        if (
          previousTicket &&
          previousTicket.trang_thai_soat_ve !== 'DA_LEN_XE' &&
          detail.trang_thai_soat_ve === 'DA_LEN_XE'
        ) {
          setJustCheckedIn(true);
        }

        try {
          const qrCode = await ticketsApi.getQr(ticketId);
          if (active) {
            setQr(qrCode);
          }
        } catch (qrLoadError) {
          if (active) {
            setQrError(getErrorMessage(qrLoadError));
          }
        }
      } catch (loadError) {
        if (active) {
          setError(getErrorMessage(loadError));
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
  }, [reloadKey, ticketId]);

  useAppResume(() => {
    setReloadKey((value) => value + 1);
  });

  const handlePolledTicket = useCallback((nextTicket: Ticket) => {
    const previousTicket = ticketRef.current;
    ticketRef.current = nextTicket;
    setTicket(nextTicket);

    if (
      previousTicket &&
      previousTicket.trang_thai_soat_ve !== 'DA_LEN_XE' &&
      nextTicket.trang_thai_soat_ve === 'DA_LEN_XE'
    ) {
      setJustCheckedIn(true);
    }
  }, []);

  useTicketStatusPolling({
    ticketId,
    ticket,
    onUpdate: handlePolledTicket,
  });

  if (loading && !ticket) {
    return <LoadingView message="Đang tải vé điện tử..." />;
  }

  if (!ticket) {
    return <ErrorView message={error ?? 'Không tìm thấy vé.'} />;
  }

  const display = getTicketDisplayState(ticket);
  const checkedIn = display.checkedIn;
  const canRefund =
    ticket.trang_thai_don === 'DA_THANH_TOAN' &&
    ticket.trang_thai_ve === 'HIEU_LUC' &&
    ticket.trang_thai_chuyen === 'SAP_CHAY' &&
    !display.cancelled &&
    !display.checkedIn;

  const confirmRefund = () => {
    Alert.alert(
      'Hủy vé & Hoàn tiền',
      `Hủy vé ${ticket.ky_hieu_ghe} và hoàn ${formatCurrency(ticket.gia_ve)}? Ghế sẽ được giải phóng cho khách khác.`,
      [
        { text: 'Giữ vé', style: 'cancel' },
        {
          text: 'Xác nhận hoàn tiền',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              setRefunding(true);
              try {
                await bookingsApi.refund(ticket.ma_don_ve, {
                  ly_do: 'Khách hàng hủy vé và yêu cầu hoàn tiền',
                  so_tien_hoan: Number(ticket.gia_ve),
                  danh_sach_ma_ve: [ticket.ma_ve],
                });
                Alert.alert(
                  'Đã hủy vé & hoàn tiền',
                  `Vé ${ticket.ky_hieu_ghe} đã được hủy. Tiền hoàn ${formatCurrency(ticket.gia_ve)} sẽ được xử lý theo phương thức thanh toán ban đầu.`,
                  [{ text: 'OK', onPress: () => navigation.goBack() }],
                );
              } catch (refundError) {
                Alert.alert('Không thể hoàn tiền', getErrorMessage(refundError));
              } finally {
                setRefunding(false);
              }
            })();
          },
        },
      ],
    );
  };

  return (
    <Screen scroll edges={['left', 'right', 'bottom']} contentContainerStyle={styles.content}>
      <View style={styles.hero}>
        <View style={styles.heroTop}>
          <View>
            <Text style={styles.heroLabel}>Mã vé</Text>
            <Text style={styles.ticketCode}>{ticket.ma_ve}</Text>
          </View>
          <View style={styles.seatBadge}>
            <Text style={styles.seatLabel}>Ghế</Text>
            <Text style={styles.seatCode}>{ticket.ky_hieu_ghe}</Text>
          </View>
        </View>
        <Text style={styles.route}>{ticket.ten_tuyen}</Text>
        <Text style={styles.heroMeta}>
          {formatTime(ticket.thoi_gian_xuat_ben)} · {formatDate(ticket.thoi_gian_xuat_ben)}
        </Text>
        <View
          style={[
            styles.statusPill,
            display.refunded
              ? styles.statusPillRefunded
              : display.cancelled
                ? styles.statusPillCancelled
                : checkedIn
                  ? styles.statusPillChecked
                  : null,
          ]}
        >
          <Ionicons
            name={
              display.cancelled ? 'close-circle' : checkedIn ? 'checkmark-circle' : 'time-outline'
            }
            size={14}
            color={
              display.refunded
                ? colors.success
                : display.cancelled
                  ? colors.danger
                  : checkedIn
                    ? colors.success
                    : colors.warning
            }
          />
          <Text
            style={[
              styles.statusText,
              display.refunded
                ? styles.statusTextRefunded
                : display.cancelled
                  ? styles.statusTextCancelled
                  : checkedIn
                    ? styles.statusTextChecked
                    : null,
            ]}
          >
            {display.label}
          </Text>
        </View>
      </View>

      {error ? <InlineNotice tone="error" message={error} /> : null}

      {display.cancelled ? (
        <InlineNotice
          tone={display.refunded ? 'success' : 'warning'}
          message={[
            display.label,
            display.refundAmount > 0 ? `Số tiền hoàn: ${formatCurrency(display.refundAmount)}` : '',
            ticket.ly_do_hoan ? `Lý do: ${ticket.ly_do_hoan}` : '',
            'Mã QR của vé này không còn hiệu lực.',
          ]
            .filter(Boolean)
            .join(' ')}
        />
      ) : justCheckedIn ? (
        <InlineNotice
          tone="success"
          message={`Soát vé thành công · Ghế ${ticket.ky_hieu_ghe} · Tài xế ${ticket.ten_tai_xe}${
            ticket.thoi_gian_soat_ve ? ` · ${formatDateTime(ticket.thoi_gian_soat_ve)}` : ''
          }.`}
        />
      ) : checkedIn ? (
        <InlineNotice
          tone="success"
          message={`Vé đã được soát${
            ticket.thoi_gian_soat_ve ? ` lúc ${formatDateTime(ticket.thoi_gian_soat_ve)}` : ''
          }.`}
        />
      ) : null}

      {!display.cancelled ? (
        <View style={styles.qrCard}>
          <Text style={styles.qrTitle}>Mã QR lên xe</Text>

          {qr ? (
            <View style={styles.qrFrame}>
              <Image source={{ uri: qr.qr_data_url }} style={styles.qrImage} resizeMode="contain" />
            </View>
          ) : (
            <View style={styles.qrPlaceholder}>
              <Ionicons name="qr-code-outline" size={54} color={colors.muted} />
              <Text style={styles.qrPlaceholderText}>
                {qrError ?? 'Mã QR chưa sẵn sàng. Vui lòng thử lại sau.'}
              </Text>
            </View>
          )}

          <Text style={styles.qrTicketLine}>
            Mã vé: {ticket.ma_ve} · Ghế {ticket.ky_hieu_ghe}
          </Text>
          <Text style={styles.qrHint}>Xuất trình mã QR hoặc đọc mã vé cho tài xế khi lên xe.</Text>
        </View>
      ) : null}

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Thông tin chuyến đi</Text>
        <InfoRow icon="navigate-outline" label="Tuyến" value={ticket.ten_tuyen} />
        <InfoRow
          icon="calendar-outline"
          label="Khởi hành"
          value={formatDateTime(ticket.thoi_gian_xuat_ben)}
        />
        <InfoRow icon="bus-outline" label="Biển số xe" value={ticket.bien_so_xe} />
        <InfoRow icon="person-outline" label="Tài xế" value={ticket.ten_tai_xe} />
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Hành khách</Text>
        <InfoRow icon="person-outline" label="Họ tên" value={ticket.ho_ten_khach} />
        <InfoRow icon="call-outline" label="Số điện thoại" value={ticket.so_dien_thoai_khach} />
        {ticket.email_khach ? (
          <InfoRow icon="mail-outline" label="Email" value={ticket.email_khach} />
        ) : null}
        <InfoRow icon="receipt-outline" label="Mã đơn" value={ticket.ma_dinh_danh_don} />
        <InfoRow icon="cash-outline" label="Giá vé" value={formatCurrency(ticket.gia_ve)} />
      </View>

      {canRefund ? (
        <Button
          title="Hủy vé & Hoàn tiền"
          variant="outline"
          loading={refunding}
          onPress={confirmRefund}
        />
      ) : null}

      <Text style={styles.footerNote}>
        Vé điện tử chỉ có giá trị cho chuyến đi và ghế đã ghi. Vui lòng có mặt trước giờ khởi hành
        ít nhất 15 phút.
      </Text>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingBottom: spacing.xxl,
  },
  hero: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  heroTop: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  heroLabel: {
    color: colors.muted,
    fontSize: 14,
    fontWeight: '600',
  },
  ticketCode: {
    color: colors.text,
    fontSize: 22,
    fontWeight: '800',
    letterSpacing: 1,
    marginTop: 2,
  },
  seatBadge: {
    backgroundColor: colors.brandSoft,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    alignItems: 'center',
  },
  seatLabel: {
    color: colors.brandDark,
    fontSize: 14,
    fontWeight: '700',
  },
  seatCode: {
    color: colors.brandDark,
    fontSize: 24,
    fontWeight: '800',
  },
  route: {
    color: colors.text,
    fontSize: 18,
    fontWeight: '800',
    marginTop: spacing.sm,
  },
  heroMeta: {
    color: colors.text,
    fontSize: 16,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  statusPill: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.warningSoft,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.md,
    paddingVertical: 4,
    marginTop: spacing.sm,
  },
  statusPillChecked: {
    backgroundColor: colors.successSoft,
  },
  statusPillRefunded: {
    backgroundColor: colors.successSoft,
  },
  statusPillCancelled: {
    backgroundColor: colors.dangerSoft,
  },
  statusText: {
    flexShrink: 1,
    fontSize: 14,
    fontWeight: '800',
    color: colors.warning,
  },
  statusTextChecked: {
    color: colors.success,
  },
  statusTextRefunded: {
    color: colors.success,
  },
  statusTextCancelled: {
    color: colors.danger,
  },
  qrCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    alignItems: 'center',
    gap: spacing.sm,
  },
  qrTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: colors.text,
  },
  qrHint: {
    fontSize: 15,
    color: colors.muted,
    textAlign: 'center',
  },
  qrFrame: {
    marginTop: spacing.sm,
    padding: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.border,
    backgroundColor: colors.white,
  },
  qrImage: {
    width: 220,
    height: 220,
  },
  qrPlaceholder: {
    width: '100%',
    minHeight: 220,
    marginTop: spacing.sm,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    padding: spacing.lg,
  },
  qrPlaceholderText: {
    fontSize: 15,
    lineHeight: 21,
    color: colors.muted,
    textAlign: 'center',
  },
  qrTicketLine: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.text,
    textAlign: 'center',
    marginTop: spacing.xs,
  },
  section: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.md,
  },
  sectionTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: colors.text,
  },
  infoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  infoText: {
    flex: 1,
    gap: 1,
  },
  infoLabel: {
    fontSize: 14,
    color: colors.muted,
  },
  infoValue: {
    fontSize: 16,
    fontWeight: '600',
    color: colors.text,
  },
  footerNote: {
    fontSize: 15,
    lineHeight: 21,
    color: colors.muted,
    textAlign: 'center',
  },
});

