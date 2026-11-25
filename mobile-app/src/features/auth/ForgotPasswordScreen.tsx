import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { authApi } from '../../api/endpoints/auth';
import { getErrorMessage } from '../../api/errors';
import { BrandMark } from '../../components/BrandMark';
import { Button } from '../../components/Button';
import { InlineNotice } from '../../components/InlineNotice';
import { Screen } from '../../components/Screen';
import { TextField } from '../../components/TextField';
import type { AppStackParamList } from '../../navigation/types';
import { colors, radius, spacing } from '../../theme/colors';
import { formatCountdown } from '../../utils/format';
import {
  hasFieldErrors,
  validatePassword,
  validateRequiredEmail,
  type FieldErrors,
} from './validation';

type Step = 'request' | 'reset' | 'done';

const RESEND_SECONDS = 60;

export function ForgotPasswordScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<AppStackParamList>>();
  const [step, setStep] = useState<Step>('request');
  const [email, setEmail] = useState('');
  const [otp, setOtp] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [notice, setNotice] = useState<{ tone: 'success' | 'error'; message: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [resending, setResending] = useState(false);
  const [countdown, setCountdown] = useState(0);

  useEffect(() => {
    if (countdown <= 0) {
      return;
    }

    const timer = setInterval(() => {
      setCountdown((value) => Math.max(0, value - 1));
    }, 1_000);

    return () => {
      clearInterval(timer);
    };
  }, [countdown]);

  const sendOtp = async (isResend = false) => {
    const emailError = validateRequiredEmail(email);
    setErrors({ email: emailError });

    if (emailError) {
      return;
    }

    if (isResend) {
      setResending(true);
    } else {
      setSubmitting(true);
    }
    setNotice(null);

    try {
      const message = await authApi.forgotPassword({ email: email.trim().toLowerCase() });
      setStep('reset');
      setCountdown(RESEND_SECONDS);
      setNotice({
        tone: 'success',
        message,
      });
    } catch (error) {
      setNotice({ tone: 'error', message: getErrorMessage(error) });
    } finally {
      setSubmitting(false);
      setResending(false);
    }
  };

  const resetPassword = async () => {
    const nextErrors: FieldErrors = {
      otp: /^\d{6}$/.test(otp) ? undefined : 'Mã OTP phải gồm đúng 6 chữ số',
      password: validatePassword(password),
      confirmPassword:
        password === confirmPassword ? undefined : 'Xác nhận mật khẩu mới không khớp',
    };
    setErrors(nextErrors);

    if (hasFieldErrors(nextErrors)) {
      return;
    }

    setSubmitting(true);
    setNotice(null);

    try {
      await authApi.resetPassword({
        email: email.trim().toLowerCase(),
        otp,
        mat_khau_moi: password,
        xac_nhan_mat_khau_moi: confirmPassword,
      });
      setStep('done');
    } catch (error) {
      setNotice({ tone: 'error', message: getErrorMessage(error) });
    } finally {
      setSubmitting(false);
    }
  };

  const backToEmail = () => {
    setStep('request');
    setOtp('');
    setPassword('');
    setConfirmPassword('');
    setShowPassword(false);
    setShowConfirmPassword(false);
    setErrors({});
    setNotice(null);
  };

  return (
    <Screen scroll keyboardAvoiding style={styles.screen} contentContainerStyle={styles.content}>
      <StatusBar style="light" />

      <View style={styles.topRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Quay lại"
          hitSlop={12}
          onPress={() => navigation.goBack()}
          style={styles.backButton}
        >
          <Ionicons name="chevron-back" size={24} color={colors.white} />
        </Pressable>
      </View>

      <BrandMark subtitle="Khôi phục quyền truy cập" light />

      <View style={styles.card}>
        {step === 'request' ? (
          <>
            <View style={styles.heading}>
              <View style={styles.iconWrap}>
                <Ionicons name="mail-outline" size={22} color={colors.brand} />
              </View>
              <Text style={styles.title}>Quên mật khẩu?</Text>
              <Text style={styles.subtitle}>
                Nhập email đã đăng ký để nhận mã OTP 6 số. Mã có hiệu lực trong 15 phút.
              </Text>
            </View>

            {notice ? <InlineNotice tone={notice.tone} message={notice.message} /> : null}

            <TextField
              label="Email đã đăng ký"
              placeholder="ban@example.com"
              value={email}
              onChangeText={(value) => {
                setEmail(value);
                setErrors((current) => ({ ...current, email: undefined }));
              }}
              keyboardType="email-address"
              autoCapitalize="none"
              autoComplete="email"
              textContentType="emailAddress"
              error={errors.email}
              testID="forgot-email"
            />

            <Button
              title="Gửi mã OTP"
              loading={submitting}
              onPress={() => {
                void sendOtp();
              }}
              testID="forgot-submit"
            />

            <Text style={styles.helpText}>
              Tài khoản chưa có email hoặc không nhận được mã? Vui lòng liên hệ quản trị viên hoặc
              phòng vé Mikey Bus.
            </Text>
          </>
        ) : null}

        {step === 'reset' ? (
          <>
            <View style={styles.heading}>
              <View style={styles.iconWrap}>
                <Ionicons name="keypad-outline" size={22} color={colors.brand} />
              </View>
              <Text style={styles.title}>Nhập mã OTP</Text>
              <Text style={styles.subtitle}>
                Mã đã được gửi tới <Text style={styles.strongText}>{email.trim()}</Text>. Nhập mã và
                đặt mật khẩu mới để hoàn tất.
              </Text>
            </View>

            {notice ? <InlineNotice tone={notice.tone} message={notice.message} /> : null}

            <TextField
              label="Mã OTP"
              placeholder="Nhập 6 chữ số"
              value={otp}
              onChangeText={(value) => {
                setOtp(value.replace(/\D/g, '').slice(0, 6));
                setErrors((current) => ({ ...current, otp: undefined }));
              }}
              keyboardType="number-pad"
              maxLength={6}
              textContentType="oneTimeCode"
              error={errors.otp}
              testID="reset-otp"
            />

            <View>
              <TextField
                label="Mật khẩu mới"
                placeholder="Tối thiểu 8 ký tự"
                value={password}
                onChangeText={(value) => {
                  setPassword(value);
                  setErrors((current) => ({ ...current, password: undefined }));
                }}
                secureTextEntry={!showPassword}
                autoCapitalize="none"
                autoComplete="new-password"
                textContentType="newPassword"
                error={errors.password}
                testID="reset-password"
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={showPassword ? 'Ẩn mật khẩu mới' : 'Hiện mật khẩu mới'}
                hitSlop={10}
                onPress={() => setShowPassword((value) => !value)}
                style={styles.eyeButton}
                testID="reset-password-toggle"
              >
                <Ionicons
                  name={showPassword ? 'eye-off-outline' : 'eye-outline'}
                  size={20}
                  color={colors.muted}
                />
              </Pressable>
            </View>

            <View>
              <TextField
                label="Xác nhận mật khẩu mới"
                placeholder="Nhập lại mật khẩu mới"
                value={confirmPassword}
                onChangeText={(value) => {
                  setConfirmPassword(value);
                  setErrors((current) => ({ ...current, confirmPassword: undefined }));
                }}
                secureTextEntry={!showConfirmPassword}
                autoCapitalize="none"
                autoComplete="new-password"
                textContentType="newPassword"
                error={errors.confirmPassword}
                testID="reset-confirm-password"
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  showConfirmPassword ? 'Ẩn xác nhận mật khẩu mới' : 'Hiện xác nhận mật khẩu mới'
                }
                hitSlop={10}
                onPress={() => setShowConfirmPassword((value) => !value)}
                style={styles.eyeButton}
                testID="reset-confirm-password-toggle"
              >
                <Ionicons
                  name={showConfirmPassword ? 'eye-off-outline' : 'eye-outline'}
                  size={20}
                  color={colors.muted}
                />
              </Pressable>
            </View>

            <Button
              title="Đặt lại mật khẩu"
              loading={submitting}
              onPress={() => {
                void resetPassword();
              }}
              testID="reset-submit"
            />

            <View style={styles.actionsRow}>
              <Pressable
                accessibilityRole="button"
                disabled={countdown > 0 || resending}
                onPress={() => {
                  void sendOtp(true);
                }}
                style={styles.textButton}
              >
                <Text
                  style={[styles.textButtonLabel, countdown > 0 ? styles.textButtonDisabled : null]}
                >
                  {countdown > 0
                    ? `Gửi lại mã sau ${formatCountdown(countdown)}`
                    : resending
                      ? 'Đang gửi lại...'
                      : 'Gửi lại mã'}
                </Text>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                onPress={backToEmail}
                style={styles.textButton}
                testID="reset-back"
              >
                <Text style={styles.textButtonLabel}>Đổi email</Text>
              </Pressable>
            </View>

            <Text style={styles.helpText}>
              Không nhận được mã? Kiểm tra hộp thư rác hoặc liên hệ quản trị viên/phòng vé.
            </Text>
          </>
        ) : null}

        {step === 'done' ? (
          <View style={styles.doneBlock}>
            <View style={styles.doneIcon}>
              <Ionicons name="checkmark-circle" size={46} color={colors.success} />
            </View>
            <Text style={styles.doneTitle}>Đặt lại mật khẩu thành công</Text>
            <Text style={styles.doneText}>
              Mật khẩu đã được cập nhật và các phiên đăng nhập cũ đã được đăng xuất. Vui lòng đăng
              nhập lại bằng mật khẩu mới.
            </Text>
            <Button
              title="Về đăng nhập"
              onPress={() => navigation.navigate('Login')}
              testID="reset-done"
            />
          </View>
        ) : null}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  screen: {
    backgroundColor: colors.brand,
  },
  content: {
    paddingBottom: spacing.xxl,
    gap: spacing.xl,
  },
  topRow: {
    minHeight: 36,
    justifyContent: 'center',
  },
  backButton: {
    width: 36,
    height: 36,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(255,255,255,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: spacing.lg,
  },
  heading: {
    gap: spacing.xs,
  },
  iconWrap: {
    width: 44,
    height: 44,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.brandSoft,
    marginBottom: spacing.sm,
  },
  title: {
    fontSize: 23,
    fontWeight: '800',
    color: colors.text,
  },
  subtitle: {
    fontSize: 14,
    color: colors.muted,
    lineHeight: 21,
  },
  strongText: {
    color: colors.text,
    fontWeight: '700',
  },
  eyeButton: {
    position: 'absolute',
    right: spacing.md,
    top: 38,
    padding: spacing.xs,
  },
  helpText: {
    fontSize: 12,
    lineHeight: 18,
    color: colors.muted,
    textAlign: 'center',
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  textButton: {
    minHeight: 44,
    justifyContent: 'center',
  },
  textButtonLabel: {
    color: colors.brand,
    fontSize: 13,
    fontWeight: '700',
  },
  textButtonDisabled: {
    color: colors.muted,
  },
  doneBlock: {
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.lg,
  },
  doneIcon: {
    width: 72,
    height: 72,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.successSoft,
  },
  doneTitle: {
    fontSize: 21,
    fontWeight: '800',
    color: colors.text,
    textAlign: 'center',
  },
  doneText: {
    fontSize: 14,
    lineHeight: 21,
    color: colors.muted,
    textAlign: 'center',
  },
});
