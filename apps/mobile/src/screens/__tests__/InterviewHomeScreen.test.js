/**
 * Component tests for InterviewHomeScreen — mirrors WalletScreen.test.js's
 * conventions (RTL + `jest.mock` so no real HTTP call happens), but this
 * screen also reads/writes `interviewSlice` state, so it's wrapped in a
 * real `react-redux` Provider backed by a minimal store containing just
 * that slice (no need to pull in the full app store / native SecureStore
 * dependency chain that `authSlice` carries).
 */
import React from 'react';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react-native';
import * as WebBrowser from 'expo-web-browser';
import InterviewHomeScreen from '../InterviewHomeScreen';
import interviewReducer from '../../store/slices/interviewSlice';
import * as interviewApi from '../../services/interviewApi';
import api from '../../api';
import { CHECKOUT_POLL } from '../../services/razorpayCheckout';

jest.mock('../../services/interviewApi');
jest.mock('../../api', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }));
jest.mock('expo-web-browser', () => ({ openBrowserAsync: jest.fn() }));

function renderWithStore(navigation = { navigate: jest.fn(), toggleDrawer: jest.fn() }) {
  const store = configureStore({ reducer: { interview: interviewReducer } });
  render(
    <Provider store={store}>
      <InterviewHomeScreen navigation={navigation} />
    </Provider>
  );
  return { store, navigation };
}

