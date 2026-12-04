import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, ScrollView, RefreshControl, TouchableOpacity, ActivityIndicator } from 'react-native';
import api from '../api';
import { errorDetail, isOutOfCredits } from '../apiError';
import ScreenHeader from '../components/ScreenHeader';
import { Card, StatCard } from '../components/UI';
import { colors, spacing, fontSize, radii } from '../theme';

const PERIODS = [
  { key: 'today', label: 'Today' },
  { key: '7d', label: '7d' },
  { key: '30d', label: '30d' },
  { key: '90d', label: '90d' },
  { key: 'lifetime', label: 'All' },
];

const MAX_BARS = 30;
const CHART_HEIGHT = 120;

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const fmtInt = (v) => Math.floor(num(v)).toLocaleString('en-US');

export default function UsageScreen({ navigation }) {
  const [summary, setSummary] = useState(null);
  const [period, setPeriod] = useState('30d');
  const [timeline, setTimeline] = useState([]);
  const [pricing, setPricing] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);
  const requestSeq = useRef(0);

  const load = useCallback(async ({ pull = false } = {}) => {
    const seq = ++requestSeq.current;
    if (pull) setRefreshing(true);
    // Settle independently so one failing endpoint does not blank the other section.
    const [s, t] = await Promise.allSettled([
      api.get('/usage/summary'),
      api.get(`/usage/timeline?period=${period}`),
    ]);
    // A slower response for a previously selected period must not overwrite the current one.
    if (seq !== requestSeq.current) return;
    if (s.status === 'fulfilled' && s.value?.data && typeof s.value.data === 'object') setSummary(s.value.data);
    if (t.status === 'fulfilled') {
      const list = Array.isArray(t.value?.data?.items) ? t.value.data.items : [];
      setTimeline(list.filter((x) => x && typeof x === 'object'));
    }
    const failed = [s, t].find((r) => r.status === 'rejected');
    setError(failed && !isOutOfCredits(failed.reason) ? errorDetail(failed.reason, 'Could not load usage. Pull down to retry.') : null);
    setLoading(false);
    setRefreshing(false);
  }, [period]);
  useEffect(() => { load(); }, [load]);

  // Credit rate card: same public /pricing payload the Billing screen reads.
  useEffect(() => {
    let live = true;
    api.get('/pricing')
      .then(({ data }) => { if (live && data && typeof data === 'object') setPricing(data); })
      .catch(() => {});
    return () => { live = false; };
  }, []);

  const periodLabel = PERIODS.find((p) => p.key === period)?.label || period;

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScreenHeader title="Usage" navigation={navigation} />
      <ScrollView contentContainerStyle={{ padding: spacing.md, gap: spacing.md }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load({ pull: true })} tintColor={colors.primary} />}>
        <CreditRates pricing={pricing} onRecharge={() => navigation.navigate('Billing')} />

        <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
          {PERIODS.map(p => (
            <TouchableOpacity key={p.key} onPress={() => setPeriod(p.key)} testID={`usage-period-${p.key}`}
              style={{ paddingHorizontal: 12, paddingVertical: 8, borderRadius: radii.md, borderWidth: 1, borderColor: period === p.key ? colors.primary : colors.border, backgroundColor: period === p.key ? colors.primaryDim : 'transparent' }}>
              <Text style={{ color: period === p.key ? colors.primary : colors.textMuted, fontSize: fontSize.sm }}>{p.label}</Text>
            </TouchableOpacity>
          ))}
        </View>

        {error ? (
          <Text testID="usage-error" style={{ color: colors.destructive, fontSize: fontSize.sm }}>{error}</Text>
        ) : null}

        {loading ? (
          <View style={{ paddingVertical: 40, alignItems: 'center' }} testID="usage-loading">
            <ActivityIndicator color={colors.primary} />
          </View>
        ) : (
          <>
            <View style={{ flexDirection: 'row', gap: spacing.sm }}>
              <StatCard label="Today" value={fmtInt(summary?.credits_used_today)} sub={`${num(summary?.requests_today)} reqs`} />
              <StatCard label="Week" value={fmtInt(summary?.credits_used_week)} sub={`${num(summary?.requests_week)} reqs`} />
            </View>
            <View style={{ flexDirection: 'row', gap: spacing.sm }}>
              <StatCard label="Month" value={fmtInt(summary?.credits_used_month)} sub={`${num(summary?.requests_month)} reqs`} />
              <StatCard label="Lifetime" value={fmtInt(summary?.credits_used_lifetime)} sub={`${num(summary?.requests_lifetime)} reqs`} />
            </View>

            <ChartCard title="Credits over time" tag={periodLabel} data={timeline} valueKey="credits" testID="usage-credits-chart" />

            <Card>
              <Text style={{ color: colors.text, fontSize: fontSize.lg, fontWeight: '600', marginBottom: 8 }}>Insights</Text>
              <InsightRow label="Avg credits/request" value={summary?.avg_credits_per_request ?? '—'} />
              <InsightRow label="Top provider" value={summary?.most_used_provider || '—'} />
              <InsightRow label="Top model" value={summary?.most_used_model || '—'} />
              <InsightRow label="Total requests" value={summary ? fmtInt(summary.requests_lifetime) : '—'} last />
            </Card>

            <ChartCard title="Requests per day" tag={periodLabel} data={timeline} valueKey="requests" testID="usage-requests-chart" />
          </>
        )}
      </ScrollView>
    </View>
  );
}

