import { beforeEach, describe, expect, test, vi } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithProviders } from '@/test/test-utils';
import MobileGate from './MobileGate';
import { detectDevice } from '@/lib/device';
import { APP_STORE_URL, PLAY_STORE_URL } from '@/config/stores';

// Keep the real isExemptPath; only the device answer is controlled per test.
vi.mock('@/lib/device', async (importOriginal) => ({
  ...(await importOriginal()),
  detectDevice: vi.fn(),
}));

const app = <div data-testid="the-app">the app</div>;

describe('MobileGate', () => {
  beforeEach(() => detectDevice.mockReset());

  test('desktop users see the app', () => {
    detectDevice.mockReturnValue({ blocked: false, os: 'other' });
    renderWithProviders(<MobileGate>{app}</MobileGate>, { route: '/chat' });
    expect(screen.getByTestId('the-app')).toBeInTheDocument();
    expect(screen.queryByTestId('install-app')).not.toBeInTheDocument();
  });

  test('an Android phone sees only the Play Store link', () => {
    detectDevice.mockReturnValue({ blocked: true, os: 'android' });
    renderWithProviders(<MobileGate>{app}</MobileGate>, { route: '/chat' });
    expect(screen.queryByTestId('the-app')).not.toBeInTheDocument();
    expect(screen.getByTestId('install-app')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /google play/i })).toHaveAttribute('href', PLAY_STORE_URL);
    expect(screen.queryByRole('link', { name: /app store/i })).not.toBeInTheDocument();
  });

  test('an iPhone or iPad sees only the App Store link', () => {
    detectDevice.mockReturnValue({ blocked: true, os: 'ios' });
    renderWithProviders(<MobileGate>{app}</MobileGate>, { route: '/' });
    expect(screen.getByRole('link', { name: /app store/i })).toHaveAttribute('href', APP_STORE_URL);
    expect(screen.queryByRole('link', { name: /google play/i })).not.toBeInTheDocument();
  });

  test('an unknown touch device sees both links', () => {
    detectDevice.mockReturnValue({ blocked: true, os: 'other' });
    renderWithProviders(<MobileGate>{app}</MobileGate>, { route: '/login' });
    expect(screen.getByRole('link', { name: /google play/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /app store/i })).toBeInTheDocument();
  });

  test.each(['/auth/callback', '/mobile-oauth', '/connectors/oauth-callback', '/payment-success', '/privacy', '/reset-password'])(
    'a blocked device can still open %s',
    (route) => {
      detectDevice.mockReturnValue({ blocked: true, os: 'android' });
      renderWithProviders(<MobileGate>{app}</MobileGate>, { route });
      expect(screen.getByTestId('the-app')).toBeInTheDocument();
    },
  );

  test('the install links open in a new tab safely', () => {
    detectDevice.mockReturnValue({ blocked: true, os: 'android' });
    renderWithProviders(<MobileGate>{app}</MobileGate>, { route: '/' });
    const link = screen.getByRole('link', { name: /google play/i });
    expect(link).toHaveAttribute('rel', expect.stringContaining('noopener'));
  });
});
