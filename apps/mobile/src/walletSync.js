import { setWalletBalance } from './store/slices/uiSlice';

// Paid endpoints return the post-charge `balance`; mirror it into the drawer's
// credit counter the same way the web app's response interceptor does.
export function syncWalletBalance(balance) {
  if (typeof balance !== 'number' || !Number.isFinite(balance)) return;
  try {
    // Required lazily so screens stay importable without the full store.
    require('./store/store').store.dispatch(setWalletBalance(balance));
  } catch {
    // The counter refreshes on the next wallet fetch anyway.
  }
}
