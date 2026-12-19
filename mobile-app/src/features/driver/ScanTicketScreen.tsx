import { Ionicons } from '@expo/vector-icons';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import { useLayoutEffect, useRef, useState } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ticketsApi } from '../../api/endpoints/tickets';
import { getErrorMessage } from '../../api/errors';
import { Button } from '../../components/Button';
import { InlineNotice } from '../../components/InlineNotice';
import { Screen } from '../../components/Screen';
import { LoadingView } from '../../components/StatusView';
import { TextField } from '../../components/TextField';
import type { AppStackParamList } from '../../navigation/types';
import { publishTicketCheckedIn } from '../../services/ticket-events';
import { colors, radius, spacing } from '../../theme/colors';
import type { CheckinResult } from '../../types/ticket';
import { formatCurrency, formatDateTime } from '../../utils/format';
import { selectTripAgain, useCheckinScope, useScreenRequest, validTripId } from './useCheckinScope';

type Props = NativeStackScreenProps<AppStackParamList, 'DriverScan'>;

function ResultCard({
  result,
  onScanAgain,
  onDone,
}: {
  result: CheckinResult;
  onScanAgain: () => void;
  onDone: () => void;
}) {
  const { ve, already_checked_in: alreadyCheckedIn } = result;

  return (
    <View style={styles.resultCard}>
      <View
        style={[
          styles.resultIcon,
          alreadyCheckedIn ? styles.resultIconWarning : styles.resultIconSuccess,
        ]}
      >
        <Ionicons
          name={alreadyCheckedIn ? 'alert-circle-outline' : 'checkmark-circle-outline'}
          size={34}
          color={alreadyCheckedIn ? colors.warning : colors.success}
        />
      </View>

      <Text style={styles.resultTitle}>
        {alreadyCheckedIn ? 'Vé đã được soát trước đó' : 'Soát vé thành công'}
      </Text>
      <Text style={styles.resultSubtitle}>
        {alreadyCheckedIn
          ? 'Không ghi nhận thêm lượt lên xe cho vé này.'
          : 'Hành khách đã được ghi nhận lên xe.'}
      </Text>

      <View style={styles.resultDetails}>
        <View style={styles.resultRow}>
          <Text style={styles.resultLabel}>Hành khách</Text>
          <Text style={styles.resultValue}>{ve.ho_ten_khach}</Text>
        </View>
        <View style={styles.resultRow}>
          <Text style={styles.resultLabel}>Ghế</Text>
          <Text style={styles.resultValue}>{ve.ky_hieu_ghe}</Text>
        </View>
        <View style={styles.resultRow}>
          <Text style={styles.resultLabel}>Tuyến</Text>
          <Text style={styles.resultValue}>
            {ve.ten_tuyen}
          </Text>
        </View>
        <View style={styles.resultRow}>
          <Text style={styles.resultLabel}>Khởi hành</Text>
          <Text style={styles.resultValue}>{formatDateTime(ve.thoi_gian_xuat_ben)}</Text>
        </View>
        <View style={styles.resultRow}>
          <Text style={styles.resultLabel}>Giá vé</Text>
          <Text style={styles.resultValue}>{formatCurrency(ve.gia_ve)}</Text>
        </View>
        {ve.thoi_gian_soat_ve ? (
          <View style={styles.resultRow}>
            <Text style={styles.resultLabel}>Thời gian soát</Text>
            <Text style={styles.resultValue}>{formatDateTime(ve.thoi_gian_soat_ve)}</Text>
          </View>
        ) : null}
      </View>

      <View style={styles.resultActions}>
        <Button title="Quét tiếp" onPress={onScanAgain} style={styles.flexButton} />
        <Button title="Xong" variant="secondary" onPress={onDone} style={styles.flexButton} />
      </View>
    </View>
  );
}

