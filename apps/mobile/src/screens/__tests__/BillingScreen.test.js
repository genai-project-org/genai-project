/**
 * BillingScreen in BOTH payment modes (src/config/payments.js):
 *  - 'razorpay': packs and pay-as-you-go go through the hosted Razorpay link on
 *    every platform, and the native store module is never touched.
 *  - 'native': credit packs go through the store bridge (src/services/iap.js).
 *
 * `api`, expo-web-browser, the store bridge and RevenueCat are mocked: no
 * network, no browser, no StoreKit / Play Billing.
 */
import React from 'react';
import { Platform } from 'react-native';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react-native';
import * as WebBrowser from 'expo-web-browser';
import BillingScreen from '../BillingScreen';
import uiReducer from '../../store/slices/uiSlice';
import api from '../../api';
import * as iap from '../../services/iap';
import * as revenuecat from '../../services/revenuecat';
import * as payments from '../../config/payments';
import { CHECKOUT_POLL } from '../../services/razorpayCheckout';

jest.mock('../../api', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }));
jest.mock('expo-web-browser', () => ({ openBrowserAsync: jest.fn() }));
jest.mock('../../services/iap', () => ({
  isIapAvailable: jest.fn(),
  initIap: jest.fn(),
  loadProducts: jest.fn(),
  purchaseProduct: jest.fn(),
  endIap: jest.fn(),
}));
jest.mock('../../services/revenuecat', () => ({ initRevenueCat: jest.fn() }));
jest.mock('../../config/payments', () => {
  const actual = jest.requireActual('../../config/payments');
  return {
    __esModule: true,
    ...actual,
    usesNativeStore: jest.fn(() => false),
    paymentProviderNote: jest.fn(() => actual.paymentProviderNote()),
  };
});

const PRICING = {
  fx_rate: 85,
  inr_round_step: 50,
  credits_per_usd: 100,
  payg: {
    min_usd: 20,
    max_usd: 2000,
    step_usd: 1,
    credits_per_usd: 100,
    presets: [{ usd: 20, credits: 2000 }, { usd: 50, credits: 5000 }],
  },
  packs: [
    { slug: 'surge', name: 'Surge', price_usd: 25, price_inr: 2150, credits: 2500, bonus_credits: 250, is_popular: true, kind: 'general', product_id: 'iema.pack.surge', highlights: [{ service_key: 'chat', units: 500, description: 'Chat messages' }] },
    { slug: 'coder', name: 'Coder', price_usd: 40, credits: 4000, bonus_credits: 0, kind: 'specialised', product_id: 'iema.pack.coder' },
  ],
  store_products: [{ product_id: 'iema.pack.surge' }, { product_id: 'iema.pack.coder' }],
};

function mockApi({ pricing = PRICING, status = { status: 'paid', credits: 2750, balance: 3000 } } = {}) {
  api.get.mockImplementation((path) => {
    if (path === '/pricing') return pricing instanceof Error ? Promise.reject(pricing) : Promise.resolve({ data: pricing });
    if (path.startsWith('/payments/razorpay/link-status/')) return Promise.resolve({ data: status });
    if (path === '/wallet/') return Promise.resolve({ data: { total: 4321 } });
    return Promise.reject(new Error(`unexpected GET ${path}`));
  });
  api.post.mockResolvedValue({ data: { short_url: 'https://rzp.io/i/abc', payment_link_id: 'plink_1', credits: 2750 } });
}

function renderBilling() {
  const store = configureStore({
    reducer: { ui: uiReducer, auth: () => ({ user: { id: 'user-1' } }) },
  });
  const navigation = { navigate: jest.fn(), toggleDrawer: jest.fn() };
  render(
    <Provider store={store}>
      <BillingScreen navigation={navigation} />
    </Provider>
  );
  return { store, navigation };
}

const realPoll = { ...CHECKOUT_POLL };
const realOS = Platform.OS;

beforeEach(() => {
  jest.clearAllMocks();
  CHECKOUT_POLL.attempts = 2;
  CHECKOUT_POLL.intervalMs = 0;
  Platform.OS = 'ios';
  payments.usesNativeStore.mockReturnValue(false);
  WebBrowser.openBrowserAsync.mockResolvedValue({ type: 'cancel' });
  mockApi();
});

afterAll(() => {
  Object.assign(CHECKOUT_POLL, realPoll);
  Platform.OS = realOS;
});