function ChartCard({ title, tag, data, valueKey, testID }) {
  const points = (Array.isArray(data) ? data : []).slice(-MAX_BARS);
  const max = Math.max(1, ...points.map((p) => num(p?.[valueKey])));
  const total = points.reduce((sum, p) => sum + num(p?.[valueKey]), 0);
  const day = (p) => String(p?.date ?? '').slice(5);
  return (
    <Card testID={testID}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: spacing.md }}>
        <Text style={{ color: colors.text, fontSize: fontSize.lg, fontWeight: '600' }}>{title}</Text>
        <Text style={{ color: colors.textDim, fontSize: fontSize.xs, textTransform: 'uppercase', letterSpacing: 1 }}>{tag}</Text>
      </View>
      {points.length === 0 ? (
        <Text style={{ color: colors.textMuted, textAlign: 'center', paddingVertical: 24 }}>No usage yet in this period</Text>
      ) : (
        <>
          <Text style={{ color: colors.textDim, fontSize: fontSize.xs, marginBottom: 6 }}>
            {`Total ${fmtInt(total)} · peak ${fmtInt(max)}`}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 2, height: CHART_HEIGHT }}>
            {points.map((p, i) => (
              <View key={`${p?.date ?? ''}-${i}`}
                style={{ flex: 1, height: Math.max(3, Math.round((num(p?.[valueKey]) / max) * CHART_HEIGHT)), backgroundColor: colors.primary, borderRadius: 3 }} />
            ))}
          </View>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 }}>
            <Text style={{ color: colors.textDim, fontSize: 9 }}>{day(points[0])}</Text>
            {points.length > 1 ? <Text style={{ color: colors.textDim, fontSize: 9 }}>{day(points[points.length - 1])}</Text> : null}
          </View>
        </>
      )}
    </Card>
  );
}

function InsightRow({ label, value, last }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 8, borderBottomWidth: last ? 0 : 1, borderColor: colors.border + '80' }}>
      <Text style={{ color: colors.textMuted, fontSize: fontSize.sm }}>{label}</Text>
      <Text style={{ color: colors.text, fontSize: fontSize.sm, fontWeight: '500' }}>{String(value)}</Text>
    </View>
  );
}

// "What credits cost": per-service credit prices grouped by category.
function CreditRates({ pricing, onRecharge }) {
  const services = (Array.isArray(pricing?.services) ? pricing.services : [])
    .filter((x) => x && num(x.credit_cost) > 0);
  if (services.length === 0) return null;
  const groups = {};
  services.forEach((x) => {
    const cat = String(x.category || 'other');
    (groups[cat] = groups[cat] || []).push(x);
  });
  const perUsd = num(pricing?.credits_per_usd);
  return (
    <Card testID="usage-credit-rates">
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
        <Text style={{ color: colors.text, fontSize: fontSize.md, fontWeight: '600' }}>What credits cost</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          {perUsd > 0 ? <Text style={{ color: colors.textDim, fontSize: fontSize.xs }}>{`${fmtInt(perUsd)} credits per $1 ·`}</Text> : null}
          <TouchableOpacity onPress={onRecharge} testID="usage-recharge" hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
            <Text style={{ color: colors.primary, fontSize: fontSize.xs, fontWeight: '500' }}>Recharge</Text>
          </TouchableOpacity>
        </View>
      </View>
      {Object.entries(groups).map(([cat, items]) => (
        <View key={cat} style={{ marginTop: 6 }}>
          <Text style={{ color: colors.primary, fontSize: fontSize.xs, textTransform: 'uppercase', letterSpacing: 1, marginBottom: 2 }}>{cat}</Text>
          {items.map((x, i) => (
            <View key={`${x.service_key ?? i}`} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 3 }}>
              <Text style={{ color: colors.textMuted, fontSize: fontSize.sm, flex: 1 }}>{String(x.description || x.service_key || '')}</Text>
              <Text style={{ color: colors.text, fontSize: fontSize.sm, fontWeight: '500' }}>{String(x.credit_cost)}</Text>
            </View>
          ))}
        </View>
      ))}
    </Card>
  );
}
