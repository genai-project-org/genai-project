/**
 * Payment provider switch for the whole mobile app (Android AND iOS).
 *
 *   'razorpay'  Every purchase goes through a Razorpay hosted Payment Link
 *               (rzp.io) opened in the in-app browser, then confirmed with
 *               GET /api/payments/razorpay/link-status/{id}. The native store
 *               is never touched: no expo-iap connection, no product fetch,
 *               no RevenueCat, no store UI or store copy.
 *               See src/services/razorpayCheckout.js.
 *
 *   'native'    Credit packs are consumable in-app purchases (Apple StoreKit /
 *               Google Play Billing through src/services/iap.js, observed by
 *               src/services/revenuecat.js). Pay-as-you-go is hidden on iOS,
 *               and Android falls back to Razorpay only where the store module
 *               is unavailable (Expo Go / dev builds).
 *
 * HOW TO SWITCH BACK TO THE NATIVE STORES
 *   1. Change PAYMENT_PROVIDER below to 'native'. That is the only code change:
 *      every purchase path reads it through the helpers in this file.
 *   2. Nothing else was removed: iap.js, revenuecat.js, their tests, the
 *      `expo-iap` dependency and its config plugin in app.config.js are intact.
 *   3. Ship a new native build (the store products must exist in App Store
 *      Connect / Play Console, as before).
 *
 * Interview session packs have no store products, so they are sold through
 * Razorpay in both modes (see providerFor below). If store products are added
 * for them later, return PAYMENT_PROVIDER for that kind too.
 */
export const PAYMENT_PROVIDER = 'razorpay'; // 'razorpay' | 'native'

/** True when the native stores (StoreKit / Play Billing) drive credit-pack purchases. */
export function usesNativeStore() {
  return PAYMENT_PROVIDER === 'native';
}

/** Which provider sells a given kind of product: 'credits' | 'payg' | 'interview_sessions'. */
export function providerFor(kind = 'credits') {
  if (kind === 'interview_sessions') return 'razorpay';
  return usesNativeStore() ? 'native' : 'razorpay';
}

/** One line of user-facing copy describing who processes the payment. */
export function paymentProviderNote() {
  return usesNativeStore()
    ? 'Purchases are billed through your App Store or Google Play account.'
    : 'Payments are processed securely by Razorpay. Prices are in USD; you are charged the INR amount shown at checkout.';
}