describe('BillingScreen: razorpay mode', () => {
  it('renders packs and pay-as-you-go from /pricing on iOS without touching the native store', async () => {
    renderBilling();

    await waitFor(() => expect(screen.getByTestId('billing-payg')).toBeTruthy());
    // Pack price in USD with the INR equivalent, credits and bonus.
    expect(screen.getByText('$25')).toBeTruthy();
    expect(screen.getByText('₹2,150')).toBeTruthy();
    expect(screen.getByText(/2,500 credits/)).toBeTruthy();
    expect(screen.getByText(/\+ 250 bonus/)).toBeTruthy();
    // A pack without price_inr derives it from fx_rate and the rounding step: 40 * 85 = 3400.
    expect(screen.getByText('₹3,400')).toBeTruthy();
    expect(screen.getByText('Specialised packs')).toBeTruthy();
    // Pay-as-you-go: minimum, presets, credits and INR for the default preset ($20).
    expect(screen.getByText(/Minimum \$20\./)).toBeTruthy();
    expect(screen.getByTestId('payg-preset-20')).toBeTruthy();
    expect(screen.getByTestId('payg-preset-50')).toBeTruthy();
    expect(screen.getByTestId('payg-credits')).toHaveTextContent(/2,000 credits/);
    expect(screen.getByTestId('payg-summary')).toHaveTextContent('$20 · ₹1,700 at checkout');
    // Copy is about Razorpay, not the stores.
    expect(screen.getByTestId('billing-provider-note')).toHaveTextContent(/Razorpay/);
    expect(screen.queryByText(/App Store|Google Play|Apple/)).toBeNull();

    // The native store is not initialised at all.
    expect(iap.isIapAvailable).not.toHaveBeenCalled();
    expect(iap.initIap).not.toHaveBeenCalled();
    expect(iap.loadProducts).not.toHaveBeenCalled();
    expect(revenuecat.initRevenueCat).not.toHaveBeenCalled();
  });

  it('buys a pack through the hosted link, confirms it and refreshes the wallet balance', async () => {
    const { store, navigation } = renderBilling();
    await waitFor(() => expect(screen.getByTestId('billing-buy-surge')).toBeTruthy());

    await act(async () => { fireEvent.press(screen.getByTestId('billing-buy-surge')); });

    await waitFor(() => expect(screen.getByTestId('payment-status-paid')).toBeTruthy());
    expect(api.post).toHaveBeenCalledWith('/payments/razorpay/order', { pack_slug: 'surge' });
    expect(WebBrowser.openBrowserAsync).toHaveBeenCalledWith('https://rzp.io/i/abc', expect.any(Object));
    expect(api.get).toHaveBeenCalledWith('/payments/razorpay/link-status/plink_1');
    expect(screen.getByText('2,750 credits added to your wallet.')).toBeTruthy();
    expect(store.getState().ui.walletBalance).toBe(3000);
    expect(iap.purchaseProduct).not.toHaveBeenCalled();

    fireEvent.press(screen.getByTestId('payment-status-wallet'));
    expect(navigation.navigate).toHaveBeenCalledWith('Wallet');
  });

  it('falls back to GET /wallet/ for the balance when the status call does not carry one', async () => {
    mockApi({ status: { status: 'paid', credits: 2750, balance: null } });
    const { store } = renderBilling();
    await waitFor(() => expect(screen.getByTestId('billing-buy-surge')).toBeTruthy());

    await act(async () => { fireEvent.press(screen.getByTestId('billing-buy-surge')); });

    await waitFor(() => expect(screen.getByTestId('payment-status-paid')).toBeTruthy());
    expect(store.getState().ui.walletBalance).toBe(4321);
  });

  it('pay-as-you-go: enforces the minimum, then posts the custom amount', async () => {
    renderBilling();
    await waitFor(() => expect(screen.getByTestId('payg-amount')).toBeTruthy());

    fireEvent.changeText(screen.getByTestId('payg-amount'), '5');
    expect(screen.getByTestId('payg-hint')).toHaveTextContent('Minimum recharge is $20');
    fireEvent.press(screen.getByTestId('payg-pay-btn'));
    expect(api.post).not.toHaveBeenCalled();

    fireEvent.changeText(screen.getByTestId('payg-amount'), '5000');
    expect(screen.getByTestId('payg-hint')).toHaveTextContent('Maximum recharge is $2,000');

    fireEvent.changeText(screen.getByTestId('payg-amount'), '35.5');
    expect(screen.getByTestId('payg-credits')).toHaveTextContent(/3,550 credits/);
    await act(async () => { fireEvent.press(screen.getByTestId('payg-pay-btn')); });

    await waitFor(() => expect(screen.getByTestId('payment-status-paid')).toBeTruthy());
    expect(api.post).toHaveBeenCalledWith('/payments/razorpay/payg', { amount_usd: 35.5 });
  });

  it('shows a pending state with "Check again" when the payment is not confirmed yet', async () => {
    mockApi({ status: { status: 'created', credits: 2750, balance: null } });
    const { store } = renderBilling();
    await waitFor(() => expect(screen.getByTestId('billing-buy-surge')).toBeTruthy());

    await act(async () => { fireEvent.press(screen.getByTestId('billing-buy-surge')); });
    await waitFor(() => expect(screen.getByTestId('payment-status-pending')).toBeTruthy());
    expect(store.getState().ui.walletBalance).toBeNull();

    // The payment lands a moment later.
    mockApi({ status: { status: 'paid', credits: 2750, balance: 2750 } });
    await act(async () => { fireEvent.press(screen.getByTestId('payment-status-recheck')); });

    await waitFor(() => expect(screen.getByTestId('payment-status-paid')).toBeTruthy());
    expect(store.getState().ui.walletBalance).toBe(2750);
  });

  it('shows a failed state for a cancelled checkout and an error state when the link cannot be created', async () => {
    mockApi({ status: { status: 'cancelled' } });
    renderBilling();
    await waitFor(() => expect(screen.getByTestId('billing-buy-surge')).toBeTruthy());

    await act(async () => { fireEvent.press(screen.getByTestId('billing-buy-surge')); });
    await waitFor(() => expect(screen.getByTestId('payment-status-failed')).toBeTruthy());
    fireEvent.press(screen.getByTestId('payment-status-close'));
    expect(screen.queryByTestId('payment-status-failed')).toBeNull();

    api.post.mockRejectedValue({ response: { status: 501, data: { detail: 'Razorpay not configured' } } });
    await act(async () => { fireEvent.press(screen.getByTestId('billing-buy-surge')); });
    await waitFor(() => expect(screen.getByTestId('payment-status-error')).toBeTruthy());
    expect(screen.getByText('Razorpay not configured')).toBeTruthy();
    expect(WebBrowser.openBrowserAsync).toHaveBeenCalledTimes(1);
  });

  it('shows an error state with retry when /pricing fails or is malformed', async () => {
    mockApi({ pricing: { packs: 'nope' } });
    renderBilling();

    await waitFor(() => expect(screen.getByTestId('billing-error')).toBeTruthy());
    expect(screen.queryByTestId('billing-payg')).toBeNull();

    mockApi();
    await act(async () => { fireEvent.press(screen.getByTestId('billing-retry')); });
    await waitFor(() => expect(screen.getByTestId('billing-payg')).toBeTruthy());
  });

  it('does not crash on packs with missing fields', async () => {
    mockApi({ pricing: { ...PRICING, fx_rate: null, payg: { min_usd: 20 }, packs: [{ slug: 'odd', name: 'Odd' }, null, { name: 'no slug' }] } });
    renderBilling();

    await waitFor(() => expect(screen.getByTestId('billing-pack-odd')).toBeTruthy());
    expect(screen.getByTestId('billing-payg')).toBeTruthy();
  });
});

