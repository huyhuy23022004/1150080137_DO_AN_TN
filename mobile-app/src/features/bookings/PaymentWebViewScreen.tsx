import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, ScrollView, StyleSheet, Text, View } from 'react-native';
import { WebView, type WebViewNavigation } from 'react-native-webview';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as WebBrowser from 'expo-web-browser';
import { bookingsApi } from '../../api/endpoints/bookings';
import { getErrorMessage } from '../../api/errors';
import { Button } from '../../components/Button';
import { InlineNotice } from '../../components/InlineNotice';
import { env } from '../../config/env';
import type { AppStackParamList } from '../../navigation/types';
import { colors, radius, spacing } from '../../theme/colors';

type Props = NativeStackScreenProps<AppStackParamList, 'PaymentWebView'>;

const POLL_ATTEMPTS = 8;
const POLL_INTERVAL_MS = 1_500;

function sleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}

export function PaymentWebViewScreen({ route, navigation }: Props) {
  const { bookingId, paymentUrl } = route.params;
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const handledReturn = useRef(false);
  const finished = useRef(false);

  const finish = useCallback(async () => {
    if (finished.current) {
      return;
    }

    setProcessing(true);
    setError(null);

    try {
      for (let attempt = 0; attempt < POLL_ATTEMPTS; attempt += 1) {
        const order = await bookingsApi.getById(bookingId);
        if (order.trang_thai_don !== 'CHO_THANH_TOAN') {
          finished.current = true;
          navigation.reset({
            index: 1,
            routes: [
              { name: 'PassengerTabs', params: { screen: 'MyTickets' } },
              { name: 'BookingDetail', params: { bookingId } },
            ],
          });
          return;
        }

        if (attempt < POLL_ATTEMPTS - 1) {
          await sleep(POLL_INTERVAL_MS);
        }
      }

      finished.current = true;
      navigation.reset({
        index: 1,
        routes: [
          { name: 'PassengerTabs', params: { screen: 'MyTickets' } },
          { name: 'BookingDetail', params: { bookingId } },
        ],
      });
    } catch (pollError) {
      setError(getErrorMessage(pollError));
      setProcessing(false);
    }
  }, [bookingId, navigation]);

  const handleReturnUrl = useCallback(
    async (url: string) => {
      if (handledReturn.current) {
        return;
      }

      handledReturn.current = true;
      setProcessing(true);

      try {
        await fetch(url, { headers: { Accept: 'application/json' } });
      } catch {
        // The booking status poll below is the source of truth.
      }

      await finish();
    },
    [finish],
  );

  const onShouldStartLoadWithRequest = useCallback((request: WebViewNavigation) => {
    if (request.url.includes(env.vnpayReturnPath)) {
      setProcessing(true);
    }

    return true;
  }, []);

  const handleMessage = useCallback(
    (event: { nativeEvent: { data: string } }) => {
      try {
        const payload = JSON.parse(event.nativeEvent.data) as { type?: string };
        if (payload.type === 'vnpay_return') {
          handledReturn.current = true;
          setProcessing(true);
          void finish();
        }
      } catch {
        // Ignore non-JSON messages from the payment page.
      }
    },
    [finish],
  );

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active' && handledReturn.current) {
        void finish();
      }
    });

    return () => subscription.remove();
  }, [finish]);

  const openInBrowser = async () => {
    await WebBrowser.openBrowserAsync(paymentUrl);
    setProcessing(true);
    await finish();
  };

  return (
    <SafeAreaView style={styles.container} edges={['left', 'right', 'bottom']}>
      <WebView
        source={{ uri: paymentUrl }}
        startInLoadingState
        javaScriptEnabled
        domStorageEnabled
        mixedContentMode="always"
        originWhitelist={['*']}
        onShouldStartLoadWithRequest={onShouldStartLoadWithRequest}
        onMessage={handleMessage}
        onNavigationStateChange={(state) => {
          if (state.url.includes(env.vnpayReturnPath)) {
            void handleReturnUrl(state.url);
          }
        }}
        renderLoading={() => (
          <View style={styles.loading}>
            <ActivityIndicator size="large" color={colors.brand} />
            <Text style={styles.loadingText}>Đang mở cổng thanh toán VNPAY...</Text>
          </View>
        )}
        renderError={() => (
          <ScrollView style={StyleSheet.absoluteFill} contentContainerStyle={styles.loadingError}>
            <Text style={styles.processingTitle}>Không mở được trang thanh toán</Text>
            <Text style={styles.processingText}>
              Chưa xác định được kết quả. Chọn “Kiểm tra lại” để xem đơn hiện tại trước khi thanh toán tiếp.
            </Text>
          </ScrollView>
        )}
      />

      {processing ? (
        <View style={styles.overlay}>
          <View style={styles.processingCard}>
            <ActivityIndicator size="large" color={colors.brand} />
            <Text style={styles.processingTitle}>Đang xác nhận thanh toán</Text>
            <Text style={styles.processingText}>
              Vui lòng không tắt ứng dụng. Hệ thống đang kiểm tra kết quả giao dịch.
            </Text>
          </View>
        </View>
      ) : null}

      <ScrollView style={styles.footerScroll} contentContainerStyle={styles.footer}>
        {error ? <InlineNotice tone="error" message={error} /> : null}
        <Text style={styles.hint}>
          Nếu ứng dụng ngân hàng được mở, hãy hoàn tất thanh toán rồi quay lại và kiểm tra kết quả.
        </Text>
        <View style={styles.actions}>
          <Button
            title="Kiểm tra lại"
            variant="secondary"
            loading={processing}
            onPress={() => {
              handledReturn.current = true;
              void finish();
            }}
            style={styles.flexButton}
          />
          <Button
            title="Mở trình duyệt"
            variant="outline"
            onPress={() => {
              void openInBrowser();
            }}
            style={styles.flexButton}
          />
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  loading: {
    position: 'absolute',
    padding: spacing.lg,
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.md,
    backgroundColor: colors.background,
  },
  loadingText: {
    fontSize: 16,
    color: colors.muted,
  },
  loadingError: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.lg,
    gap: spacing.md,
    backgroundColor: colors.background,
  },
  overlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: colors.overlay,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.xl,
  },
  processingCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.xl,
    alignItems: 'center',
    gap: spacing.md,
    width: '100%',
  },
  processingTitle: {
    textAlign: 'center',
    fontSize: 22,
    fontWeight: '800',
    color: colors.text,
  },
  processingText: {
    fontSize: 16,
    lineHeight: 22,
    color: colors.muted,
    textAlign: 'center',
  },
  footerScroll: {
    flexGrow: 0,
    maxHeight: '50%',
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  footer: {
    padding: spacing.lg,
    gap: spacing.sm,
  },
  hint: {
    fontSize: 15,
    lineHeight: 21,
    color: colors.muted,
  },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  flexButton: {
    flexGrow: 1,
    flexBasis: 140,
  },
});

