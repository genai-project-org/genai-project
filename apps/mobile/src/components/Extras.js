// Small presentational helpers shared by the Practice, Roadmap, Resume and
// Career Pipeline screens. Kept separate from UI.js so those primitives stay
// untouched.
import React, { useState } from 'react';
import { View, Text, TouchableOpacity, ActivityIndicator, Platform } from 'react-native';
import { ChevronDown, ChevronRight, Coins } from 'lucide-react-native';
import { colors, spacing, radii, fontSize } from '../theme';

export const MONO = Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' });

export const DIFFICULTY_COLOR = {
  Easy: colors.success,
  Medium: colors.warning,
  Hard: '#f43f5e',
};

// Anything the API hands back can end up inside <Text>; objects there crash
// the render, so coerce defensively.
export function asText(v) {
  if (v == null) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  try { return JSON.stringify(v); } catch { return ''; }
}

export function asArray(v) {
  return Array.isArray(v) ? v : [];
}

export function Chip({ label, active, onPress, testID, disabled }) {
  return (
    <TouchableOpacity
      testID={testID}
      onPress={onPress}
      disabled={disabled}
      activeOpacity={0.8}
      style={{
        paddingHorizontal: 12, paddingVertical: 7, borderRadius: radii.full,
        borderWidth: 1, borderColor: active ? colors.primary : colors.border,
        backgroundColor: active ? colors.primaryDim : 'transparent',
        opacity: disabled ? 0.5 : 1,
      }}
    >
      <Text style={{ color: active ? colors.primary : colors.textMuted, fontSize: fontSize.sm }}>{label}</Text>
    </TouchableOpacity>
  );
}

export function Badge({ label, color = colors.textMuted, Icon, testID }) {
  if (label == null || label === '') return null;
  return (
    <View
      testID={testID}
      style={{
        flexDirection: 'row', alignItems: 'center', gap: 4,
        paddingHorizontal: 8, paddingVertical: 2, borderRadius: radii.full,
        borderWidth: 1, borderColor: color + '55', backgroundColor: color + '1f',
      }}
    >
      {Icon ? <Icon size={11} color={color} /> : null}
      <Text style={{ color, fontSize: fontSize.xs, fontWeight: '500' }}>{asText(label)}</Text>
    </View>
  );
}

export function DifficultyBadge({ difficulty }) {
  if (!difficulty) return null;
  return <Badge label={difficulty} color={DIFFICULTY_COLOR[difficulty] || colors.textMuted} />;
}

export function Loading({ label = 'Loading…', testID }) {
  return (
    <View testID={testID} style={{ paddingVertical: 40, alignItems: 'center', gap: 10 }}>
      <ActivityIndicator color={colors.primary} />
      <Text style={{ color: colors.textMuted, fontSize: fontSize.sm }}>{label}</Text>
    </View>
  );
}

export function ErrorCard({ message, onRetry, testID }) {
  if (!message) return null;
  return (
    <View
      testID={testID}
      style={{
        borderWidth: 1, borderColor: colors.destructive + '55', backgroundColor: colors.destructiveDim,
        borderRadius: radii.lg, padding: spacing.md, gap: 8,
      }}
    >
      <Text style={{ color: colors.destructive, fontSize: fontSize.sm }}>{asText(message)}</Text>
      {onRetry ? (
        <TouchableOpacity onPress={onRetry} testID={testID ? `${testID}-retry` : undefined}>
          <Text style={{ color: colors.text, fontSize: fontSize.sm, fontWeight: '600' }}>Try again</Text>
        </TouchableOpacity>
      ) : null}
    </View>
  );
}

// Inline follow-up to the global 402 prompt (api.js already raises the
// recharge alert): keeps a visible way to reach Billing once it is dismissed.
export function CreditsNotice({ navigation, testID = 'credits-notice' }) {
  return (
    <View
      testID={testID}
      style={{
        borderWidth: 1, borderColor: colors.warning + '55', backgroundColor: colors.warning + '18',
        borderRadius: radii.lg, padding: spacing.md, flexDirection: 'row', alignItems: 'center', gap: 10,
      }}
    >
      <Coins size={18} color={colors.warning} />
      <Text style={{ color: colors.text, fontSize: fontSize.sm, flex: 1 }}>
        You need a few more credits for that. Credits never expire.
      </Text>
      <TouchableOpacity
        onPress={() => navigation?.navigate?.('Billing')}
        testID={`${testID}-recharge`}
        style={{ paddingHorizontal: 12, paddingVertical: 8, borderRadius: radii.md, backgroundColor: colors.primary }}
      >
        <Text style={{ color: '#fff', fontSize: fontSize.sm, fontWeight: '600' }}>Recharge</Text>
      </TouchableOpacity>
    </View>
  );
}