describe('BillingScreen: native mode', () => {
  beforeEach(() => {
    payments.usesNativeStore.mockReturnValue(true);
    payments.paymentProviderNote.mockImplementation(() => 'Purchases are billed through your App Store or Google Play account.');
    iap.isIapAvailable.mockReturnValue(true);
    iap.initIap.mockResolvedValue({ ok: true });
    iap.loadProducts.mockResolvedValue([{ id: 'iema.pack.surge', displayPrice: 'US$24.99' }]);
    iap.purchaseProduct.mockResolvedValue({});
  });

  it('initialises the store, shows store prices and buys a pack through the store bridge', async () => {
    renderBilling();

    await waitFor(() => expect(screen.getByText('US$24.99')).toBeTruthy());
    expect(revenuecat.initRevenueCat).toHaveBeenCalledWith('user-1');
    expect(iap.initIap).toHaveBeenCalledTimes(1);
    expect(iap.loadProducts).toHaveBeenCalledWith(['iema.pack.surge', 'iema.pack.coder']);
    // Pay-as-you-go is not offered on iOS in native mode.
    expect(screen.queryByTestId('billing-payg')).toBeNull();

    await act(async () => { fireEvent.press(screen.getByTestId('billing-buy-surge')); });

    expect(iap.purchaseProduct).toHaveBeenCalledWith('iema.pack.surge');
    expect(api.post).not.toHaveBeenCalled();
    expect(WebBrowser.openBrowserAsync).not.toHaveBeenCalled();
  });

  it('credits arrive through the purchase listener and the user is taken to the wallet', async () => {
    const { navigation } = renderBilling();
    await waitFor(() => expect(iap.initIap).toHaveBeenCalled());

    const { onPurchase } = iap.initIap.mock.calls[0][0];
    await act(async () => { onPurchase({ ok: true, credits: 2750 }); });

    expect(navigation.navigate).toHaveBeenCalledWith('Wallet');
  });

  it('Android without the store module falls back to the hosted Razorpay link and keeps pay-as-you-go', async () => {
    Platform.OS = 'android';
    iap.isIapAvailable.mockReturnValue(false);
    renderBilling();
    await waitFor(() => expect(screen.getByTestId('billing-payg')).toBeTruthy());

    await act(async () => { fireEvent.press(screen.getByTestId('billing-buy-surge')); });

    await waitFor(() => expect(screen.getByTestId('payment-status-paid')).toBeTruthy());
    expect(api.post).toHaveBeenCalledWith('/payments/razorpay/order', { pack_slug: 'surge' });
    expect(iap.initIap).not.toHaveBeenCalled();
    expect(iap.purchaseProduct).not.toHaveBeenCalled();
  });

  it('tears the store connection down on unmount', async () => {
    renderBilling();
    await waitFor(() => expect(iap.initIap).toHaveBeenCalled());

    screen.unmount();

    expect(iap.endIap).toHaveBeenCalled();
  });
});
