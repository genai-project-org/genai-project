import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, ScrollView, Alert, ActivityIndicator, Platform } from 'react-native';
import { useSelector } from 'react-redux';
import { Check, ShieldCheck } from 'lucide-react-native';
import api from '../api';
import ScreenHeader from '../components/ScreenHeader';
import PaymentStatusModal from '../components/PaymentStatus';
import { Button, Input } from '../components/UI';
import { colors, spacing, fontSize, radii } from '../theme';
import { usesNativeStore, paymentProviderNote } from '../config/payments';
import useRazorpayCheckout from '../services/useRazorpayCheckout';
// Native store bridge: only ever called when PAYMENT_PROVIDER is 'native'
// (see src/config/payments.js). Importing it does not load expo-iap.
import { isIapAvailable, initIap, loadProducts, purchaseProduct, endIap } from '../services/iap';
import { initRevenueCat } from '../services/revenuecat';

const num = (v, fallback = 0) => (Number.isFinite(Number(v)) ? Number(v) : fallback);
const fmtCredits = (n) => Math.floor(num(n)).toLocaleString('en-US');
const fmtUsd = (n) => {
  const v = num(n);
  return `$${v.toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 })}`;
};
const fmtInr = (n) => `₹${num(n).toLocaleString('en-IN')}`;
// Same rule as the backend (`inr_for_usd`) and the web app: ceil to the published INR step.
const inrFor = (usd, pricing) => {
  const fx = num(pricing?.fx_rate);
  if (!fx) return null;
  const step = num(pricing?.inr_round_step) || 50;
  return Math.ceil(Math.round(usd * fx * 1e6) / 1e6 / step) * step;
};

/**
 * Billing screen: two ways to add credits to the one wallet, both priced by the backend
 * (`GET /api/pricing`, nothing hardcoded here), mirroring apps/web/src/pages/Billing.jsx:
 *  - Pay as you go: any amount from the published minimum, with presets.
 *  - Credit packs: bundles of the same credits with bonus value.
 *
 * Who takes the money is decided by PAYMENT_PROVIDER in src/config/payments.js:
 *  - 'razorpay' (current): both go through a Razorpay hosted Payment Link on Android and iOS.
 *    The native store is not initialised at all.
 *  - 'native': credit packs are consumable in-app purchases (Apple StoreKit / Google Play
 *    Billing) using the product IDs the pricing engine publishes; pay-as-you-go is hidden on
 *    iOS, and Android falls back to Razorpay where the store module is unavailable.
 */
