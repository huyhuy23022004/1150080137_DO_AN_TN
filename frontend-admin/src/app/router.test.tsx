import { screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../tests/test-utils';
import { AppRouter } from './router';

vi.mock('@/features/landing/pages/LandingPage', () => ({
  LandingPage: () => <div>Public Landing Page</div>,
}));

describe('AppRouter public landing route', () => {
  it('renders the landing page at / without an auth guard redirect', async () => {
    renderWithProviders(
      <MemoryRouter initialEntries={['/']}>
        <AppRouter />
      </MemoryRouter>,
    );

    expect(await screen.findByText('Public Landing Page')).toBeInTheDocument();
    expect(screen.queryByText('Đăng nhập nhân sự')).not.toBeInTheDocument();
  });
});