export function InfoNote({ text, tone = 'info', testID }) {
  if (!text) return null;
  const color = tone === 'success' ? colors.success : tone === 'warning' ? colors.warning : tone === 'error' ? colors.destructive : colors.primary;
  return (
    <View
      testID={testID}
      style={{
        borderWidth: 1, borderColor: color + '55', backgroundColor: color + '18',
        borderRadius: radii.md, paddingHorizontal: spacing.md, paddingVertical: 10,
      }}
    >
      <Text style={{ color: colors.text, fontSize: fontSize.sm }}>{asText(text)}</Text>
    </View>
  );
}

export function ProgressBar({ pct, height = 8, color = colors.primary }) {
  const n = Number(pct);
  const clamped = Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : 0;
  return (
    <View style={{ height, borderRadius: height, backgroundColor: colors.surfaceElevated, overflow: 'hidden' }}>
      <View style={{ width: `${clamped}%`, height, borderRadius: height, backgroundColor: color }} />
    </View>
  );
}

export function Collapsible({ title, children, defaultOpen = false, Icon, testID }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <View style={{ borderTopWidth: 1, borderColor: colors.border }}>
      <TouchableOpacity
        testID={testID}
        onPress={() => setOpen((v) => !v)}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 10 }}
      >
        {Icon ? <Icon size={14} color={colors.textMuted} /> : null}
        <Text style={{ color: colors.text, fontSize: fontSize.sm, fontWeight: '500', flex: 1 }}>{title}</Text>
        {open ? <ChevronDown size={16} color={colors.textDim} /> : <ChevronRight size={16} color={colors.textDim} />}
      </TouchableOpacity>
      {open ? <View style={{ paddingBottom: 10 }}>{children}</View> : null}
    </View>
  );
}

export function SegmentTabs({ tabs, value, onChange, testIDPrefix }) {
  return (
    <View style={{ flexDirection: 'row', gap: 6 }}>
      {tabs.map((t) => {
        const active = t.value === value;
        return (
          <TouchableOpacity
            key={t.value}
            testID={testIDPrefix ? `${testIDPrefix}-${t.value}` : undefined}
            onPress={() => onChange(t.value)}
            style={{
              flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 9,
              borderRadius: radii.md, borderWidth: 1,
              borderColor: active ? colors.primary : colors.border,
              backgroundColor: active ? colors.primaryDim : 'transparent',
            }}
          >
            <Text
              numberOfLines={1}
              style={{ color: active ? colors.primary : colors.textMuted, fontSize: fontSize.sm, fontWeight: '500' }}
            >
              {t.label}
            </Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

export const mdStyles = {
  body: { color: colors.text, fontSize: fontSize.sm, lineHeight: 20 },
  paragraph: { marginTop: 0, marginBottom: 8 },
  strong: { fontWeight: '700' },
  link: { color: colors.primary },
  bullet_list: { marginBottom: 6 },
  ordered_list: { marginBottom: 6 },
  heading1: { color: colors.text, fontSize: fontSize.lg, fontWeight: '700', marginVertical: 6 },
  heading2: { color: colors.text, fontSize: fontSize.md, fontWeight: '600', marginVertical: 6 },
  heading3: { color: colors.text, fontSize: fontSize.sm, fontWeight: '600', marginVertical: 4 },
  hr: { backgroundColor: colors.border, marginVertical: 8 },
  blockquote: {
    backgroundColor: colors.surfaceElevated, borderLeftWidth: 3, borderColor: colors.borderStrong,
    paddingHorizontal: 8, marginVertical: 4,
  },
  code_inline: {
    backgroundColor: colors.surfaceElevated, color: colors.primary, fontFamily: MONO, borderRadius: 4,
  },
  code_block: {
    backgroundColor: colors.surfaceElevated, color: colors.text, fontFamily: MONO, fontSize: fontSize.xs,
    padding: 10, borderRadius: radii.md, borderWidth: 0,
  },
  fence: {
    backgroundColor: colors.surfaceElevated, color: colors.text, fontFamily: MONO, fontSize: fontSize.xs,
    padding: 10, borderRadius: radii.md, borderWidth: 0,
  },
  table: { borderWidth: 1, borderColor: colors.border, borderRadius: radii.sm },
  tr: { borderBottomWidth: 1, borderColor: colors.border },
  th: { padding: 6 },
  td: { padding: 6 },
};