export default function BillingScreen({ navigation }) {
  const nativeStore = usesNativeStore();
  const userId = useSelector((s) => s.auth?.user?.id);
  const [pricing, setPricing] = useState(null);
  const [loading, setLoading] = useState(true);
  const [amount, setAmount] = useState('');
  // Native store state (unused in 'razorpay' mode).
  const [iapProducts, setIapProducts] = useState([]);
  const [iapReady, setIapReady] = useState(false);
  const [buying, setBuying] = useState(null);

  const checkout = useRazorpayCheckout();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get('/pricing');
      // A malformed / partial response is treated like a failed fetch (same as the web app).
      if (!data || !Array.isArray(data.packs) || !data.payg || typeof data.payg !== 'object') {
        throw new Error('Unexpected pricing response');
      }
      setPricing(data);
      const presets = Array.isArray(data.payg.presets) ? data.payg.presets : [];
      setAmount(String(presets[0]?.usd ?? data.payg.min_usd ?? ''));
    } catch {
      setPricing(null); // shown as an error state with a retry
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  // ---- Native store (StoreKit / Play Billing): 'native' mode only ----------------------
  useEffect(() => {
    if (!nativeStore || !pricing) return undefined;
    let mounted = true;
    (async () => {
      if (!isIapAvailable()) return;
      initRevenueCat(userId);
      const res = await initIap({
        onPurchase: (verified) => {
          Alert.alert('Credits added', `${Math.floor(verified.credits || 0).toLocaleString()} credits are in your wallet.`);
          navigation.navigate('Wallet');
          setBuying(null);
        },
        onError: (err) => {
          Alert.alert('Purchase failed', err?.message || String(err));
          setBuying(null);
        },
      });
      if (!mounted) return;
      if (res?.ok) {
        setIapReady(true);
        const products = await loadProducts((pricing.store_products || []).map((p) => p.product_id));
        if (mounted) setIapProducts(products);
      }
    })();
    return () => { mounted = false; endIap(); };
  }, [nativeStore, pricing, navigation, userId]);

  const payPackWithRazorpay = (pack) => checkout.pay({
    key: pack.slug,
    path: '/payments/razorpay/order',
    body: { pack_slug: pack.slug },
    label: pack.name,
    unit: 'credits',
  });

  const buyPackNative = async (pack) => {
    setBuying(pack.slug);
    try {
      if (isIapAvailable()) {
        if (!iapReady) { Alert.alert('Please wait', 'Store is still connecting.'); setBuying(null); return; }
        const known = iapProducts.some((p) => p.id === pack.product_id || p.productId === pack.product_id);
        if (!known) {
          Alert.alert('Product not found',
            `The store did not return "${pack.product_id}". Create it in ${Platform.OS === 'ios' ? 'App Store Connect' : 'Google Play Console'} (Admin > Packs & Pricing > export) and use a build on the same test track.`);
          setBuying(null);
          return;
        }
        await purchaseProduct(pack.product_id); // result arrives via the purchase listener
        return;
      }
      if (Platform.OS === 'ios') {
        Alert.alert('Store unavailable', 'In-app purchases need a native TestFlight / App Store build.');
        setBuying(null);
        return;
      }
      // Android without the store module (Expo Go / dev build): hosted checkout.
      setBuying(null);
      await payPackWithRazorpay(pack);
    } catch (err) {
      if (err?.code !== 'E_USER_CANCELLED') {
        Alert.alert('Purchase failed', err.response?.data?.detail || err?.message || 'Try again');
      }
      setBuying(null);
    }
  };

  const buyPack = (pack) => (nativeStore ? buyPackNative(pack) : payPackWithRazorpay(pack));

  const payg = pricing?.payg;
  const minUsd = num(payg?.min_usd);
  const maxUsd = num(payg?.max_usd, Infinity) || Infinity;
  const creditsPerUsd = num(payg?.credits_per_usd);
  const presets = (Array.isArray(payg?.presets) ? payg.presets : []).filter((x) => Number.isFinite(Number(x?.usd)));
  const value = parseFloat(amount);
  const paygValid = !!payg && Number.isFinite(value) && value > 0 && value >= minUsd && value <= maxUsd;
  const paygCredits = paygValid ? Math.floor(value * creditsPerUsd) : 0;
  const paygInr = paygValid ? inrFor(value, pricing) : null;
  let paygHint = null;
  if (payg && amount !== '' && Number.isFinite(value)) {
    if (value < minUsd) paygHint = `Minimum recharge is ${fmtUsd(minUsd)}`;
    else if (value > maxUsd) paygHint = `Maximum recharge is ${fmtUsd(maxUsd)}`;
  } else if (payg && amount !== '') {
    paygHint = 'Enter a valid amount in USD';
  }

  // Pay-as-you-go always goes through Razorpay; in 'native' mode it is not offered on iOS
  // (App Store 3.1.1 requires StoreKit for digital goods there).
  const showPayg = !!payg && !(nativeStore && Platform.OS === 'ios');
  const payAsYouGo = () => {
    if (!paygValid) return;
    checkout.pay({
      key: 'payg',
      path: '/payments/razorpay/payg',
      body: { amount_usd: value },
      label: `Pay-as-you-go recharge of ${fmtUsd(value)}`,
      unit: 'credits',
    });
  };

  const busyKey = buying || checkout.busyKey;

  if (loading) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        <ScreenHeader title="Add credits" navigation={navigation} />
        <ActivityIndicator color={colors.primary} style={{ marginTop: 40 }} />
      </View>
    );
  }

  const packs = (pricing?.packs || []).filter((p) => p && p.slug);
  const general = packs.filter((p) => p.kind !== 'specialised');
  const specialised = packs.filter((p) => p.kind === 'specialised');
  const packPrice = (p) => {
    if (nativeStore) {
      const sp = iapProducts.find((x) => x.id === p.product_id || x.productId === p.product_id);
      if (sp?.displayPrice) return sp.displayPrice;
    }
    return fmtUsd(p.price_usd);
  };
  const renderPack = (p) => {
    const inr = !nativeStore ? (num(p.price_inr) || inrFor(num(p.price_usd), pricing)) : null;
    return (
      <View key={p.slug} style={cardStyle(p.is_popular)} testID={`billing-pack-${p.slug}`}>
        {p.is_popular && (
          <View style={badgeStyle}><Text style={badgeText}>Popular</Text></View>
        )}
        <Text style={{ color: colors.textMuted, fontSize: fontSize.sm }}>{p.name}</Text>
        <Text style={priceStyle}>{packPrice(p)}</Text>
        {!!inr && <Text style={{ color: colors.textMuted, fontSize: fontSize.sm }}>{fmtInr(inr)}</Text>}
        <Text style={{ color: colors.textMuted, marginTop: 2 }}>
          {fmtCredits(p.credits)} credits
          {num(p.bonus_credits) > 0 && (
            <Text style={{ color: colors.success }}> + {fmtCredits(p.bonus_credits)} bonus</Text>
          )}
        </Text>
        <View style={{ gap: 4, marginTop: 14 }}>
          {!!p.description && <Row text={String(p.description)} />}
          {(Array.isArray(p.highlights) ? p.highlights : []).slice(0, 2).map((h, i) => (
            <Row key={h?.service_key || i} text={`about ${fmtCredits(h?.units)} x ${String(h?.description || '').toLowerCase()}`} />
          ))}
          <Row text="Never-expiring credits" />
        </View>
        <Button title={`Buy ${p.name}`} loading={busyKey === p.slug} disabled={!!busyKey && busyKey !== p.slug}
                onPress={() => buyPack(p)} testID={`billing-buy-${p.slug}`}
                variant={p.is_popular ? 'primary' : 'outline'} style={{ marginTop: spacing.lg }} />
      </View>
    );
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }} testID="billing-screen">
      <ScreenHeader title="Add credits" navigation={navigation} />
      <ScrollView contentContainerStyle={{ padding: spacing.md, gap: spacing.md }} keyboardShouldPersistTaps="handled">
        <Text style={{ color: colors.textMuted, fontSize: fontSize.sm }}>
          One wallet for everything. Credits never expire. Pay for what you use, no subscription.
        </Text>

        {!pricing && (
          <View style={cardStyle(false)} testID="billing-error">
            <Text style={{ color: colors.text, fontSize: fontSize.md, fontWeight: '600' }}>Could not load pricing</Text>
            <Text style={{ color: colors.textMuted, fontSize: fontSize.sm, marginTop: 4 }}>
              Check your connection and try again.
            </Text>
            <Button title="Try again" variant="outline" onPress={load} style={{ marginTop: spacing.md }} testID="billing-retry" />
          </View>
        )}

        {showPayg && (
          <View style={cardStyle(false)} testID="billing-payg">
            <Text style={labelStyle}>PAY AS YOU GO</Text>
            <Text style={{ color: colors.text, fontSize: fontSize.lg, fontWeight: '600', marginTop: 2 }}>
              Recharge any amount
            </Text>
            <Text style={{ color: colors.textMuted, fontSize: fontSize.sm, marginTop: 4 }}>
              Minimum {fmtUsd(minUsd)}. {fmtCredits(creditsPerUsd)} credits per $1, no expiry, no plan needed.
            </Text>
            {presets.length > 0 && (
              <View style={{ flexDirection: 'row', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
                {presets.map((x) => (
                  <Button key={String(x.usd)} title={fmtUsd(x.usd)} variant={value === Number(x.usd) ? 'primary' : 'outline'}
                          onPress={() => setAmount(String(x.usd))} style={{ paddingHorizontal: 16, height: 40 }}
                          testID={`payg-preset-${x.usd}`} />
                ))}
              </View>
            )}
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 12 }}>
              <Text style={{ color: colors.textMuted, fontSize: fontSize.lg }}>$</Text>
              <Input value={amount} onChangeText={(t) => setAmount(t.replace(',', '.').replace(/[^0-9.]/g, ''))}
                     keyboardType="decimal-pad" placeholder={`Amount in USD (min ${minUsd})`} style={{ flex: 1 }}
                     testID="payg-amount" accessibilityLabel="Recharge amount in USD" />
            </View>
            {!!paygHint && (
              <Text style={{ color: colors.warning, fontSize: fontSize.sm, marginTop: 6 }} testID="payg-hint">{paygHint}</Text>
            )}
            <View style={{ backgroundColor: colors.surfaceElevated, borderRadius: radii.md, padding: spacing.md, marginTop: 12 }}>
              <Text style={{ color: colors.textMuted, fontSize: fontSize.sm }}>You get</Text>
              <Text style={{ color: colors.text, fontSize: fontSize.xxl, fontWeight: '600', marginTop: 2 }} testID="payg-credits">
                {paygValid ? fmtCredits(paygCredits) : '—'}
                <Text style={{ color: colors.textMuted, fontSize: fontSize.md, fontWeight: '400' }}> credits</Text>
              </Text>
              <Text style={{ color: colors.textMuted, fontSize: fontSize.sm, marginTop: 2 }} testID="payg-summary">
                {paygValid
                  ? `${fmtUsd(value)}${paygInr ? ` · ${fmtInr(paygInr)} at checkout` : ''}`
                  : 'Enter an amount to see your credits'}
              </Text>
            </View>
            <Button title="Recharge" disabled={!paygValid || (!!busyKey && busyKey !== 'payg')} loading={busyKey === 'payg'}
                    onPress={payAsYouGo} style={{ marginTop: spacing.md }} testID="payg-pay-btn" />
          </View>
        )}

        {!!pricing && (
          <>
            <Text style={sectionTitle}>Credit packs</Text>
            <Text style={sectionSub}>Bundles of the same credits with bonus value.</Text>
            {general.length === 0 && specialised.length === 0 && (
              <Text style={{ color: colors.textMuted, fontSize: fontSize.sm }}>No packs are available right now.</Text>
            )}
            {general.map(renderPack)}
          </>
        )}

        {specialised.length > 0 && (
          <>
            <Text style={sectionTitle}>Specialised packs</Text>
            <Text style={sectionSub}>Credits tuned for one kind of work. They still work everywhere.</Text>
            {specialised.map(renderPack)}
          </>
        )}

        <View style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start', borderWidth: 1, borderColor: colors.border, borderRadius: radii.lg, backgroundColor: colors.surface, padding: spacing.md }}>
          <ShieldCheck color={colors.primary} size={18} />
          <Text style={{ color: colors.textMuted, fontSize: fontSize.sm, flex: 1 }} testID="billing-provider-note">
            {paymentProviderNote()}
          </Text>
        </View>
      </ScrollView>

      <PaymentStatusModal
        payment={checkout.payment}
        onRecheck={checkout.recheck}
        onDismiss={checkout.dismiss}
        onViewWallet={() => { checkout.dismiss(); navigation.navigate('Wallet'); }}
      />
    </View>
  );
}

function Row({ text }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <Check color={colors.primary} size={14} />
      <Text style={{ color: colors.textMuted, fontSize: fontSize.sm, flexShrink: 1 }}>{text}</Text>
    </View>
  );
}

const cardStyle = (popular) => ({
  borderWidth: 1,
  borderColor: popular ? colors.primary : colors.border,
  borderRadius: radii.lg,
  backgroundColor: colors.card,
  padding: spacing.lg,
  position: 'relative',
});
const badgeStyle = { position: 'absolute', top: -10, right: 14, backgroundColor: colors.primary, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 };
const badgeText = { color: '#fff', fontSize: 10, textTransform: 'uppercase', letterSpacing: 1, fontWeight: '600' };
const priceStyle = { color: colors.text, fontSize: 32, fontWeight: '600', letterSpacing: -1, marginTop: 4 };
const labelStyle = { color: colors.primary, fontSize: 10, letterSpacing: 1, fontWeight: '600' };
const sectionTitle = { color: colors.text, fontSize: fontSize.lg, fontWeight: '600', marginTop: 8 };
const sectionSub = { color: colors.textMuted, fontSize: fontSize.sm, marginTop: -8 };
