import {
  ArrowLeftOutlined,
  CheckCircleFilled,
  LockOutlined,
  MailOutlined,
  SafetyCertificateOutlined,
} from '@ant-design/icons';
import { App, Button, Card, Form, Input, Result, Space, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { authApi } from '@/api/endpoints/auth';
import type { ResetPasswordInput } from '@/types/auth';

type Phase = 'request' | 'reset' | 'done';

interface EmailValues {
  email: string;
}

interface ResetValues {
  otp: string;
  mat_khau_moi: string;
  xac_nhan_mat_khau_moi: string;
}

const RESEND_SECONDS = 60;

function formatCountdown(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Có lỗi xảy ra, vui lòng thử lại';
}

export function ForgotPasswordPage() {
  const { message } = App.useApp();
  const navigate = useNavigate();
  const [phase, setPhase] = useState<Phase>('request');
  const [email, setEmail] = useState('');
  const [countdown, setCountdown] = useState(0);
  const [sending, setSending] = useState(false);
  const [resending, setResending] = useState(false);
  const [resetting, setResetting] = useState(false);

  useEffect(() => {
    if (countdown <= 0) {
      return;
    }

    const timer = window.setInterval(() => {
      setCountdown((value) => Math.max(0, value - 1));
    }, 1_000);

    return () => {
      window.clearInterval(timer);
    };
  }, [countdown]);

  async function requestOtp(values: EmailValues): Promise<void> {
    setSending(true);

    try {
      const normalizedEmail = values.email.trim().toLowerCase();
      const responseMessage = await authApi.forgotPassword({ email: normalizedEmail });
      setEmail(normalizedEmail);
      setPhase('reset');
      setCountdown(RESEND_SECONDS);
      message.success(responseMessage);
    } catch (error) {
      message.error(errorMessage(error));
    } finally {
      setSending(false);
    }
  }

  async function resendOtp(): Promise<void> {
    setResending(true);

    try {
      const responseMessage = await authApi.forgotPassword({ email });
      setCountdown(RESEND_SECONDS);
      message.success(responseMessage);
    } catch (error) {
      message.error(errorMessage(error));
    } finally {
      setResending(false);
    }
  }

  async function resetPassword(values: ResetValues): Promise<void> {
    setResetting(true);

    try {
      const input: ResetPasswordInput = {
        email,
        otp: values.otp,
        mat_khau_moi: values.mat_khau_moi,
        xac_nhan_mat_khau_moi: values.xac_nhan_mat_khau_moi,
      };
      const responseMessage = await authApi.resetPassword(input);
      message.success(responseMessage);
      setPhase('done');
    } catch (error) {
      message.error(errorMessage(error));
    } finally {
      setResetting(false);
    }
  }

  function backToEmail(): void {
    setPhase('request');
    setCountdown(0);
  }

  return (
    <div className="login-page">
      <Card className="login-card" styles={{ body: { padding: 32 } }}>
        <div className="brand-block" style={{ marginBottom: 20 }}>
          <span className="brand-mark" style={{ width: 48, height: 48, fontSize: 24 }}>
            M
          </span>
          <div>
            <Typography.Title level={4} style={{ margin: 0 }}>
              Mikey Bus Admin
            </Typography.Title>
            <Typography.Text type="secondary">Khôi phục tài khoản quản trị</Typography.Text>
          </div>
        </div>

        {phase === 'request' ? (
          <>
            <Typography.Title level={3} style={{ marginBottom: 8 }}>
              Quên mật khẩu?
            </Typography.Title>
            <Typography.Paragraph type="secondary" style={{ marginBottom: 20 }}>
              Nhập email đã đăng ký để nhận mã OTP 6 số. Mã có hiệu lực trong 15 phút.
            </Typography.Paragraph>

            <Form<EmailValues>
              layout="vertical"
              requiredMark={false}
              onFinish={(values) => {
                void requestOtp(values);
              }}
            >
              <Form.Item
                name="email"
                label="Email đã đăng ký"
                rules={[
                  { required: true, whitespace: true, message: 'Vui lòng nhập email' },
                  { type: 'email', message: 'Email không hợp lệ' },
                ]}
              >
                <Input
                  size="large"
                  prefix={<MailOutlined />}
                  placeholder="ban@example.com"
                  autoComplete="email"
                />
              </Form.Item>

              <Button type="primary" htmlType="submit" size="large" block loading={sending}>
                Gửi mã OTP
              </Button>
            </Form>

            <Typography.Paragraph
              type="secondary"
              style={{ marginTop: 16, marginBottom: 0, fontSize: 15 }}
            >
              Tài khoản chưa có email hoặc không nhận được mã? Vui lòng liên hệ quản trị viên hoặc
              phòng vé Mikey Bus.
            </Typography.Paragraph>
          </>
        ) : null}

        {phase === 'reset' ? (
          <>
            <Typography.Title level={3} style={{ marginBottom: 8 }}>
              Nhập mã OTP
            </Typography.Title>
            <Typography.Paragraph type="secondary" style={{ marginBottom: 20 }}>
              Mã đã được gửi tới <Typography.Text strong>{email}</Typography.Text>. Nhập mã và đặt
              mật khẩu mới để hoàn tất.
            </Typography.Paragraph>

            <Form<ResetValues>
              layout="vertical"
              requiredMark={false}
              onFinish={(values) => {
                void resetPassword(values);
              }}
            >
              <Form.Item
                name="otp"
                label="Mã OTP"
                normalize={(value: string) => value.replace(/\D/g, '').slice(0, 6)}
                rules={[
                  { required: true, message: 'Vui lòng nhập mã OTP' },
                  { pattern: /^\d{6}$/, message: 'Mã OTP phải gồm đúng 6 chữ số' },
                ]}
              >
                <Input
                  size="large"
                  prefix={<SafetyCertificateOutlined />}
                  placeholder="Nhập 6 chữ số"
                  inputMode="numeric"
                  maxLength={6}
                  autoComplete="one-time-code"
                />
              </Form.Item>

              <Form.Item
                name="mat_khau_moi"
                label="Mật khẩu mới"
                rules={[
                  { required: true, message: 'Vui lòng nhập mật khẩu mới' },
                  { min: 8, message: 'Mật khẩu phải có ít nhất 8 ký tự' },
                  { max: 72, message: 'Mật khẩu không được vượt quá 72 ký tự' },
                ]}
              >
                <Input.Password
                  size="large"
                  prefix={<LockOutlined />}
                  placeholder="Tối thiểu 8 ký tự"
                  autoComplete="new-password"
                />
              </Form.Item>

              <Form.Item
                name="xac_nhan_mat_khau_moi"
                label="Xác nhận mật khẩu mới"
                dependencies={['mat_khau_moi']}
                rules={[
                  { required: true, message: 'Vui lòng xác nhận mật khẩu mới' },
                  ({ getFieldValue }) => ({
                    validator(_rule, value: string) {
                      if (!value || getFieldValue('mat_khau_moi') === value) {
                        return Promise.resolve();
                      }

                      return Promise.reject(new Error('Xác nhận mật khẩu mới không khớp'));
                    },
                  }),
                ]}
              >
                <Input.Password
                  size="large"
                  prefix={<LockOutlined />}
                  placeholder="Nhập lại mật khẩu mới"
                  autoComplete="new-password"
                />
              </Form.Item>

              <Button type="primary" htmlType="submit" size="large" block loading={resetting}>
                Đặt lại mật khẩu
              </Button>
            </Form>

            <Space style={{ width: '100%', justifyContent: 'space-between', marginTop: 8 }} wrap>
              <Button
                type="link"
                size="small"
                style={{ padding: 0 }}
                disabled={countdown > 0 || resending}
                loading={resending}
                onClick={() => {
                  void resendOtp();
                }}
              >
                {countdown > 0 ? `Gửi lại mã sau ${formatCountdown(countdown)}` : 'Gửi lại mã'}
              </Button>
              <Button type="link" size="small" style={{ padding: 0 }} onClick={backToEmail}>
                Đổi email
              </Button>
            </Space>

            <Typography.Paragraph
              type="secondary"
              style={{ marginTop: 8, marginBottom: 0, fontSize: 15 }}
            >
              Không nhận được mã? Kiểm tra hộp thư rác hoặc liên hệ quản trị viên/phòng vé.
            </Typography.Paragraph>
          </>
        ) : null}

        {phase === 'done' ? (
          <Result
            status="success"
            icon={<CheckCircleFilled style={{ color: '#067647' }} />}
            title="Đặt lại mật khẩu thành công"
            subTitle="Mật khẩu đã được cập nhật và các phiên đăng nhập cũ đã được đăng xuất."
            extra={
              <Button type="primary" size="large" onClick={() => navigate('/login')}>
                Về đăng nhập
              </Button>
            }
          />
        ) : null}

        {phase !== 'done' ? (
          <Button
            type="link"
            icon={<ArrowLeftOutlined />}
            style={{ padding: 0, marginTop: 16 }}
            onClick={() => navigate('/login')}
          >
            Quay lại đăng nhập
          </Button>
        ) : null}
      </Card>
    </div>
  );
}

