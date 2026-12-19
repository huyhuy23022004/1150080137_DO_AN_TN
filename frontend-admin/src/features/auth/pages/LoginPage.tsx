import { LockOutlined, PhoneOutlined } from '@ant-design/icons';
import { App, Button, Card, Form, Input, Typography } from 'antd';
import { useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { sessionSignal } from '@/api/session';
import { useAuthStore } from '@/features/auth/auth.store';
import { getLandingPath } from '@/lib/roles';
import type { LoginInput } from '@/types/auth';

interface LoginLocationState {
  from?: {
    pathname?: string;
  };
}

export function LoginPage() {
  const { message } = App.useApp();
  const navigate = useNavigate();
  const location = useLocation();
  const status = useAuthStore((state) => state.status);
  const user = useAuthStore((state) => state.user);
  const login = useAuthStore((state) => state.login);
  const [submitting, setSubmitting] = useState(false);

  const state = location.state as LoginLocationState | null;
  const redirectPath = state?.from?.pathname;

  if (status === 'authenticated' && user) {
    return <Navigate to={redirectPath ?? getLandingPath(user.ten_vai_tro)} replace />;
  }

  async function handleSubmit(values: LoginInput): Promise<void> {
    const session = sessionSignal();
    setSubmitting(true);

    try {
      // Sau khi đổi phiên, cây mới điều hướng bằng Navigate ở trên.
      await login(values);
    } catch (error) {
      if (session.aborted) return;
      message.error(
        error instanceof Error ? error.message : 'Đăng nhập thất bại, vui lòng thử lại',
      );
    } finally {
      if (!session.aborted) setSubmitting(false);
    }
  }

  return (
    <div className="login-page">
      <Card className="login-card" styles={{ body: { padding: 32 } }}>
        <div className="login-brand">
          <span className="brand-mark" aria-hidden="true">M</span>
          <strong>Mikey Bus Admin</strong>
        </div>

        <Typography.Title level={2}>Đăng nhập</Typography.Title>
        <Typography.Paragraph type="secondary">Dùng tài khoản nhân sự của bạn.</Typography.Paragraph>

        <Form<LoginInput> layout="vertical" onFinish={handleSubmit} requiredMark={false}>
          <Form.Item
            name="so_dien_thoai"
            label="Số điện thoại"
            rules={[{ required: true, message: 'Vui lòng nhập số điện thoại' }]}
          >
            <Input
              size="large"
              prefix={<PhoneOutlined />}
              placeholder="0901234567"
              autoComplete="username"
            />
          </Form.Item>

          <Form.Item
            name="mat_khau"
            label="Mật khẩu"
            rules={[{ required: true, message: 'Vui lòng nhập mật khẩu' }]}
          >
            <Input.Password
              size="large"
              prefix={<LockOutlined />}
              placeholder="Nhập mật khẩu"
              autoComplete="current-password"
            />
          </Form.Item>

          <div style={{ textAlign: 'right', marginTop: -8, marginBottom: 8 }}>
            <Button type="link" size="small" onClick={() => navigate('/forgot-password')}>
              Quên mật khẩu?
            </Button>
          </div>

          <Form.Item style={{ marginBottom: 8 }}>
            <Button type="primary" htmlType="submit" size="large" block loading={submitting}>
              Đăng nhập
            </Button>
          </Form.Item>
        </Form>

      </Card>
    </div>
  );
}