function ManualEntry({
  submitting,
  onSubmit,
}: {
  submitting: boolean;
  onSubmit: (token: string) => Promise<void>;
}) {
  const [token, setToken] = useState('');

  return (
    <View style={styles.manualCard}>
      <Text style={styles.manualTitle}>Nhập mã vé thủ công</Text>
      <Text style={styles.manualHint}>
        Nhập mã QR in trên vé nếu camera không đọc được.
      </Text>
      <TextField
        label="Mã QR"
        placeholder="Dán hoặc nhập mã vé"
        value={token}
        onChangeText={setToken}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="done"
        onSubmitEditing={() => {
          if (token.trim()) {
            void onSubmit(token.trim());
          }
        }}
      />
      <Button
        title="Xác nhận soát vé"
        loading={submitting}
        disabled={!token.trim()}
        onPress={() => {
          void onSubmit(token.trim());
        }}
      />
    </View>
  );
}

export function ScanTicketScreen({ route, navigation }: Props) {
  const driver = useCheckinScope();
  if (!driver) return null;

  const params = route.params;
  const all = params?.mode === 'all' && !('tripId' in params);
  if (!all && (params?.mode !== undefined || !validTripId(params?.tripId))) {
    return <InlineNotice tone="error" message={selectTripAgain} />;
  }

  const summary = params.summary?.ma_chuyen === params.tripId ? params.summary : undefined;
  const scope = all
    ? 'Tất cả chuyến được phân công'
    : summary
      ? `Chuyến #${params.tripId} · ${formatDateTime(summary.thoi_gian_xuat_ben)}\n${summary.ten_tuyen} · ${summary.bien_so_xe}`
      : `Chuyến #${params.tripId}`;

  return (
    <Scanner
      key={driver + ':' + (params.tripId ?? 'all')}
      tripId={params.tripId}
      scope={scope}
      navigation={navigation}
    />
  );
}

