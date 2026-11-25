import { QueryClientProvider } from '@tanstack/react-query';
import { App as AntdApp, ConfigProvider } from 'antd';
import viVN from 'antd/locale/vi_VN';
import { type ReactNode, useEffect, useState } from 'react';
import { BrowserRouter } from 'react-router-dom';
import { FullPageLoading } from '@/components/feedback/FullPageLoading';
import { useAuthStore } from '@/features/auth/auth.store';
import { createQueryClient } from './query-client';

interface AppProvidersProps {
  children: ReactNode;
}

function AuthGate({ children }: AppProvidersProps) {
  const status = useAuthStore((state) => state.status);
  const bootstrap = useAuthStore((state) => state.bootstrap);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  if (status === 'bootstrapping') {
    return <FullPageLoading />;
  }

  return <>{children}</>;
}

export function AppProviders({ children }: AppProvidersProps) {
  const [queryClient] = useState(createQueryClient);

  return (
    <QueryClientProvider client={queryClient}>
      <ConfigProvider
        locale={viVN}
        theme={{
          token: {
            colorPrimary: '#f26522',
            colorLink: '#f26522',
            colorText: '#101828',
            colorTextSecondary: '#344054',
            colorTextTertiary: '#475467',
            colorTextDescription: '#475467',
            colorTextPlaceholder: '#667085',
            colorBorder: '#d0d5dd',
            colorBorderSecondary: '#e4e7ec',
            borderRadius: 8,
            fontFamily: "'Inter', 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif",
          },
          components: {
            Layout: {
              headerBg: '#ffffff',
              siderBg: '#111827',
            },
            Menu: {
              darkItemBg: '#111827',
              darkItemSelectedBg: '#f26522',
            },
            Table: {
              headerColor: '#101828',
              headerBg: '#f2f4f7',
              borderColor: '#e4e7ec',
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
        <AntdApp>
          <BrowserRouter>
            <AuthGate>{children}</AuthGate>
          </BrowserRouter>
        </AntdApp>
      </ConfigProvider>
    </QueryClientProvider>
  );
}