describe('InterviewHomeScreen', () => {
  const realPoll = { ...CHECKOUT_POLL };

  beforeEach(() => {
    jest.clearAllMocks();
    CHECKOUT_POLL.attempts = 2;
    CHECKOUT_POLL.intervalMs = 0;
    api.get.mockImplementation((path) => {
      if (path === '/payments/fx-rate') return Promise.resolve({ data: { rate: 85 } });
      return Promise.reject(new Error(`unexpected GET ${path}`));
    });
  });

  afterAll(() => Object.assign(CHECKOUT_POLL, realPoll));

  it('shows entitlement (aggregate + per-grant), session history and packs once loaded', async () => {
    interviewApi.getEntitlement.mockResolvedValue({
      sessions_remaining: 2,
      grants: [
        {
          grant_id: 'g1',
          pack_slug: 'starter',
          pack_name: 'Starter Pack',
          sessions_total: 3,
          sessions_remaining: 2,
          config: {
            technical_minutes: 30,
            behavioral_minutes: 0,
            topics: ['hld', 'lld', 'design', 'hr'],
            seniority_levels: ['entry', 'mid'],
            languages: [],
            sub_topics: {},
          },
        },
      ],
    });
    interviewApi.listSessions.mockResolvedValue({
      items: [
        { id: 's1', topic: 'hr', status: 'completed', created_at: '2026-01-01T00:00:00Z', final_report_id: 'r1' },
      ],
    });
    interviewApi.listInterviewPacks.mockResolvedValue({
      items: [{ slug: 'starter', name: 'Starter Pack', price: 19, sessions_included: 3, is_popular: false }],
    });

    renderWithStore();

    await waitFor(() => expect(screen.getByText('2')).toBeTruthy());
    expect(screen.getByText('Starter Pack: 2 of 3 left')).toBeTruthy();
    expect(screen.getByText('hr')).toBeTruthy();
    expect(screen.getAllByText('Starter Pack').length).toBeGreaterThan(0);
  });

  it('shows an empty state when there is no session history', async () => {
    interviewApi.getEntitlement.mockResolvedValue({ sessions_remaining: 0, grants: [] });
    interviewApi.listSessions.mockResolvedValue({ items: [] });
    interviewApi.listInterviewPacks.mockResolvedValue({ items: [] });

    renderWithStore();

    await waitFor(() => expect(screen.getByText('No interviews yet.')).toBeTruthy());
  });

  it('navigates to InterviewSetup when starting a new interview with sessions remaining', async () => {
    interviewApi.getEntitlement.mockResolvedValue({
      sessions_remaining: 3,
      grants: [
        {
          grant_id: 'g1',
          pack_slug: 'prep',
          pack_name: 'Interview Prep Pack',
          sessions_total: 3,
          sessions_remaining: 3,
          config: {
            technical_minutes: 45,
            behavioral_minutes: 15,
            topics: ['dsa', 'hld', 'lld', 'design', 'hr'],
            seniority_levels: ['entry', 'mid', 'senior'],
            languages: ['python'],
            sub_topics: {},
          },
        },
      ],
    });
    interviewApi.listSessions.mockResolvedValue({ items: [] });
    interviewApi.listInterviewPacks.mockResolvedValue({ items: [] });

    const { navigation } = renderWithStore();

    await waitFor(() => expect(screen.getByTestId('interview-start-btn')).toBeTruthy());
    fireEvent.press(screen.getByTestId('interview-start-btn'));

    expect(navigation.navigate).toHaveBeenCalledWith('InterviewSetup');
  });

  describe('buying an interview pack (Razorpay hosted link)', () => {
    const pack = { slug: 'starter', name: 'Starter Pack', price: 19, sessions_included: 3, is_popular: true };

    function mockCatalog() {
      interviewApi.getEntitlement.mockResolvedValue({ sessions_remaining: 0, grants: [] });
      interviewApi.listSessions.mockResolvedValue({ items: [] });
      interviewApi.listInterviewPacks.mockResolvedValue({ items: [pack] });
    }

    function mockPayment(status) {
      api.post.mockResolvedValue({ data: { short_url: 'https://rzp.io/i/int', payment_link_id: 'plink_int', credits: 3 } });
      api.get.mockImplementation((path) => {
        if (path === '/payments/fx-rate') return Promise.resolve({ data: { rate: 85 } });
        if (path === '/payments/razorpay/link-status/plink_int') return Promise.resolve({ data: status });
        return Promise.reject(new Error(`unexpected GET ${path}`));
      });
      WebBrowser.openBrowserAsync.mockResolvedValue({ type: 'cancel' });
    }

    it('shows the INR equivalent next to the USD price', async () => {
      mockCatalog();
      renderWithStore();

      await waitFor(() => expect(screen.getByText('$19.00')).toBeTruthy());
      // ceil(19 * 85 / 100) * 100
      await waitFor(() => expect(screen.getByText('₹1,700')).toBeTruthy());
    });

    it('orders with pack_kind "interview_sessions", confirms the link and reloads the entitlement', async () => {
      mockCatalog();
      mockPayment({ status: 'paid', credits: 3, balance: null });
      renderWithStore();
      await waitFor(() => expect(screen.getByTestId('buy-pack-starter')).toBeTruthy());
      interviewApi.getEntitlement.mockResolvedValue({ sessions_remaining: 3, grants: [] });

      await act(async () => { fireEvent.press(screen.getByTestId('buy-pack-starter')); });

      await waitFor(() => expect(screen.getByTestId('payment-status-paid')).toBeTruthy());
      expect(api.post).toHaveBeenCalledWith('/payments/razorpay/order', {
        pack_slug: 'starter',
        pack_kind: 'interview_sessions',
      });
      expect(WebBrowser.openBrowserAsync).toHaveBeenCalledWith('https://rzp.io/i/int', expect.any(Object));
      expect(screen.getByText('3 mock interview sessions added to your account.')).toBeTruthy();
      // Interview packs do not touch the credit wallet.
      expect(api.get).not.toHaveBeenCalledWith('/wallet/');
      expect(interviewApi.getEntitlement).toHaveBeenCalledTimes(2);
      await waitFor(() => expect(screen.getByText('3')).toBeTruthy());
    });

    it('shows pending when the payment is not confirmed, and failed when the checkout was cancelled', async () => {
      mockCatalog();
      mockPayment({ status: 'created', credits: 3 });
      renderWithStore();
      await waitFor(() => expect(screen.getByTestId('buy-pack-starter')).toBeTruthy());

      await act(async () => { fireEvent.press(screen.getByTestId('buy-pack-starter')); });
      await waitFor(() => expect(screen.getByTestId('payment-status-pending')).toBeTruthy());
      expect(interviewApi.getEntitlement).toHaveBeenCalledTimes(1);
      fireEvent.press(screen.getByTestId('payment-status-close'));

      mockPayment({ status: 'cancelled' });
      await act(async () => { fireEvent.press(screen.getByTestId('buy-pack-starter')); });
      await waitFor(() => expect(screen.getByTestId('payment-status-failed')).toBeTruthy());
    });
  });

  it('resumes an in-progress session from the history list', async () => {
    interviewApi.getEntitlement.mockResolvedValue({ sessions_remaining: 1, grants: [] });
    interviewApi.listSessions.mockResolvedValue({
      items: [{ id: 's9', topic: 'hld', status: 'technical_in_progress', created_at: '2026-01-01T00:00:00Z' }],
    });
    interviewApi.listInterviewPacks.mockResolvedValue({ items: null });

    const { navigation } = renderWithStore();

    await waitFor(() => expect(screen.getByText('hld')).toBeTruthy());
    fireEvent.press(screen.getByText('hld'));

    expect(navigation.navigate).toHaveBeenCalledWith('InterviewSession', { sessionId: 's9' });
  });
});
