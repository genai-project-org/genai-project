import { useCallback, useEffect, useRef, useState } from 'react';
import { useDispatch } from 'react-redux';
import api from '../api';
import { setWalletBalance } from '../store/slices/uiSlice';
import {
  PAYMENT_STATUS,
  apiErrorMessage,
  fetchLinkStatus,
  startRazorpayCheckout,
} from './razorpayCheckout';

/**
 * Screen-level state for a Razorpay purchase. Pair it with
 * <PaymentStatusModal payment={payment} .../> (src/components/PaymentStatus.js).
 *
 * `payment` is null or:
 *   { key, label, unit, phase, credits, balance, linkId, message, checking }
 * where `phase` is 'creating' | 'checkout' | 'confirming' | 'paid' | 'pending'
 * | 'failed' | 'error'.
 *
 * `pay({ key, path, body, label, unit })`: `unit` is 'credits' (wallet top-up,
 * the wallet balance in the drawer is refreshed) or 'sessions' (interview packs).
 */
export default function useRazorpayCheckout({ onPaid } = {}) {
  const dispatch = useDispatch();
  const [payment, setPayment] = useState(null);
  const [busyKey, setBusyKey] = useState(null);
  const mounted = useRef(true);
  const inFlight = useRef(false);
  const onPaidRef = useRef(onPaid);
  onPaidRef.current = onPaid;

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const refreshWallet = useCallback(async (balance) => {
    try {
      let total = balance;
      if (!Number.isFinite(total)) {
        const { data } = await api.get('/wallet/');
        total = Number(data?.total);
      }
      if (Number.isFinite(total)) dispatch(setWalletBalance(total));
    } catch {
      // The drawer counter catches up on the next wallet load.
    }
  }, [dispatch]);

  const settle = useCallback(async (meta, result) => {
    if (result.status === PAYMENT_STATUS.PAID) {
      if (meta.unit !== 'sessions') await refreshWallet(result.balance);
      try { await onPaidRef.current?.(result, meta); } catch { /* screen refresh is best-effort */ }
    }
    if (mounted.current) setPayment({ ...meta, ...result, phase: result.status, checking: false });
  }, [refreshWallet]);

  const pay = useCallback(async ({ key, path, body, label, unit = 'credits' }) => {
    if (inFlight.current) return;
    inFlight.current = true;
    const meta = { key, label, unit };
    setBusyKey(key);
    try {
      const result = await startRazorpayCheckout({
        path,
        body,
        onPhase: (phase) => { if (mounted.current) setPayment({ ...meta, phase }); },
      });
      await settle(meta, result);
    } catch (err) {
      if (mounted.current) {
        setPayment({ ...meta, phase: 'error', message: apiErrorMessage(err, 'The payment could not be started. Please try again.') });
      }
    } finally {
      inFlight.current = false;
      if (mounted.current) setBusyKey(null);
    }
  }, [settle]);

  /** "Check again" on a pending payment. */
  const recheck = useCallback(async () => {
    const current = payment;
    if (!current?.linkId || current.checking) return;
    setPayment({ ...current, checking: true });
    const meta = { key: current.key, label: current.label, unit: current.unit };
    try {
      const result = await fetchLinkStatus(current.linkId);
      await settle(meta, { ...current, ...result, credits: result.credits ?? current.credits });
    } catch {
      if (mounted.current) setPayment({ ...current, checking: false });
    }
  }, [payment, settle]);

  const dismiss = useCallback(() => setPayment(null), []);

  return { payment, busyKey, pay, recheck, dismiss };
}
