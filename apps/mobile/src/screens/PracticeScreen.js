import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { View, Text, FlatList, TouchableOpacity, BackHandler, RefreshControl } from 'react-native';
import { Search, ChevronRight, Map as MapIcon, X } from 'lucide-react-native';
import api from '../api';
import { errorDetail } from '../apiError';
import ScreenHeader from '../components/ScreenHeader';
import { Input } from '../components/UI';
import { Chip, Badge, DifficultyBadge, Loading, ErrorCard, asText, asArray } from '../components/Extras';
import ProblemView from '../components/practice/ProblemView';
import { QUESTION_TYPE_LABEL, filterProblems, uniqueValues } from '../components/practice/codeUtils';
import { colors, spacing, fontSize, radii } from '../theme';

const DIFFICULTIES = ['Easy', 'Medium', 'Hard'];

/**
 * Practice Engine: the problem bank (search + filters) and, once a problem is
 * picked, its statement / editor / grading view.
 *
 * Route params (all optional), the mobile equivalent of the web page's
 * `?problem=<id>&contest=<id>` query string:
 *   - problemId: open this problem straight away (Roadmap and Contest use it)
 *   - contestId: contest mode, Submit goes to the free contest endpoint
 *   - t:         any changing value, so re-opening the same problem re-triggers
 */