function Scanner({ tripId, scope, navigation }: {
  tripId?: number;
  scope: string;
  navigation: Props['navigation'];
}) {
  const getSignal = useScreenRequest();
  const [permission, requestPermission] = useCameraPermissions();
  const [torch, setTorch] = useState(false);
  const [cameraError, setCameraError] = useState(false);
  const [manualMode, setManualMode] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<CheckinResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const scanLocked = useRef(false);

  const checkIn = async (token: string) => {
    const signal = getSignal();
    if (!signal || signal.aborted || scanLocked.current || !token) {
      return;
    }

    scanLocked.current = true;
    setSubmitting(true);
    setError(null);

    try {
      const checkin = await ticketsApi.checkIn(
        tripId === undefined ? { ma_qr: token } : { ma_qr: token, ma_chuyen: tripId },
        signal,
      );
      if (signal.aborted) return;
      if (tripId !== undefined && checkin.ve.ma_chuyen !== tripId) {
        throw new Error('Vé không thuộc chuyến đang mở. Vui lòng kiểm tra lại chuyến.');
      }
      setResult(checkin);
      publishTicketCheckedIn({
        ma_chuyen: checkin.ve.ma_chuyen,
        ma_ve: checkin.ve.ma_ve,
      });
    } catch (checkinError) {
      if (signal.aborted) return;
      setError(getErrorMessage(checkinError));
      scanLocked.current = !manualMode;
    } finally {
      if (!signal.aborted) setSubmitting(false);
    }
  };

  const handleBarcode = (scan: BarcodeScanningResult) => {
    if (currentBarcode.current !== handleBarcode || manualMode || submitting) return;
    void checkIn(scan.data);
  };
  const currentBarcode = useRef<typeof handleBarcode | null>(null);
  useLayoutEffect(() => {
    currentBarcode.current = handleBarcode;
    return () => { currentBarcode.current = null; };
  });

  const scanAgain = () => {
    setResult(null);
    setError(null);
    setManualMode(false);
    scanLocked.current = false;
  };

  if (!permission) {
    return <LoadingView message="Đang kiểm tra quyền camera..." />;
  }

  if (result) {
    return (
      <Screen scroll edges={['left', 'right', 'bottom']} contentContainerStyle={styles.resultScreen}>
        <ResultCard result={result} onScanAgain={scanAgain} onDone={() => navigation.goBack()} />
      </Screen>
    );
  }

  if (!permission.granted) {
    return (
      <Screen scroll keyboardAvoiding edges={['left', 'right', 'bottom']} contentContainerStyle={styles.permissionScreen}>
        <Text style={styles.permissionText}>{scope}</Text>
        <View style={styles.permissionIcon}>
          <Ionicons name="camera-outline" size={38} color={colors.brand} />
        </View>
        <Text style={styles.permissionTitle}>Cần quyền truy cập camera</Text>
        <Text style={styles.permissionText}>
          Ứng dụng cần camera để quét mã QR trên vé của hành khách.
        </Text>

        {permission.canAskAgain ? (
          <Button title="Cho phép camera" onPress={() => void requestPermission()} />
        ) : (
          <Button title="Mở cài đặt" onPress={() => void Linking.openSettings()} />
        )}

        <Button
          title="Nhập mã thủ công"
          variant="secondary"
          onPress={() => setManualMode((value) => !value)}
        />

        {manualMode ? (
          <ManualEntry submitting={submitting} onSubmit={checkIn} />
        ) : null}

        {error ? <InlineNotice tone="error" message={error} /> : null}
      </Screen>
    );
  }

  return (
    <View style={styles.container}>
      <View style={styles.camera}>
        <CameraView
          style={StyleSheet.absoluteFill}
          facing="back"
          enableTorch={torch}
          barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
          onBarcodeScanned={manualMode ? undefined : handleBarcode}
          onMountError={() => setCameraError(true)}
          onCameraReady={() => setCameraError(false)}
        />
        <View style={styles.cameraOverlay}>
          <View style={styles.topBar}>
            <View style={styles.tripChip}>
              <Ionicons name="bus-outline" size={14} color={colors.white} />
              <Text style={styles.tripChipText}>{scope}</Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={torch ? 'Tắt đèn' : 'Bật đèn'}
              onPress={() => setTorch((value) => !value)}
              style={styles.torchButton}
            >
              <Ionicons name={torch ? 'flash' : 'flash-outline'} size={22} color={colors.white} />
            </Pressable>
          </View>

          {!manualMode && !cameraError ? (
            <>
              <View style={styles.scanFrame}>
                <View style={[styles.corner, styles.cornerTopLeft]} />
                <View style={[styles.corner, styles.cornerTopRight]} />
                <View style={[styles.corner, styles.cornerBottomLeft]} />
                <View style={[styles.corner, styles.cornerBottomRight]} />
              </View>
              <Text style={styles.scanHint}>Đưa mã QR trên vé vào khung hình</Text>
            </>
          ) : null}
        </View>
      </View>

      <ScrollView keyboardShouldPersistTaps="handled" style={styles.panelScroll}>
        <SafeAreaView edges={['left', 'right', 'bottom']} style={styles.bottomPanel}>
          {cameraError ? (
            <InlineNotice tone="error" message="Không mở được camera. Bạn có thể nhập mã vé thủ công." />
          ) : null}
          {error ? <InlineNotice tone="error" message={error} /> : null}

          {submitting ? (
            <View style={styles.submittingRow}>
              <Ionicons name="sync-outline" size={18} color={colors.brand} />
              <Text style={styles.submittingText}>Đang xác thực vé...</Text>
            </View>
          ) : null}

          {manualMode ? (
            <ManualEntry submitting={submitting} onSubmit={checkIn} />
          ) : (
            <>
              <Text style={styles.bottomHint}>
                Hệ thống tự động kiểm tra vé và ghi nhận hành khách lên xe.
              </Text>
              {error ? (
                <Button
                  title="Thử quét lại"
                  disabled={submitting}
                  onPress={() => {
                    setError(null);
                    scanLocked.current = false;
                  }}
                />
              ) : null}
              <Button
                title="Nhập mã thủ công"
                variant="secondary"
                disabled={submitting}
                onPress={() => {
                  scanLocked.current = false;
                  setManualMode(true);
                }}
              />
            </>
          )}
        </SafeAreaView>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#08130C',
  },
  camera: {
    flex: 1,
    overflow: 'hidden',
  },
  cameraOverlay: {
    flex: 1,
    justifyContent: 'space-between',
    padding: spacing.lg,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  tripChip: {
    flexShrink: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    backgroundColor: 'rgba(20,43,67,0.95)',
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  tripChipText: {
    flexShrink: 1,
    color: colors.white,
    fontSize: 16,
    fontWeight: '700',
  },
  torchButton: {
    width: 48,
    height: 48,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(0,0,0,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  scanFrame: {
    alignSelf: 'center',
    flexShrink: 1,
    width: 250,
    height: 250,
    marginVertical: spacing.md,
  },
  corner: {
    position: 'absolute',
    width: 34,
    height: 34,
    borderColor: colors.accent,
  },
  cornerTopLeft: {
    top: 0,
    left: 0,
    borderTopWidth: 4,
    borderLeftWidth: 4,
    borderTopLeftRadius: 12,
  },
  cornerTopRight: {
    top: 0,
    right: 0,
    borderTopWidth: 4,
    borderRightWidth: 4,
    borderTopRightRadius: 12,
  },
  cornerBottomLeft: {
    bottom: 0,
    left: 0,
    borderBottomWidth: 4,
    borderLeftWidth: 4,
    borderBottomLeftRadius: 12,
  },
  cornerBottomRight: {
    bottom: 0,
    right: 0,
    borderBottomWidth: 4,
    borderRightWidth: 4,
    borderBottomRightRadius: 12,
  },
  scanHint: {
    alignSelf: 'center',
    color: colors.white,
    fontSize: 14,
    fontWeight: '600',
    backgroundColor: 'rgba(0,0,0,0.45)',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderRadius: radius.pill,
    overflow: 'hidden',
    textAlign: 'center',
  },
  panelScroll: {
    flexGrow: 0,
    maxHeight: '70%',
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
  },
  bottomPanel: {
    padding: spacing.lg,
    gap: spacing.md,
  },
  bottomHint: {
    fontSize: 15,
    lineHeight: 21,
    color: colors.muted,
    textAlign: 'center',
  },
  submittingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  submittingText: {
    fontSize: 16,
    fontWeight: '600',
    color: colors.brand,
  },
  manualCard: {
    gap: spacing.md,
  },
  manualTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: colors.text,
  },
  manualHint: {
    fontSize: 15,
    lineHeight: 21,
    color: colors.muted,
  },
  resultScreen: {
    paddingBottom: spacing.xxl,
  },
  resultCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.xl,
    alignItems: 'center',
    gap: spacing.sm,
  },
  resultIcon: {
    width: 68,
    height: 68,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  resultIconSuccess: {
    backgroundColor: colors.successSoft,
  },
  resultIconWarning: {
    backgroundColor: colors.warningSoft,
  },
  resultTitle: {
    fontSize: 22,
    fontWeight: '800',
    color: colors.text,
    textAlign: 'center',
    marginTop: spacing.sm,
  },
  resultSubtitle: {
    fontSize: 16,
    lineHeight: 22,
    color: colors.muted,
    textAlign: 'center',
  },
  resultDetails: {
    alignSelf: 'stretch',
    backgroundColor: colors.surfaceMuted,
    borderRadius: radius.md,
    padding: spacing.md,
    gap: spacing.md,
    marginTop: spacing.sm,
  },
  resultRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  resultLabel: {
    maxWidth: '40%',
    fontSize: 15,
    color: colors.muted,
  },
  resultValue: {
    flex: 1,
    fontSize: 16,
    fontWeight: '700',
    color: colors.text,
    textAlign: 'right',
  },
  resultActions: {
    flexDirection: 'row',
    gap: spacing.sm,
    alignSelf: 'stretch',
    marginTop: spacing.md,
  },
  flexButton: {
    flex: 1,
  },
  permissionScreen: {
    flexGrow: 1,
    justifyContent: 'center',
    gap: spacing.md,
  },
  permissionIcon: {
    width: 76,
    height: 76,
    borderRadius: 24,
    backgroundColor: colors.brandSoft,
    alignSelf: 'center',
    alignItems: 'center',
    justifyContent: 'center',
  },
  permissionTitle: {
    fontSize: 22,
    fontWeight: '800',
    color: colors.text,
    textAlign: 'center',
  },
  permissionText: {
    fontSize: 16,
    lineHeight: 22,
    color: colors.muted,
    textAlign: 'center',
    marginBottom: spacing.sm,
  },
});

