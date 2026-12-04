/**
 * Unit tests for src/services/razorpayCheckout.js: the Razorpay hosted
 * checkout used for every purchase while PAYMENT_PROVIDER is 'razorpay'.
 * `api` and expo-web-browser are mocked: no network, no real browser.
 */
import { AppState } from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import api from '../../api';
import {
  CHECKOUT_POLL,
  apiErrorMessage,
  normalizeLinkStatus,
  pollLinkStatus,
  startRazorpayCheckout,
} from '../razorpayCheckout';

jest.mock('../../api', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }));
jest.mock('expo-web-browser', () => ({ openBrowserAsync: jest.fn() }));

describe('services/razorpayCheckout', () => {
  const realPoll = { ...CHECKOUT_POLL };

  beforeEach(() => {
    jest.clearAllMocks();
    CHECKOUT_POLL.attempts = 3;
    CHECKOUT_POLL.intervalMs = 0;
    WebBrowser.openBrowserAsync.mockResolvedValue({ type: 'cancel' });
  });

  afterAll(() => Object.assign(CHECKOUT_POLL, realPoll));

  it('normalizes link statuses to paid / pending / failed and tolerates junk', () => {
    expect(normalizeLinkStatus({ status: 'paid', credits: 2000, balance: 2500 }))
      .toEqual({ status: 'paid', rawStatus: 'paid', credits: 2000, balance: 2500 });
    expect(normalizeLinkStatus({ status: 'created', balance: null }).status).toBe('pending');
    expect(normalizeLinkStatus({ status: 'partially_paid' }).status).toBe('pending');
    expect(normalizeLinkStatus({ status: 'cancelled' }).status).toBe('failed');
    expect(normalizeLinkStatus({ status: 'expired' }).status).toBe('failed');
    expect(normalizeLinkStatus(undefined)).toEqual({ status: 'pending', rawStatus: null, credits: null, balance: null });
    expect(normalizeLinkStatus({ status: 42, credits: 'x' }).credits).toBeNull();
  });

  it('creates the link, opens the hosted page, then confirms it as paid', async () => {
    api.post.mockResolvedValue({ data: { short_url: 'https://rzp.io/i/abc', payment_link_id: 'plink_1', credits: 2000 } });
    api.get.mockResolvedValue({ data: { status: 'paid', credits: 2000, balance: 2600 } });
    const phases = [];

    const result = await startRazorpayCheckout({
      path: '/payments/razorpay/order',
      body: { pack_slug: 'surge' },
      onPhase: (p) => phases.push(p),
    });

    expect(api.post).toHaveBeenCalledWith('/payments/razorpay/order', { pack_slug: 'surge' });
    expect(WebBrowser.openBrowserAsync).toHaveBeenCalledWith('https://rzp.io/i/abc', expect.any(Object));
    expect(api.get).toHaveBeenCalledWith('/payments/razorpay/link-status/plink_1');
    expect(phases).toEqual(['creating', 'checkout', 'confirming']);
    expect(result).toEqual(expect.objectContaining({ status: 'paid', credits: 2000, balance: 2600, linkId: 'plink_1' }));
  });

  it('keeps polling while the link is still open and reports pending when it never settles', async () => {
    api.post.mockResolvedValue({ data: { short_url: 'https://rzp.io/i/abc', payment_link_id: 'plink_2', credits: 500 } });
    api.get.mockResolvedValue({ data: { status: 'created', credits: 500, balance: null } });

    const result = await startRazorpayCheckout({ path: '/payments/razorpay/payg', body: { amount_usd: 20 } });

    expect(api.get).toHaveBeenCalledTimes(3);
    expect(result.status).toBe('pending');
    expect(result.linkId).toBe('plink_2');
  });

  it('picks up a payment that lands on a later poll, and survives a failed status call', async () => {
    api.get
      .mockRejectedValueOnce(new Error('Network Error'))
      .mockResolvedValueOnce({ data: { status: 'created' } })
      .mockResolvedValueOnce({ data: { status: 'paid', credits: 100, balance: 100 } });

    const result = await pollLinkStatus('plink_3');

    expect(result.status).toBe('paid');
    expect(api.get).toHaveBeenCalledTimes(3);
  });

  it('reports failed for a cancelled or expired link without further polling', async () => {
    api.post.mockResolvedValue({ data: { short_url: 'https://rzp.io/i/abc', payment_link_id: 'plink_4' } });
    api.get.mockResolvedValue({ data: { status: 'expired' } });

    const result = await startRazorpayCheckout({ path: '/payments/razorpay/order', body: {} });

    expect(result.status).toBe('failed');
    expect(api.get).toHaveBeenCalledTimes(1);
  });

  it('rejects, without opening a browser, when the backend returns no usable checkout URL', async () => {
    api.post.mockResolvedValue({ data: { payment_link_id: 'plink_5' } });
    await expect(startRazorpayCheckout({ path: '/payments/razorpay/order', body: {} })).rejects.toThrow(/could not be started/);

    api.post.mockResolvedValue({ data: { short_url: 'javascript:alert(1)', payment_link_id: 'plink_5' } });
    await expect(startRazorpayCheckout({ path: '/payments/razorpay/order', body: {} })).rejects.toThrow();

    expect(WebBrowser.openBrowserAsync).not.toHaveBeenCalled();
    expect(api.get).not.toHaveBeenCalled();
  });

  it('Android: waits for the app to return to the foreground before confirming', async () => {
    api.post.mockResolvedValue({ data: { short_url: 'https://rzp.io/i/abc', payment_link_id: 'plink_6' } });
    api.get.mockResolvedValue({ data: { status: 'paid', credits: 10, balance: 10 } });
    WebBrowser.openBrowserAsync.mockResolvedValue({ type: 'opened' });
    let onChange;
    const remove = jest.fn();
    const spy = jest.spyOn(AppState, 'addEventListener').mockImplementation((event, cb) => { onChange = cb; return { remove }; });

    const pending = startRazorpayCheckout({ path: '/payments/razorpay/order', body: {} });
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    expect(api.get).not.toHaveBeenCalled(); // still in the browser

    onChange('background');
    onChange('active');
    const result = await pending;

    expect(result.status).toBe('paid');
    expect(remove).toHaveBeenCalled();
    spy.mockRestore();
  });

  it('apiErrorMessage reads string, validation-list and object details', () => {
    expect(apiErrorMessage({ response: { data: { detail: 'Pack not found' } } })).toBe('Pack not found');
    expect(apiErrorMessage({ response: { data: { detail: [{ msg: 'field required' }] } } })).toBe('field required');
    expect(apiErrorMessage({ response: { data: { detail: { message: 'Limit reached' } } } })).toBe('Limit reached');
    expect(apiErrorMessage(new Error('Network Error'))).toBe('Network Error');
    expect(apiErrorMessage({ response: { data: {} } }, 'Fallback')).toBe('Fallback');
  });
});