export default function PracticeScreen({ navigation, route }) {
  const params = route?.params || {};
  const requestedId = params.problemId || null;
  const contestId = params.contestId || null;

  const [problems, setProblems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [problemId, setProblemId] = useState(requestedId);

  const [query, setQuery] = useState('');
  const [path, setPath] = useState(null);
  const [difficulty, setDifficulty] = useState(null);
  const [type, setType] = useState(null);

  const load = useCallback(async (isRefresh) => {
    if (isRefresh) setRefreshing(true); else setLoading(true);
    setError('');
    try {
      const { data } = await api.get('/practice/problems');
      setProblems(asArray(data?.items).filter((p) => p && p.id != null));
    } catch (e) {
      setError(errorDetail(e, 'Failed to load problems'));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => { load(false); }, [load]);

  // A new deep link (Roadmap row, Contest problem) replaces whatever is open.
  useEffect(() => {
    if (requestedId) setProblemId(requestedId);
  }, [requestedId, params.t]);

  const closeProblem = useCallback(() => {
    setProblemId(null);
    navigation?.setParams?.({ problemId: null });
  }, [navigation]);

  const exitContest = useCallback(() => {
    setProblemId(null);
    navigation?.setParams?.({ problemId: null, contestId: null });
    navigation?.navigate?.('Contest');
  }, [navigation]);

  // Android hardware back: problem -> list, before leaving the screen.
  useEffect(() => {
    if (!problemId) return undefined;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (navigation?.isFocused && !navigation.isFocused()) return false;
      if (contestId) exitContest(); else closeProblem();
      return true;
    });
    return () => sub?.remove?.();
  }, [problemId, contestId, navigation, closeProblem, exitContest]);

  const paths = useMemo(() => uniqueValues(problems, 'path'), [problems]);
  const types = useMemo(() => {
    const present = uniqueValues(problems.map((p) => ({ t: p.question_type || 'code' })), 't');
    return Object.keys(QUESTION_TYPE_LABEL).filter((k) => present.includes(k));
  }, [problems]);
  const visible = useMemo(
    () => filterProblems(problems, { query, path, difficulty, type }),
    [problems, query, path, difficulty, type],
  );
  const filtersActive = Boolean(query.trim() || path || difficulty || type);
  const clearFilters = () => { setQuery(''); setPath(null); setDifficulty(null); setType(null); };

  if (problemId) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg }} testID="practice-screen">
        <ScreenHeader title="Practice" navigation={navigation} />
        <ProblemView
          problemId={problemId}
          contestId={contestId}
          navigation={navigation}
          onBack={contestId ? exitContest : closeProblem}
          onExitContest={exitContest}
        />
      </View>
    );
  }

  const header = (
    <View style={{ gap: spacing.md, marginBottom: spacing.md }}>
      <View>
        <Text style={{ color: colors.text, fontSize: fontSize.xl, fontWeight: '700' }}>Practice Engine</Text>
        <Text style={{ color: colors.textMuted, fontSize: fontSize.sm, marginTop: 2 }}>
          DSA, SQL, Logical Reasoning, Computer Networks, and System Design. Practice against real graders.
        </Text>
      </View>

      <TouchableOpacity
        onPress={() => navigation?.navigate?.('Roadmap')}
        testID="practice-open-roadmap"
        style={{
          flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderColor: colors.border,
          borderRadius: radii.lg, backgroundColor: colors.card, padding: spacing.md,
        }}
      >
        <MapIcon size={18} color={colors.primary} />
        <View style={{ flex: 1 }}>
          <Text style={{ color: colors.text, fontSize: fontSize.sm, fontWeight: '600' }}>Practice Roadmap</Text>
          <Text style={{ color: colors.textDim, fontSize: fontSize.xs }}>Topic-ordered sheets with your progress and streak</Text>
        </View>
        <ChevronRight size={16} color={colors.textDim} />
      </TouchableOpacity>

      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Search size={16} color={colors.textDim} />
        <Input
          value={query}
          onChangeText={setQuery}
          placeholder="Search by title or topic"
          style={{ flex: 1 }}
          testID="practice-search"
        />
      </View>

      {paths.length > 1 ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }} testID="practice-filter-path">
          <Chip label="All tracks" active={!path} onPress={() => setPath(null)} testID="practice-path-all" />
          {paths.map((p) => (
            <Chip key={p} label={asText(p)} active={path === p} onPress={() => setPath(path === p ? null : p)} testID={`practice-path-${asText(p)}`} />
          ))}
        </View>
      ) : null}

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }} testID="practice-filter-difficulty">
        {DIFFICULTIES.map((d) => (
          <Chip key={d} label={d} active={difficulty === d} onPress={() => setDifficulty(difficulty === d ? null : d)} testID={`practice-difficulty-${d}`} />
        ))}
        {types.length > 1 ? types.map((t) => (
          <Chip key={t} label={QUESTION_TYPE_LABEL[t]} active={type === t} onPress={() => setType(type === t ? null : t)} testID={`practice-type-${t}`} />
        )) : null}
      </View>

      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Text style={{ color: colors.textDim, fontSize: fontSize.xs }} testID="practice-count">
          {visible.length} of {problems.length} problem{problems.length === 1 ? '' : 's'}
        </Text>
        {filtersActive ? (
          <TouchableOpacity onPress={clearFilters} testID="practice-clear-filters" style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            <X size={12} color={colors.primary} />
            <Text style={{ color: colors.primary, fontSize: fontSize.xs }}>Clear filters</Text>
          </TouchableOpacity>
        ) : null}
      </View>

      <ErrorCard message={error} onRetry={() => load(false)} testID="practice-load-error" />
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }} testID="practice-screen">
      <ScreenHeader title="Practice" navigation={navigation} />
      {loading ? (
        <Loading label="Loading problems…" testID="practice-loading" />
      ) : (
        <FlatList
          data={visible}
          keyExtractor={(p) => String(p.id)}
          contentContainerStyle={{ padding: spacing.md, paddingBottom: spacing.xxl }}
          keyboardShouldPersistTaps="handled"
          ListHeaderComponent={header}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load(true)} tintColor={colors.primary} />}
          ItemSeparatorComponent={() => <View style={{ height: 8 }} />}
          ListEmptyComponent={error ? null : (
            <Text style={{ color: colors.textMuted, fontSize: fontSize.sm, textAlign: 'center', paddingVertical: 32 }} testID="practice-empty">
              {problems.length === 0 ? 'No practice problems are available yet. Check back soon.' : 'No problems match these filters.'}
            </Text>
          )}
          renderItem={({ item }) => (
            <TouchableOpacity
              onPress={() => setProblemId(item.id)}
              testID={`practice-row-${item.id}`}
              style={{
                borderWidth: 1, borderColor: colors.border, borderRadius: radii.lg, backgroundColor: colors.card,
                padding: spacing.md, gap: 6,
              }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Text numberOfLines={2} style={{ color: colors.text, fontSize: fontSize.md, fontWeight: '500', flex: 1 }}>
                  {asText(item.title)}
                </Text>
                <ChevronRight size={16} color={colors.textDim} />
              </View>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
                <DifficultyBadge difficulty={item.difficulty} />
                <Badge label={QUESTION_TYPE_LABEL[item.question_type || 'code'] || item.question_type} />
                {item.path ? <Text style={{ color: colors.textDim, fontSize: fontSize.xs }}>{asText(item.path)}</Text> : null}
              </View>
            </TouchableOpacity>
          )}
        />
      )}
    </View>
  );
}
