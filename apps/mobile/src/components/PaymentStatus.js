import React from 'react';
import { View, Text, Modal, ActivityIndicator } from 'react-native';
import { CheckCircle2, Clock, XCircle } from 'lucide-react-native';
import { Button } from './UI';
import { colors, spacing, fontSize, radii } from '../theme';

const VISIBLE_PHASES = ['confirming', 'paid', 'pending', 'failed', 'error'];

function amountText(payment) {
  const n = Math.floor(Number(payment?.credits));
  if (!Number.isFinite(n) || n <= 0) return null;
  if (payment.unit === 'sessions') return `${n.toLocaleString()} mock interview session${n === 1 ? '' : 's'}`;
  return `${n.toLocaleString()} credits`;
}

function describe(payment) {
  const amount = amountText(payment);
  const sessions = payment.unit === 'sessions';
  switch (payment.phase) {
    case 'confirming':
      return { title: 'Confirming your payment', body: 'This usually takes a few seconds.' };
    case 'paid':
      return {
        title: 'Payment successful',
        body: amount
          ? `${amount} ${sessions ? 'added to your account.' : 'added to your wallet.'}`
          : sessions ? 'Your sessions have been added.' : 'Your credits have been added.',
      };
    case 'pending':
      return {
        title: 'Payment not confirmed yet',
        body: `We have not received a confirmation from Razorpay. If you completed the payment, your ${sessions ? 'sessions' : 'credits'} will be added automatically. You were not charged if you closed the checkout before paying.`,
      };
    case 'failed':
      return {
        title: 'Payment not completed',
        body: 'The checkout was cancelled or expired. Nothing was charged. You can try again.',
      };
    default:
      return { title: 'Could not start the payment', body: payment.message || 'Please try again.' };
  }
}

/**
 * One modal for every outcome of a Razorpay checkout: confirming, success,
 * pending and failed. Driven by `payment` from useRazorpayCheckout.
 */
export default function PaymentStatusModal({ payment, onRecheck, onDismiss, onViewWallet }) {
  const visible = !!payment && VISIBLE_PHASES.includes(payment.phase);
  if (!visible) return null;
  const { title, body } = describe(payment);
  const phase = payment.phase;
  const confirming = phase === 'confirming';

  return (
    <Modal visible transparent animationType="fade" onRequestClose={confirming ? undefined : onDismiss}>
      <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.7)', alignItems: 'center', justifyContent: 'center', padding: spacing.xl }}>
        <View
          testID={`payment-status-${phase}`}
          style={{
            width: '100%', maxWidth: 420, borderWidth: 1, borderColor: colors.border, borderRadius: radii.xl,
            backgroundColor: colors.surface, padding: spacing.xl, alignItems: 'center',
          }}
        >
          {confirming && <ActivityIndicator color={colors.primary} size="large" />}
          {phase === 'paid' && <CheckCircle2 color={colors.success} size={44} />}
          {phase === 'pending' && <Clock color={colors.warning} size={44} />}
          {(phase === 'failed' || phase === 'error') && <XCircle color={colors.destructive} size={44} />}

          <Text style={{ color: colors.text, fontSize: fontSize.xl, fontWeight: '600', textAlign: 'center', marginTop: spacing.lg }}>
            {title}
          </Text>
          {!!payment.label && (
            <Text style={{ color: colors.textDim, fontSize: fontSize.sm, textAlign: 'center', marginTop: 4 }}>{payment.label}</Text>
          )}
          <Text style={{ color: colors.textMuted, fontSize: fontSize.sm, textAlign: 'center', marginTop: spacing.sm, lineHeight: 19 }}>
            {body}
          </Text>

          {!confirming && (
            <View style={{ alignSelf: 'stretch', gap: spacing.sm, marginTop: spacing.xl }}>
              {phase === 'pending' && (
                <Button title="Check again" onPress={onRecheck} loading={!!payment.checking} testID="payment-status-recheck" />
              )}
              {phase === 'paid' && !!onViewWallet && payment.unit !== 'sessions' && (
                <Button title="View wallet" onPress={onViewWallet} testID="payment-status-wallet" />
              )}
              <Button
                title={phase === 'paid' ? 'Done' : 'Close'}
                variant={phase === 'paid' && (payment.unit === 'sessions' || !onViewWallet) ? 'primary' : 'outline'}
                onPress={onDismiss}
                testID="payment-status-close"
              />
            </View>
          )}
        </View>
      </View>
    </Modal>
  );
}
