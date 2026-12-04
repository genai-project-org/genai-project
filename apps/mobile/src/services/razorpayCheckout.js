/**
 * Razorpay hosted checkout for the mobile app.
 *
 * The backend creates a Razorpay Payment Link (`short_url`, hosted on rzp.io)
 * for a credit pack, an interview pack or a pay-as-you-go amount. We open it
 * in the in-app browser and, once the browser is closed, ask the backend for
 * the link status. The backend credits the wallet (or grants the interview
 * sessions) idempotently the first time it sees the link as `paid`, so the
 * status call is both the confirmation and the fulfilment trigger.
 *
 * Nothing here touches the native stores.
 */
import { AppState } from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import api from '../api';
import { colors } from '../theme';

export const PAYMENT_STATUS = { PAID: 'paid', PENDING: 'pending', FAILED: 'failed' };

/** Polling after the browser closes. Mutable so tests can shorten it. */
export const CHECKOUT_POLL = { attempts: 6, intervalMs: 2000 };

// Android resolves openBrowserAsync as soon as the Custom Tab is shown, so we
// wait for the app to come back to the foreground instead.
const RETURN_GRACE_MS = 10000; // the app never left the foreground: stop waiting
const RETURN_TIMEOUT_MS = 20 * 60 * 1000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Turns any axios / JS error into one readable line. */
export function apiErrorMessage(err, fallback = 'Something went wrong. Please try again.') {
  const detail = err?.response?.data?.detail;
  if (typeof detail === 'string' && detail.trim()) return detail;
  if (Array.isArray(detail) && detail[0]?.msg) return String(detail[0].msg);
  if (detail && typeof detail === 'object' && typeof detail.message === 'string') return detail.message;
  if (typeof err?.message === 'string' && err.message && !err.response) return err.message;
  return fallback;
}

/** Maps the backend's Razorpay link status to paid / pending / failed. */
export function normalizeLinkStatus(data) {
  const raw = String(data?.status || '').toLowerCase();
  let status = PAYMENT_STATUS.PENDING;
  if (raw === 'paid') status = PAYMENT_STATUS.PAID;
  else if (raw === 'cancelled' || raw === 'expired') status = PAYMENT_STATUS.FAILED;
  const credits = Number(data?.credits);
  const balance = Number(data?.balance);
  return {
    status,
    rawStatus: raw || null,
    credits: Number.isFinite(credits) ? credits : null,
    balance: data?.balance != null && Number.isFinite(balance) ? balance : null,
  };
}

export async function fetchLinkStatus(linkId) {
  const { data } = await api.get(`/payments/razorpay/link-status/${encodeURIComponent(linkId)}`);
  return normalizeLinkStatus(data);
}

/**
 * Polls the link until it is paid or dead, or the attempts run out (then it is
 * reported as pending: the payment may still land a little later).
 */
export async function pollLinkStatus(linkId, { attempts = CHECKOUT_POLL.attempts, intervalMs = CHECKOUT_POLL.intervalMs } = {}) {
  let last = { status: PAYMENT_STATUS.PENDING, rawStatus: null, credits: null, balance: null };
  for (let i = 0; i < Math.max(1, attempts); i += 1) {
    try {
      last = await fetchLinkStatus(linkId);
      if (last.status !== PAYMENT_STATUS.PENDING) return last;
    } catch {
      // Network hiccup or a slow Razorpay lookup: keep trying, stay "pending".
    }
    if (i < attempts - 1 && intervalMs > 0) await sleep(intervalMs);
  }
  return last;
}

function waitForReturnToApp() {
  return new Promise((resolve) => {
    let left = AppState.currentState !== 'active';
    let sub = null;
    let graceTimer = null;
    let hardTimer = null;
    const done = () => {
      try { sub?.remove?.(); } catch { /* ignore */ }
      clearTimeout(graceTimer);
      clearTimeout(hardTimer);
      resolve();
    };
    sub = AppState.addEventListener('change', (next) => {
      if (next !== 'active') left = true;
      else if (left) done();
    });
    graceTimer = setTimeout(() => { if (!left) done(); }, RETURN_GRACE_MS);
    hardTimer = setTimeout(done, RETURN_TIMEOUT_MS);
  });
}

/** Opens the hosted checkout and resolves once the user is back in the app. */
export async function openCheckout(shortUrl) {
  const result = await WebBrowser.openBrowserAsync(shortUrl, {
    dismissButtonStyle: 'close',
    controlsColor: colors.primary,
    toolbarColor: colors.bg,
  });
  if (result?.type === 'opened') await waitForReturnToApp();
  return result;
}

/**
 * Full purchase: create the Payment Link, open it, confirm it.
 *
 * @param {object} opts
 * @param {string} opts.path   '/payments/razorpay/order' or '/payments/razorpay/payg'
 * @param {object} opts.body   request body for that endpoint
 * @param {(phase: 'creating'|'checkout'|'confirming') => void} [opts.onPhase]
 * @returns {Promise<{status: 'paid'|'pending'|'failed', credits: number|null, balance: number|null, linkId: string, shortUrl: string}>}
 * Rejects only when the link cannot be created or the browser cannot be opened.
 */
export async function startRazorpayCheckout({ path, body, onPhase } = {}) {
  onPhase?.('creating');
  const { data } = await api.post(path, body);
  const shortUrl = typeof data?.short_url === 'string' ? data.short_url : '';
  const linkId = typeof data?.payment_link_id === 'string' ? data.payment_link_id : '';
  if (!/^https:\/\//i.test(shortUrl) || !linkId) {
    throw new Error('The checkout could not be started. Please try again.');
  }
  onPhase?.('checkout');
  await openCheckout(shortUrl);
  onPhase?.('confirming');
  const result = await pollLinkStatus(linkId);
  const quoted = Number(data?.credits);
  return {
    ...result,
    credits: result.credits != null ? result.credits : (Number.isFinite(quoted) ? quoted : null),
    linkId,
    shortUrl,
  };
}
