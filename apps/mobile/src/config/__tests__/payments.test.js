/**
 * The payment provider switch. The shipped value is asserted on purpose: a
 * change to PAYMENT_PROVIDER should be a deliberate, reviewed edit (update
 * this test together with src/config/payments.js when switching back).
 */
import { PAYMENT_PROVIDER, usesNativeStore, providerFor, paymentProviderNote } from '../payments';

describe('config/payments', () => {
  it('ships with Razorpay as the provider on every platform', () => {
    expect(PAYMENT_PROVIDER).toBe('razorpay');
    expect(usesNativeStore()).toBe(false);
    expect(providerFor('credits')).toBe('razorpay');
    expect(providerFor('payg')).toBe('razorpay');
    expect(providerFor('interview_sessions')).toBe('razorpay');
  });

  it('user-facing copy names Razorpay and never the app stores', () => {
    expect(paymentProviderNote()).toMatch(/Razorpay/);
    expect(paymentProviderNote()).not.toMatch(/Apple|Google|App Store|Play/);
  });
});
