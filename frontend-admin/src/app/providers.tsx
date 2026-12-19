import { QueryClientProvider } from '@tanstack/react-query';
import { App as AntdApp, ConfigProvider } from 'antd';
import viVN from 'antd/locale/vi_VN';
import { type ReactNode, type MutableRefObject, useEffect, useRef, useState } from 'react';
import { BrowserRouter } from 'react-router-dom';
import { type AuthStatus, useAuthStore } from '@/features/auth/auth.store';
import { disconnectSocket } from '@/lib/socket';
import { createQueryClient } from './query-client';

interface AppProvidersProps {
  children: ReactNode;
}

export function AppProviders({ children }: AppProvidersProps) {
  const bootstrap = useAuthStore((state) => state.bootstrap);
  const generation = useAuthStore((state) => state.generation);
  const previous = useRef<AuthStatus>('bootstrapping');

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  return (
    <BrowserRouter>
      <SessionProviders key={generation}>
        {children}
        <SessionNotice previous={previous} />
      </SessionProviders>
    </BrowserRouter>
  );
}

function SessionNotice({ previous }: { previous: MutableRefObject<AuthStatus> }) {
  const { message } = AntdApp.useApp();
  const status = useAuthStore(state => state.status);
  useEffect(() => {
    if (previous.current === 'guest' && status === 'authenticated') {
      message.success('Đăng nhập thành công');
    }
    previous.current = status;
  }, [message, previous, status]);
  return null;
}

// Đặt sau các trang để quầy có thể nhả đúng lượt giữ trên socket cũ trước khi ngắt.
function SessionCleanup({ client }: { client: ReturnType<typeof createQueryClient> }) {
  useEffect(() => () => {
    client.clear();
    disconnectSocket();
  }, [client]);
  return null;
}

function SessionProviders({ children }: AppProvidersProps) {
  const [queryClient] = useState(createQueryClient);

  return (
    <QueryClientProvider client={queryClient}>
      <ConfigProvider
        locale={viVN}
        theme={{
          token: {
            colorPrimary: '#c2410c',
            colorPrimaryHover: '#a6380a',
            colorLink: '#b23c0b',
            colorText: '#142b43',
            colorTextHeading: '#142b43',
            colorBgLayout: '#f5f7fa',
            colorSuccess: '#067647',
            colorWarning: '#a45809',
            colorError: '#b42318',
            colorTextSecondary: '#344054',
            colorTextTertiary: '#475467',
            colorTextDescription: '#475467',
            colorTextPlaceholder: '#667085',
            colorBorder: '#d0d5dd',
            colorBorderSecondary: '#dde4ec',
            controlHeight: 36,
            borderRadius: 8,
            borderRadiusLG: 12,
            fontFamily: "system-ui, 'Segoe UI', Roboto, Arial, sans-serif",
            fontSize: 16,
            fontSizeSM: 14,
            fontSizeLG: 18,
            fontSizeHeading1: 28,
            fontSizeHeading2: 26,
            fontSizeHeading3: 24,
            fontSizeHeading4: 22,
            fontSizeHeading5: 22,
            colorTextDisabled: '#586578',
            controlHeightSM: 32,
            controlHeightLG: 46,
          },
          components: {
            Button: {
              contentFontSize: 16,
              contentFontSizeSM: 16,
              contentFontSizeLG: 18,
              fontWeight: 600,
            },
            Modal: { titleFontSize: 22 },
            Layout: {
              headerBg: '#ffffff',
              siderBg: '#142b43',
            },
            Menu: {
              darkItemBg: '#142b43',
              darkItemSelectedBg: '#c2410c',
              darkItemColor: '#e2e9f1',
              itemMarginInline: 10,
              iconSize: 17,
            },
            Table: {
              headerColor: '#344b63',
              headerBg: '#f1f5f9',
              borderColor: '#dde4ec',
              cellFontSize: 16,
              cellFontSizeMD: 16,
              cellFontSizeSM: 16,
              cellPaddingInline: 12,
              cellPaddingBlock: 12,
            },
            Card: {
              headerHeight: 52,
              bodyPadding: 18,
              headerFontSize: 22,
              headerFontSizeSM: 22,
            },
            Form: {
              labelColor: '#1d2939',
            },
            Statistic: {
              titleFontSize: 14,
            },
          },
        }}
      >
        <AntdApp>{children}</AntdApp>
        <SessionCleanup client={queryClient} />
      </ConfigProvider>
    </QueryClientProvider>
  );
}

