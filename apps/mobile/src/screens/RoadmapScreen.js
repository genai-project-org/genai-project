import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { View, Text, ScrollView, TouchableOpacity, RefreshControl } from 'react-native';
import { Flame, CheckCircle2, Circle, Info, Building2 } from 'lucide-react-native';
import api from '../api';
import { errorDetail } from '../apiError';
import ScreenHeader from '../components/ScreenHeader';
import { Card } from '../components/UI';
import { Chip, Badge, DifficultyBadge, Loading, ErrorCard, ProgressBar, asText, asArray } from '../components/Extras';
import { QUESTION_TYPE_LABEL } from '../components/practice/codeUtils';
import { colors, spacing, fontSize, radii } from '../theme';

// Bucket by `key` in first-seen order. The API already sorts by
// (path, step, order), so this never re-sorts.
export function groupInOrder(items, key) {
  const out = [];
  const byKey = new Map();
  for (const item of asArray(items)) {
    if (!item || typeof item !== 'object') continue;
    const k = item[key] ?? 'Other';
    if (!byKey.has(k)) {
      const bucket = { [key]: k, items: [] };
      byKey.set(k, bucket);
      out.push(bucket);
    }
    byKey.get(k).items.push(item);
  }
  return out;
}

export default function RoadmapScreen({ navigation }) {
  const [items, setItems] = useState([]);
  const [progress, setProgress] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [selectedCompanies, setSelectedCompanies] = useState([]);
  const [activePath, setActivePath] = useState(null);

  const load = useCallback(async (mode) => {
    if (mode === 'refresh') setRefreshing(true);
    else if (mode !== 'silent') setLoading(true);
    if (mode !== 'silent') setError('');
    try {
      const [roadmapRes, progressRes] = await Promise.all([
        api.get('/practice/roadmap'),
        api.get('/practice/progress'),
      ]);
      setItems(asArray(roadmapRes?.data?.items));
      setProgress(progressRes?.data && typeof progressRes.data === 'object' ? progressRes.data : null);
    } catch (e) {
      if (mode !== 'silent') setError(errorDetail(e, 'Failed to load roadmap'));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => { load('initial'); }, [load]);

  // The drawer keeps this screen mounted, so refresh solved ticks and the
  // streak whenever the user comes back from solving something.
  useEffect(() => {
    // Ignore the focus event that accompanies the first mount.
    const mountedAt = Date.now();
    const unsub = navigation?.addListener?.('focus', () => {
      if (Date.now() - mountedAt < 1500) return;
      load('silent');
    });
    return typeof unsub === 'function' ? unsub : undefined;
  }, [navigation, load]);

  const pathGroups = useMemo(() => groupInOrder(items, 'path'), [items]);

  useEffect(() => {
    if (pathGroups.length === 0) return;
    if (!activePath || !pathGroups.some((g) => g.path === activePath)) setActivePath(pathGroups[0].path);
  }, [pathGroups, activePath]);

  const stepGroups = useMemo(() => {
    const group = pathGroups.find((g) => g.path === activePath);
    return group ? groupInOrder(group.items, 'step') : [];
  }, [pathGroups, activePath]);

  const allCompanies = useMemo(() => {
    const set = new Set();
    for (const item of items) for (const c of asArray(item?.companies)) if (typeof c === 'string') set.add(c);
    return [...set].sort();
  }, [items]);

  const toggleCompany = (c) => {
    setSelectedCompanies((prev) => (prev.includes(c) ? prev.filter((x) => x !== c) : [...prev, c]));
  };

  const visibleStepGroups = useMemo(() => {
    if (selectedCompanies.length === 0) return stepGroups;
    return stepGroups
      .map((g) => ({
        ...g,
        items: g.items.filter((item) => asArray(item.companies).some((c) => selectedCompanies.includes(c))),
      }))
      .filter((g) => g.items.length > 0);
  }, [stepGroups, selectedCompanies]);

  const activePathProgress = useMemo(
    () => asArray(progress?.paths).find((p) => p?.path === activePath) || null,
    [progress, activePath],
  );

  const goToProblem = (id) => navigation?.navigate?.('Practice', { problemId: id, contestId: null, t: Date.now() });

  const streak = Number(progress?.current_streak_days) || 0;

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }} testID="roadmap-screen">
      <ScreenHeader title="Roadmap" navigation={navigation} />
      <ScrollView
        contentContainerStyle={{ padding: spacing.md, gap: spacing.md, paddingBottom: spacing.xxl }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} tintColor={colors.primary} />}
      >
        <View>
          <Text style={{ color: colors.text, fontSize: fontSize.xl, fontWeight: '700' }}>Practice Roadmap</Text>
          <Text style={{ color: colors.textMuted, fontSize: fontSize.sm, marginTop: 2 }}>
            Structured, topic-ordered problem sheets. Track your progress and streak in each.
          </Text>
        </View>

        <ErrorCard message={error} onRetry={() => load('initial')} testID="roadmap-load-error" />

        {loading ? <Loading label="Loading roadmap…" testID="roadmap-loading" /> : (
          <>
            {progress ? (
              <Card testID="roadmap-progress-panel" style={{ gap: spacing.lg }}>
                <View style={{ gap: 6 }}>
                  <Text style={{ color: colors.textDim, fontSize: fontSize.xs, textTransform: 'uppercase', letterSpacing: 1 }}>Overall progress</Text>
                  <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 6 }}>
                    <Text testID="roadmap-total-solved" style={{ color: colors.text, fontSize: fontSize.xxl, fontWeight: '600' }}>
                      {asText(progress.total_solved ?? 0)}
                    </Text>
                    <Text style={{ color: colors.textMuted, fontSize: fontSize.sm }}>/ {asText(progress.total_problems ?? 0)} solved</Text>
                  </View>
                  <ProgressBar pct={progress.overall_pct} />
                </View>
                <View style={{ gap: 6 }}>
                  <Text style={{ color: colors.textDim, fontSize: fontSize.xs, textTransform: 'uppercase', letterSpacing: 1 }}>Current streak</Text>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <Flame size={22} color={streak > 0 ? '#f97316' : colors.textDim} />
                    <Text testID="roadmap-streak" style={{ color: colors.text, fontSize: fontSize.xxl, fontWeight: '600' }}>{streak}</Text>
                    <Text style={{ color: colors.textMuted, fontSize: fontSize.sm }}>day{streak === 1 ? '' : 's'}</Text>
                  </View>
                  <Text style={{ color: colors.textDim, fontSize: fontSize.xs }}>
                    Consecutive days with at least one submission, across every path.
                  </Text>
                </View>
              </Card>
            ) : null}

            {pathGroups.length > 0 ? (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} testID="roadmap-path-tabs">
                <View style={{ flexDirection: 'row', gap: 6 }}>
                  {pathGroups.map((g) => (
                    <Chip
                      key={asText(g.path)}
                      label={asText(g.path)}
                      active={g.path === activePath}
                      onPress={() => setActivePath(g.path)}
                      testID={`roadmap-path-tab-${asText(g.path)}`}
                    />
                  ))}
                </View>
              </ScrollView>
            ) : null}

            {activePathProgress ? (
              <Card testID={`roadmap-path-progress-${asText(activePath)}`} style={{ gap: 10 }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Text style={{ color: colors.text, fontSize: fontSize.sm, fontWeight: '600' }}>{asText(activePath)} progress</Text>
                  <Text style={{ color: colors.textMuted, fontSize: fontSize.sm }}>
                    {asText(activePathProgress.solved ?? 0)} / {asText(activePathProgress.total ?? 0)} solved
                  </Text>
                </View>
                <ProgressBar pct={activePathProgress.pct} />
                {asArray(activePathProgress.steps).map((s, i) => (
                  <View key={asText(s?.step) || i} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }} testID={`roadmap-step-progress-${asText(s?.step)}`}>
                    <Text numberOfLines={1} style={{ width: 120, color: colors.textMuted, fontSize: fontSize.xs }}>{asText(s?.step)}</Text>
                    <View style={{ flex: 1 }}><ProgressBar pct={s?.pct} height={5} /></View>
                    <Text style={{ width: 40, textAlign: 'right', color: colors.text, fontSize: fontSize.xs }}>
                      {asText(s?.solved ?? 0)}/{asText(s?.total ?? 0)}
                    </Text>
                  </View>
                ))}
              </Card>
            ) : null}

            {allCompanies.length > 0 ? (
              <Card testID="roadmap-company-filter" style={{ gap: 10 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Building2 size={15} color={colors.textMuted} />
                  <Text style={{ color: colors.text, fontSize: fontSize.sm, fontWeight: '600', flex: 1 }}>Filter by company</Text>
                  {selectedCompanies.length > 0 ? (
                    <TouchableOpacity onPress={() => setSelectedCompanies([])} testID="roadmap-clear-filter">
                      <Text style={{ color: colors.primary, fontSize: fontSize.xs }}>Clear</Text>
                    </TouchableOpacity>
                  ) : null}
                </View>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                  {allCompanies.map((c) => (
                    <Chip key={c} label={c} active={selectedCompanies.includes(c)} onPress={() => toggleCompany(c)} testID={`roadmap-company-chip-${c}`} />
                  ))}
                </View>
                <View style={{ flexDirection: 'row', gap: 6, alignItems: 'flex-start' }}>
                  <Info size={13} color={colors.textDim} style={{ marginTop: 2 }} />
                  <Text style={{ color: colors.textDim, fontSize: fontSize.xs, flex: 1 }}>
                    Company tags are illustrative topic associations, not verified real interview-frequency data.
                  </Text>
                </View>
              </Card>
            ) : null}

            <View style={{ gap: spacing.lg }} testID={`roadmap-path-content-${asText(activePath)}`}>
              {visibleStepGroups.map((group) => (
                <View key={asText(group.step)} testID={`roadmap-step-${asText(group.step)}`} style={{ gap: 8 }}>
                  <Text style={{ color: colors.textMuted, fontSize: fontSize.xs, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 1 }}>
                    {asText(group.step)}
                  </Text>
                  <View style={{ borderWidth: 1, borderColor: colors.border, borderRadius: radii.lg, backgroundColor: colors.card, overflow: 'hidden' }}>
                    {group.items.map((item, i) => (
                      <TouchableOpacity
                        key={item.id ?? i}
                        onPress={() => item.id != null && goToProblem(item.id)}
                        testID={`roadmap-row-${item.id}`}
                        style={{
                          flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: spacing.md, paddingVertical: 12,
                          borderTopWidth: i === 0 ? 0 : 1, borderColor: colors.border,
                        }}
                      >
                        {item.solved ? (
                          <View testID={`roadmap-solved-${item.id}`}>
                            <CheckCircle2 size={18} color={colors.success} />
                          </View>
                        ) : (
                          <Circle size={18} color={colors.borderStrong} />
                        )}
                        <View style={{ flex: 1, gap: 4 }}>
                          <Text numberOfLines={2} style={{ color: colors.text, fontSize: fontSize.sm, fontWeight: '500' }}>
                            {item.order ? `${asText(item.order)}. ` : ''}{asText(item.title)}
                          </Text>
                          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 5 }}>
                            <Badge label={QUESTION_TYPE_LABEL[item.question_type] || item.question_type} />
                            <DifficultyBadge difficulty={item.difficulty} />
                            {asArray(item.companies).slice(0, 2).map((c) => <Badge key={asText(c)} label={c} color={colors.textDim} />)}
                          </View>
                        </View>
                      </TouchableOpacity>
                    ))}
                  </View>
                </View>
              ))}
              {!error && visibleStepGroups.length === 0 ? (
                <Text style={{ color: colors.textMuted, fontSize: fontSize.sm, textAlign: 'center', paddingVertical: 32 }} testID="roadmap-empty">
                  {items.length === 0
                    ? 'The roadmap is empty right now. Check back soon.'
                    : 'No problems match the selected company filters.'}
                </Text>
              ) : null}
            </View>
          </>
        )}
      </ScrollView>
    </View>
  );
}
