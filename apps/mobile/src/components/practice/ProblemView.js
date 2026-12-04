import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  View, Text, ScrollView, TouchableOpacity, TextInput, ActivityIndicator, Image, Linking,
  KeyboardAvoidingView, Platform,
} from 'react-native';
import Markdown from 'react-native-markdown-display';
import * as ImagePicker from 'expo-image-picker';
import {
  ArrowLeft, Play, CheckCircle2, XCircle, Coins, Database, ListChecks, PencilRuler, Lightbulb, Lock,
  History, Video, Calculator, ImagePlus, Camera, X, RotateCcw, Trophy,
} from 'lucide-react-native';
import api from '../../api';
import { errorDetail, isOutOfCredits } from '../../apiError';
import { syncWalletBalance } from '../../walletSync';
import { evaluateArithmetic } from '../../utils/safeArithmetic';
import { Card, Button } from '../UI';
import {
  Badge, DifficultyBadge, Loading, ErrorCard, CreditsNotice, InfoNote, Collapsible, SegmentTabs, Chip,
  mdStyles, asText, asArray, MONO,
} from '../Extras';
import { colors, spacing, fontSize, radii } from '../../theme';
import { LANGUAGE_LABEL, topicLabel, normalizeCode, insertAt, codeForLanguageSwitch } from './codeUtils';

const APPLIES_TO_LABEL = { diagram: 'Diagram', calculation: 'Calculation' };
const ROSE = '#f43f5e';
// The backend caps the base64 payload at 8,000,000 characters.
const MAX_DIAGRAM_BASE64 = 7_500_000;
const EDITOR_KEYS = [
  { label: 'tab', snippet: '    ' },
  ...['(', ')', '[', ']', '{', '}', ':', ';', '=', '"', "'", '<', '>', '_', '#', '*'].map((s) => ({ label: s, snippet: s })),
];

function jsonText(v) {
  if (typeof v === 'string') return JSON.stringify(v);
  try { return JSON.stringify(v) ?? String(v); } catch { return String(v); }
}

function when(iso) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString();
}

function SqlTable({ name, columns, rows }) {
  const cols = asArray(columns);
  const data = asArray(rows);
  return (
    <View style={{ borderWidth: 1, borderColor: colors.border, borderRadius: radii.md, overflow: 'hidden' }}>
      {name ? (
        <Text style={{ color: colors.text, fontSize: fontSize.xs, fontWeight: '600', padding: 8, backgroundColor: colors.surfaceElevated }}>
          {asText(name)}
        </Text>
      ) : null}
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <View>
          <View style={{ flexDirection: 'row', borderBottomWidth: 1, borderColor: colors.border }}>
            {cols.map((c, i) => (
              <Text key={i} style={{ width: 110, padding: 8, color: colors.textMuted, fontSize: fontSize.xs, fontFamily: MONO, fontWeight: '600' }}>
                {asText(c)}
              </Text>
            ))}
          </View>
          {data.length === 0 ? (
            <Text style={{ padding: 8, color: colors.textDim, fontSize: fontSize.xs, fontStyle: 'italic' }}>(no rows)</Text>
          ) : data.map((row, i) => (
            <View key={i} style={{ flexDirection: 'row', borderBottomWidth: i === data.length - 1 ? 0 : 1, borderColor: colors.border }}>
              {asArray(row).map((v, j) => (
                <Text
                  key={j}
                  style={{
                    width: 110, padding: 8, fontSize: fontSize.xs, fontFamily: MONO,
                    color: v == null ? colors.textDim : colors.text, fontStyle: v == null ? 'italic' : 'normal',
                  }}
                >
                  {v == null ? 'NULL' : asText(v)}
                </Text>
              ))}
            </View>
          ))}
        </View>
      </ScrollView>
    </View>
  );
}

function Hints({ hints }) {
  const list = asArray(hints);
  if (!list.length) return null;
  return (
    <View testID="practice-hints">
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 4 }}>
        <Lightbulb size={15} color={colors.warning} />
        <Text style={{ color: colors.text, fontSize: fontSize.sm, fontWeight: '600' }}>Hints</Text>
      </View>
      {list.map((h, i) => (
        <Collapsible key={i} title={`Hint ${i + 1}`} testID={`practice-hint-${i}`}>
          <Text style={{ color: colors.textMuted, fontSize: fontSize.sm, lineHeight: 20 }}>{asText(h)}</Text>
        </Collapsible>
      ))}
    </View>
  );
}

function TitleRow({ problem, TypeIcon, typeLabel }) {
  const tags = asArray(problem.tags);
  return (
    <View style={{ gap: 8 }}>
      <Text style={{ color: colors.text, fontSize: fontSize.xl, fontWeight: '700' }}>{asText(problem.title)}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
        <DifficultyBadge difficulty={problem.difficulty} />
        {typeLabel ? <Badge label={typeLabel} Icon={TypeIcon} /> : null}
        {tags.map((t) => <Badge key={asText(t)} label={topicLabel(t)} color={colors.textDim} />)}
      </View>
    </View>
  );
}

function CreditsLine({ result }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
      <Coins size={12} color={colors.textDim} />
      <Text style={{ color: colors.textDim, fontSize: fontSize.xs }}>
        -{asText(result?.credits_used ?? 0)} credits
        {result?.balance != null ? ` · balance ${asText(result.balance)}` : ''}
      </Text>
    </View>
  );
}

export default function ProblemView({ problemId, contestId, navigation, onBack, onExitContest }) {
  const [problem, setProblem] = useState(null);
  const [language, setLanguage] = useState('python');
  const [code, setCode] = useState('');
  const [loadingProblem, setLoadingProblem] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [running, setRunning] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState(null);
  const [resultMode, setResultMode] = useState(null); // 'run' | 'submit' | 'contest'
  const [error, setError] = useState('');
  const [needCredits, setNeedCredits] = useState(false);
  const [notice, setNotice] = useState(null); // { tone, text }
  const [submissions, setSubmissions] = useState(null);
  const [loadingSubmissions, setLoadingSubmissions] = useState(false);
  const [submissionsError, setSubmissionsError] = useState('');
  const [expandedSubmission, setExpandedSubmission] = useState(null);
  const [tab, setTab] = useState('description');

  const [selectedOption, setSelectedOption] = useState(null);
  const [mcqResult, setMcqResult] = useState(null);

  const [designAnswer, setDesignAnswer] = useState('');
  const [designDiagram, setDesignDiagram] = useState(null); // { uri, base64 }
  const [diagramNote, setDiagramNote] = useState('');
  const [designCalculation, setDesignCalculation] = useState('');
  const [designResult, setDesignResult] = useState(null);

  const selectionRef = useRef({ start: 0, end: 0 });
  const [forcedSelection, setForcedSelection] = useState(null);

  const questionType = problem?.question_type || 'code';

  useEffect(() => {
    if (!problemId) return undefined;
    let cancelled = false;
    setLoadingProblem(true);
    setProblem(null);
    setLoadError('');
    setResult(null);
    setResultMode(null);
    setError('');
    setNeedCredits(false);
    setNotice(null);
    setSubmissions(null);
    setSubmissionsError('');
    setExpandedSubmission(null);
    setSelectedOption(null);
    setMcqResult(null);
    setDesignAnswer('');
    setDesignDiagram(null);
    setDiagramNote('');
    setDesignCalculation('');
    setDesignResult(null);
    setTab('description');
    (async () => {
      try {
        const { data } = await api.get(`/practice/problems/${problemId}`);
        if (cancelled) return;
        if (!data || typeof data !== 'object') throw new Error('bad response');
        setProblem(data);
        const firstLang = asArray(data.languages)[0] || 'python';
        setLanguage(firstLang);
        setCode(data.starter_code?.[firstLang] || '');
      } catch (e) {
        if (!cancelled) setLoadError(errorDetail(e, 'Failed to load problem'));
      } finally {
        if (!cancelled) setLoadingProblem(false);
      }
    })();
    return () => { cancelled = true; };
  }, [problemId, reloadKey]);

  const fail = (e, fallback) => {
    if (isOutOfCredits(e)) {
      setNeedCredits(true);
      return;
    }
    setError(errorDetail(e, fallback));
  };

  const changeLanguage = (lang) => {
    if (lang === language) return;
    setCode(codeForLanguageSwitch(problem, language, lang, code));
    setLanguage(lang);
  };

  const resetStarter = () => {
    if (problem) setCode(problem.starter_code?.[language] || '');
  };

  const insertSnippet = (snippet) => {
    const next = insertAt(code, selectionRef.current, snippet);
    setCode(next.text);
    selectionRef.current = { start: next.caret, end: next.caret };
    setForcedSelection({ start: next.caret, end: next.caret });
  };

  const begin = () => {
    setResult(null);
    setError('');
    setNeedCredits(false);
    setNotice(null);
  };

  const run = async () => {
    if (!problem || running || submitting) return;
    if (!code.trim()) { setError('Write some code first.'); return; }
    setRunning(true);
    begin();
    try {
      const { data } = await api.post(`/practice/problems/${problem.id}/run`, { code, language });
      setResult(data);
      setResultMode('run');
      setNotice(data?.all_passed
        ? { tone: 'success', text: `Sample tests passed (${asText(data.total)}/${asText(data.total)}). Free, no credits used.` }
        : { tone: 'error', text: `${asText(data?.passed_count ?? 0)}/${asText(data?.total ?? 0)} sample tests passed` });
    } catch (e) {
      fail(e, 'Run failed');
    } finally {
      setRunning(false);
    }
  };

  const submit = async () => {
    if (!problem || submitting || running) return;
    if (!code.trim()) { setError('Write some code first.'); return; }
    setSubmitting(true);
    begin();
    try {
      // Contest mode only reroutes code problems, exactly like the web editor.
      const inContest = Boolean(contestId) && questionType === 'code';
      const url = inContest
        ? `/contest/${contestId}/problems/${problem.id}/submit`
        : `/practice/problems/${problem.id}/submit`;
      const { data } = await api.post(url, { code, language });
      setResult(data);
      setResultMode(inContest ? 'contest' : 'submit');
      setSubmissions(null);
      if (!inContest) syncWalletBalance(data?.balance);
      const passed = asText(data?.passed_count ?? 0);
      const total = asText(data?.total ?? 0);
      if (inContest) {
        setNotice(data?.all_passed
          ? { tone: 'success', text: `All ${total} tests passed! Counted on the contest leaderboard. Free.` }
          : { tone: 'error', text: `${passed}/${total} tests passed. Free, try again.` });
      } else {
        setNotice(data?.all_passed
          ? { tone: 'success', text: `All ${total} tests passed! -${asText(data?.credits_used ?? 0)} credits` }
          : { tone: 'error', text: `${passed}/${total} tests passed. -${asText(data?.credits_used ?? 0)} credits` });
      }
    } catch (e) {
      fail(e, 'Submission failed');
    } finally {
      setSubmitting(false);
    }
  };

  const submitMcq = async () => {
    if (!problem || !selectedOption || submitting) return;
    setSubmitting(true);
    setError('');
    setNeedCredits(false);
    try {
      const { data } = await api.post(`/practice/problems/${problem.id}/submit-mcq`, {
        selected_option_id: selectedOption,
      });
      setMcqResult(data || {});
    } catch (e) {
      fail(e, 'Submission failed');
    } finally {
      setSubmitting(false);
    }
  };

  const submitDesign = async () => {
    if (!problem || !designAnswer.trim() || submitting) return;
    setSubmitting(true);
    setError('');
    setNeedCredits(false);
    setNotice(null);
    setDesignResult(null);
    try {
      const payload = { answer_text: designAnswer };
      if (problem.supports_diagram && designDiagram?.base64) {
        payload.diagram = { image_base64: designDiagram.base64 };
      }
      if (problem.supports_calculation && designCalculation.trim()) payload.calculation_text = designCalculation;
      const { data } = await api.post(`/practice/problems/${problem.id}/submit-design`, payload);
      setDesignResult(data || {});
      syncWalletBalance(data?.balance);
    } catch (e) {
      fail(e, 'Grading failed');
    } finally {
      setSubmitting(false);
    }
  };

  const loadSubmissions = async () => {
    if (!problem || loadingSubmissions) return;
    setLoadingSubmissions(true);
    setSubmissionsError('');
    try {
      const { data } = await api.get(`/practice/problems/${problem.id}/submissions`);
      setSubmissions(asArray(data?.items));
    } catch (e) {
      setSubmissionsError(errorDetail(e, 'Failed to load submissions'));
    } finally {
      setLoadingSubmissions(false);
    }
  };

  const onTab = (v) => {
    setTab(v);
    if (v === 'submissions' && submissions === null) loadSubmissions();
  };

  const pickDiagram = async (fromCamera) => {
    setDiagramNote('');
    try {
      if (fromCamera) {
        const perm = await ImagePicker.requestCameraPermissionsAsync();
        if (!perm?.granted) {
          setDiagramNote('Allow camera access to photograph your diagram.');
          return;
        }
      }
      const opts = { mediaTypes: ['images'], quality: 0.5, base64: true };
      const res = fromCamera
        ? await ImagePicker.launchCameraAsync(opts)
        : await ImagePicker.launchImageLibraryAsync(opts);
      if (!res || res.canceled) return;
      const asset = res.assets?.[0];
      if (!asset?.base64) {
        setDiagramNote('Could not read that image. Try another one.');
        return;
      }
      if (asset.base64.length > MAX_DIAGRAM_BASE64) {
        setDiagramNote('That image is too large. Pick a smaller one or crop it.');
        return;
      }
      setDesignDiagram({ uri: asset.uri, base64: asset.base64 });
    } catch {
      setDiagramNote('Could not open the image picker.');
    }
  };

  const calcResult = useMemo(() => {
    const last = [...designCalculation.split('\n')].reverse().find((l) => l.trim());
    if (!last) return null;
    try { return evaluateArithmetic(last); } catch { return null; }
  }, [designCalculation]);

  const sqlEntry = questionType === 'sql' && result ? asArray(result.results)[0] : null;
  const isCodeLike = questionType === 'code' || questionType === 'sql';
  const busy = running || submitting;

  const backRow = (
    <TouchableOpacity
      onPress={onBack}
      testID="practice-back-btn"
      style={{ flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', paddingVertical: 4 }}
    >
      <ArrowLeft size={16} color={colors.primary} />
      <Text style={{ color: colors.primary, fontSize: fontSize.sm, fontWeight: '500' }}>All problems</Text>
    </TouchableOpacity>
  );

  const contestBanner = contestId ? (
    <View
      testID="practice-contest-banner"
      style={{
        borderWidth: 1, borderColor: colors.primary + '55', backgroundColor: colors.primaryDim,
        borderRadius: radii.lg, padding: spacing.md, gap: 8,
      }}
    >
      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-start' }}>
        <Trophy size={16} color={colors.primary} style={{ marginTop: 2 }} />
        <Text style={{ color: colors.text, fontSize: fontSize.sm, flex: 1 }}>
          Contest mode: Submit counts on the contest leaderboard and is free. Run is also free.
        </Text>
      </View>
      <TouchableOpacity onPress={onExitContest} testID="practice-contest-back">
        <Text style={{ color: colors.primary, fontSize: fontSize.sm, fontWeight: '600' }}>Back to contest</Text>
      </TouchableOpacity>
    </View>
  ) : null;

  const feedback = (
    <>
      {needCredits ? <CreditsNotice navigation={navigation} testID="practice-credits-notice" /> : null}
      <ErrorCard message={error} testID="practice-submit-error" />
      {notice ? <InfoNote text={notice.text} tone={notice.tone} testID="practice-notice" /> : null}
    </>
  );

  const description = problem ? (
    <Markdown style={mdStyles}>{asText(problem.description)}</Markdown>
  ) : null;

  const renderDescriptionTab = () => (
    <View style={{ gap: spacing.md }}>
      {description}

      {questionType === 'sql' && asArray(problem.tables).length > 0 ? (
        <View testID="practice-sql-tables" style={{ gap: 8 }}>
          <Text style={{ color: colors.text, fontSize: fontSize.sm, fontWeight: '600' }}>Sample data</Text>
          {asArray(problem.tables).map((t, i) => (
            <SqlTable key={asText(t?.name) || i} name={t?.name} columns={t?.columns} rows={t?.rows} />
          ))}
          {problem.order_sensitive ? (
            <Text style={{ color: colors.textDim, fontSize: fontSize.xs }}>
              Row order matters for this problem. The same rows in a different order will be marked incorrect.
            </Text>
          ) : null}
        </View>
      ) : null}

      {asArray(problem.examples).map((ex, i) => (
        <View
          key={i}
          testID={`practice-example-${i}`}
          style={{ borderWidth: 1, borderColor: colors.border, borderRadius: radii.md, backgroundColor: colors.surfaceElevated, padding: spacing.md, gap: 4 }}
        >
          <Text style={{ color: colors.text, fontSize: fontSize.sm, fontWeight: '600' }}>Example {i + 1}</Text>
          <Text style={{ color: colors.text, fontSize: fontSize.xs, fontFamily: MONO }}>
            <Text style={{ color: colors.textMuted }}>Input: </Text>{asText(ex?.input)}
          </Text>
          <Text style={{ color: colors.text, fontSize: fontSize.xs, fontFamily: MONO }}>
            <Text style={{ color: colors.textMuted }}>Output: </Text>{asText(ex?.output)}
          </Text>
          {ex?.explanation ? (
            <Text style={{ color: colors.text, fontSize: fontSize.xs, fontFamily: MONO }}>
              <Text style={{ color: colors.textMuted }}>Explanation: </Text>{asText(ex.explanation)}
            </Text>
          ) : null}
        </View>
      ))}

      {asArray(problem.constraints).length > 0 ? (
        <View style={{ gap: 4 }}>
          <Text style={{ color: colors.text, fontSize: fontSize.sm, fontWeight: '600' }}>Constraints</Text>
          {asArray(problem.constraints).map((c, i) => (
            <Text key={i} style={{ color: colors.textMuted, fontSize: fontSize.xs, fontFamily: MONO }}>• {asText(c)}</Text>
          ))}
        </View>
      ) : null}

      <Hints hints={problem.hints} />

      <Button title="Start coding" onPress={() => onTab('code')} testID="practice-start-coding" />
    </View>
  );

  const renderSolutionTab = () => (
    <View testID="practice-tab-solution-content" style={{ gap: spacing.md }}>
      {problem.solution_writeup ? (
        <Markdown style={mdStyles}>{asText(problem.solution_writeup)}</Markdown>
      ) : (
        <Text style={{ color: colors.textMuted, fontSize: fontSize.sm }}>No editorial written for this problem yet.</Text>
      )}
      {asArray(problem.video_links).length > 0 ? (
        <View testID="practice-video-links" style={{ gap: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Video size={16} color={colors.destructive} />
            <Text style={{ color: colors.text, fontSize: fontSize.sm, fontWeight: '600' }}>Video walkthroughs</Text>
          </View>
          {asArray(problem.video_links).map((v, i) => (
            <TouchableOpacity
              key={asText(v?.video_id) || i}
              onPress={() => { if (typeof v?.url === 'string') Linking.openURL(v.url).catch(() => {}); }}
              style={{ flexDirection: 'row', gap: 10, borderWidth: 1, borderColor: colors.border, borderRadius: radii.md, overflow: 'hidden' }}
            >
              {typeof v?.thumbnail === 'string' && v.thumbnail ? (
                <Image source={{ uri: v.thumbnail }} style={{ width: 120, height: 68, backgroundColor: colors.surfaceElevated }} />
              ) : null}
              <View style={{ flex: 1, paddingVertical: 6, paddingRight: 8 }}>
                <Text numberOfLines={2} style={{ color: colors.text, fontSize: fontSize.xs, fontWeight: '500' }}>{asText(v?.title)}</Text>
                <Text numberOfLines={1} style={{ color: colors.textDim, fontSize: fontSize.xs, marginTop: 2 }}>{asText(v?.channel)}</Text>
              </View>
            </TouchableOpacity>
          ))}
          <Text style={{ color: colors.textDim, fontSize: fontSize.xs }}>
            Links to external YouTube videos, not affiliated with or verified by us.
          </Text>
        </View>
      ) : null}
    </View>
  );

  const renderSubmissionsTab = () => (
    <View testID="practice-tab-submissions-content" style={{ gap: 8 }}>
      {loadingSubmissions ? (
        <Loading label="Loading submissions…" />
      ) : submissionsError ? (
        <ErrorCard message={submissionsError} onRetry={loadSubmissions} testID="practice-submissions-error" />
      ) : !asArray(submissions).length ? (
        <View style={{ alignItems: 'center', gap: 8, paddingVertical: 24 }}>
          <History size={20} color={colors.textDim} />
          <Text style={{ color: colors.textMuted, fontSize: fontSize.sm, textAlign: 'center' }}>
            No submissions yet. Hit Submit once you've got something working.
          </Text>
        </View>
      ) : asArray(submissions).map((s, i) => {
        const id = s?.id ?? i;
        const open = expandedSubmission === id;
        return (
          <View key={id} style={{ borderWidth: 1, borderColor: colors.border, borderRadius: radii.md }}>
            <TouchableOpacity
              testID={`practice-submission-${id}`}
              onPress={() => setExpandedSubmission(open ? null : id)}
              style={{ padding: 10, gap: 4 }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                {s?.all_passed ? <CheckCircle2 size={14} color={colors.success} /> : <XCircle size={14} color={ROSE} />}
                <Text style={{ color: colors.text, fontSize: fontSize.sm, fontWeight: '500' }}>
                  {asText(s?.passed_count ?? 0)}/{asText(s?.total ?? 0)} passed
                </Text>
                {s?.language ? <Badge label={LANGUAGE_LABEL[s.language] || s.language} /> : null}
              </View>
              <Text style={{ color: colors.textDim, fontSize: fontSize.xs }}>{when(s?.created_at)}</Text>
            </TouchableOpacity>
            {open ? (
              <ScrollView horizontal style={{ borderTopWidth: 1, borderColor: colors.border }}>
                <Text selectable style={{ color: colors.text, fontFamily: MONO, fontSize: fontSize.xs, padding: 10 }}>
                  {asText(s?.code)}
                </Text>
              </ScrollView>
            ) : null}
          </View>
        );
      })}
    </View>
  );

  const renderCodeResults = () => (
    <Card testID="practice-results" style={{ gap: spacing.md }}>
      <View style={{ gap: 4 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          {result.all_passed ? <CheckCircle2 size={18} color={colors.success} /> : <XCircle size={18} color={ROSE} />}
          <Text testID="practice-pass-summary" style={{ color: colors.text, fontSize: fontSize.md, fontWeight: '600' }}>
            {asText(result.passed_count ?? 0)}/{asText(result.total ?? 0)} passed
          </Text>
        </View>
        {resultMode === 'contest' ? (
          <Text style={{ color: colors.textDim, fontSize: fontSize.xs }}>
            contest submission · free
            {result.points_awarded != null ? ` · ${asText(result.points_awarded)} pts` : ''}
            {result.attempts_left != null ? ` · ${asText(result.attempts_left)} attempt(s) left` : ''}
          </Text>
        ) : resultMode === 'submit' ? (
          <CreditsLine result={result} />
        ) : (
          <Text style={{ color: colors.textDim, fontSize: fontSize.xs }}>sample tests only · free</Text>
        )}
      </View>
      {asArray(result.results).map((r, i) => {
        const idx = Number.isFinite(r?.index) ? r.index : i;
        const tone = r?.passed ? colors.success : ROSE;
        return (
          <View
            key={idx}
            testID={`practice-test-${idx}`}
            style={{ borderWidth: 1, borderColor: tone + '55', backgroundColor: tone + '12', borderRadius: radii.md, padding: 10, gap: 4 }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              {r?.passed ? <CheckCircle2 size={14} color={colors.success} /> : <XCircle size={14} color={ROSE} />}
              <Text style={{ color: colors.text, fontSize: fontSize.sm, fontWeight: '500' }}>Test case {idx + 1}</Text>
              {r?.hidden ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
                  <Lock size={11} color={colors.textDim} />
                  <Text style={{ color: colors.textDim, fontSize: fontSize.xs }}>hidden</Text>
                </View>
              ) : null}
            </View>
            {r?.hidden ? (
              <Text style={{ color: colors.textMuted, fontSize: fontSize.xs, fontStyle: 'italic' }}>
                {r.passed ? 'Passed.' : 'Failed. Details are hidden for this test case.'}
              </Text>
            ) : (
              <View style={{ gap: 2 }}>
                <Text style={{ color: colors.textMuted, fontSize: fontSize.xs, fontFamily: MONO }}>input: {jsonText(r?.input)}</Text>
                <Text style={{ color: colors.textMuted, fontSize: fontSize.xs, fontFamily: MONO }}>expected: {jsonText(r?.expected)}</Text>
                <Text style={{ color: colors.textMuted, fontSize: fontSize.xs, fontFamily: MONO }}>actual: {asText(r?.actual_raw) || '(no output)'}</Text>
                {r?.stderr ? (
                  <Text style={{ color: ROSE, fontSize: fontSize.xs, fontFamily: MONO }}>{asText(r.stderr).slice(0, 500)}</Text>
                ) : null}
              </View>
            )}
          </View>
        );
      })}
    </Card>
  );

  const renderSqlResults = () => (
    <Card testID="practice-sql-results" style={{ gap: spacing.md }}>
      <View style={{ gap: 4 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          {sqlEntry.passed ? <CheckCircle2 size={18} color={colors.success} /> : <XCircle size={18} color={ROSE} />}
          <Text style={{ color: colors.text, fontSize: fontSize.md, fontWeight: '600' }}>{sqlEntry.passed ? 'Correct' : 'Incorrect'}</Text>
        </View>
        {resultMode === 'submit' ? <CreditsLine result={result} /> : (
          <Text style={{ color: colors.textDim, fontSize: fontSize.xs }}>free · not recorded</Text>
        )}
      </View>
      {sqlEntry.error ? (
        <ErrorCard message={asText(sqlEntry.error)} />
      ) : (
        <>
          <View style={{ gap: 6 }}>
            <Text style={{ color: colors.textMuted, fontSize: fontSize.xs, fontWeight: '600' }}>Your result</Text>
            <SqlTable columns={sqlEntry.columns} rows={sqlEntry.actual_rows} />
          </View>
          <View style={{ gap: 6 }}>
            <Text style={{ color: colors.textMuted, fontSize: fontSize.xs, fontWeight: '600' }}>Expected result</Text>
            <SqlTable columns={sqlEntry.columns} rows={sqlEntry.expected_rows} />
          </View>
        </>
      )}
      {sqlEntry.order_sensitive ? (
        <Text style={{ color: colors.textDim, fontSize: fontSize.xs }}>Row order matters for this problem.</Text>
      ) : null}
    </Card>
  );

  const renderCodeTab = () => (
    <View style={{ gap: spacing.md }}>
      {questionType === 'sql' ? (
        <Text style={{ color: colors.text, fontSize: fontSize.sm, fontWeight: '600' }}>SQL</Text>
      ) : (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} testID="practice-language-select">
          <View style={{ flexDirection: 'row', gap: 6 }}>
            {asArray(problem.languages).map((l) => (
              <Chip
                key={asText(l)}
                label={LANGUAGE_LABEL[l] || asText(l)}
                active={l === language}
                onPress={() => changeLanguage(l)}
                testID={`practice-language-${asText(l)}`}
              />
            ))}
          </View>
        </ScrollView>
      )}

      <View style={{ borderWidth: 1, borderColor: colors.border, borderRadius: radii.lg, overflow: 'hidden', backgroundColor: '#0d0d14' }}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="always"
          style={{ borderBottomWidth: 1, borderColor: colors.border, backgroundColor: colors.surface }}
        >
          <View style={{ flexDirection: 'row', padding: 6, gap: 6 }}>
            {EDITOR_KEYS.map((k) => (
              <TouchableOpacity
                key={k.label}
                onPress={() => insertSnippet(k.snippet)}
                testID={`practice-key-${k.label}`}
                style={{
                  minWidth: 34, height: 30, paddingHorizontal: 8, borderRadius: radii.sm, alignItems: 'center',
                  justifyContent: 'center', backgroundColor: colors.surfaceElevated,
                }}
              >
                <Text style={{ color: colors.text, fontFamily: MONO, fontSize: fontSize.sm }}>{k.label}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </ScrollView>
        <TextInput
          testID="practice-editor"
          value={code}
          onChangeText={(t) => setCode(normalizeCode(t))}
          onSelectionChange={(e) => {
            const sel = e?.nativeEvent?.selection;
            if (sel) selectionRef.current = sel;
            if (forcedSelection) setForcedSelection(null);
          }}
          selection={forcedSelection || undefined}
          multiline
          scrollEnabled={false}
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="off"
          spellCheck={false}
          smartInsertDelete={false}
          keyboardAppearance="dark"
          textAlignVertical="top"
          placeholder={questionType === 'sql' ? '-- write your query' : 'Write your solution here'}
          placeholderTextColor={colors.textDim}
          style={{
            minHeight: 320, padding: spacing.md, color: colors.text, fontFamily: MONO, fontSize: 13, lineHeight: 19,
          }}
        />
      </View>

      <View style={{ flexDirection: 'row', gap: 8 }}>
        <TouchableOpacity
          onPress={resetStarter}
          disabled={busy}
          testID="practice-reset-btn"
          style={{
            height: 46, paddingHorizontal: 14, borderRadius: radii.md, borderWidth: 1, borderColor: colors.border,
            alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 6, opacity: busy ? 0.5 : 1,
          }}
        >
          <RotateCcw size={14} color={colors.textMuted} />
          <Text style={{ color: colors.textMuted, fontSize: fontSize.sm }}>Reset</Text>
        </TouchableOpacity>
        <TouchableOpacity
          onPress={run}
          disabled={busy}
          testID="practice-run-btn"
          style={{
            flex: 1, height: 46, borderRadius: radii.md, borderWidth: 1, borderColor: colors.border,
            alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 6, opacity: busy && !running ? 0.5 : 1,
          }}
        >
          {running ? <ActivityIndicator size="small" color={colors.text} /> : <Play size={15} color={colors.text} />}
          <Text style={{ color: colors.text, fontSize: fontSize.md, fontWeight: '500' }}>Run</Text>
        </TouchableOpacity>
        <Button title="Submit" onPress={submit} loading={submitting} disabled={running} style={{ flex: 1 }} testID="practice-submit-btn" />
      </View>
      <Text style={{ color: colors.textDim, fontSize: fontSize.xs }}>
        {questionType === 'sql'
          ? 'Run executes your query against the sample database: free, not recorded.'
          : 'Run checks only the sample tests shown in Examples: free, not recorded.'}
        {' '}Submit runs the real grading and counts toward your progress.
      </Text>

      {feedback}
      {result && questionType === 'code' ? renderCodeResults() : null}
      {result && questionType === 'sql' && sqlEntry ? renderSqlResults() : null}
    </View>
  );

  const renderMcq = () => (
    <Card testID="practice-mcq" style={{ gap: spacing.md }}>
      <TitleRow problem={problem} TypeIcon={ListChecks} typeLabel="Multiple Choice" />
      {description}
      <View testID="practice-mcq-options" style={{ gap: 8 }}>
        {asArray(problem.options).map((opt, i) => {
          const id = opt?.id ?? String(i);
          const isSelected = selectedOption === id;
          const isCorrect = !!mcqResult && id === mcqResult.correct_option_id;
          const isWrongPick = !!mcqResult && isSelected && !mcqResult.passed;
          const borderColor = mcqResult
            ? (isCorrect ? colors.success : isWrongPick ? ROSE : colors.border)
            : (isSelected ? colors.primary : colors.border);
          const backgroundColor = mcqResult
            ? (isCorrect ? colors.successDim : isWrongPick ? ROSE + '20' : 'transparent')
            : (isSelected ? colors.primaryDim : 'transparent');
          return (
            <TouchableOpacity
              key={id}
              disabled={!!mcqResult}
              onPress={() => setSelectedOption(id)}
              testID={`practice-mcq-option-${id}`}
              style={{
                flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderColor, backgroundColor,
                borderRadius: radii.md, paddingHorizontal: 12, paddingVertical: 12,
                opacity: mcqResult && !isCorrect && !isWrongPick ? 0.7 : 1,
              }}
            >
              <View
                style={{
                  height: 16, width: 16, borderRadius: 8, borderWidth: 1, alignItems: 'center', justifyContent: 'center',
                  borderColor: isSelected ? colors.primary : colors.borderStrong,
                }}
              >
                {isSelected ? <View style={{ height: 8, width: 8, borderRadius: 4, backgroundColor: colors.primary }} /> : null}
              </View>
              <Text style={{ color: colors.text, fontSize: fontSize.sm, flex: 1 }}>{asText(opt?.text)}</Text>
              {isCorrect ? <CheckCircle2 size={16} color={colors.success} /> : null}
              {isWrongPick ? <XCircle size={16} color={ROSE} /> : null}
            </TouchableOpacity>
          );
        })}
      </View>

      {feedback}

      {!mcqResult ? (
        <Button
          title="Submit Answer"
          onPress={submitMcq}
          loading={submitting}
          disabled={!selectedOption}
          testID="practice-mcq-submit-btn"
        />
      ) : (
        <View
          testID="practice-mcq-result"
          style={{
            borderWidth: 1, borderRadius: radii.md, padding: spacing.md, gap: 4,
            borderColor: (mcqResult.passed ? colors.success : ROSE) + '55',
            backgroundColor: (mcqResult.passed ? colors.success : ROSE) + '12',
          }}
        >
          <Text style={{ color: mcqResult.passed ? colors.success : ROSE, fontSize: fontSize.sm, fontWeight: '600' }}>
            {mcqResult.passed ? 'Correct!' : 'Not quite. The correct option is highlighted above.'}
          </Text>
          <Text style={{ color: colors.textDim, fontSize: fontSize.xs }}>free · no credits used</Text>
        </View>
      )}

      {problem.solution_writeup ? (
        <Collapsible title="Explanation" testID="practice-mcq-explanation">
          <Markdown style={mdStyles}>{asText(problem.solution_writeup)}</Markdown>
        </Collapsible>
      ) : null}
    </Card>
  );

  const renderDesign = () => (
    <View style={{ gap: spacing.md }}>
      <Card testID="practice-design-statement" style={{ gap: spacing.md }}>
        <TitleRow problem={problem} TypeIcon={PencilRuler} typeLabel="System Design" />
        {description}
        <Hints hints={problem.hints} />
        <View style={{ gap: 6 }} testID="practice-design-rubric">
          <Text style={{ color: colors.text, fontSize: fontSize.sm, fontWeight: '600' }}>Grading rubric</Text>
          {asArray(problem.rubric).map((c, i) => (
            <View key={i} style={{ borderWidth: 1, borderColor: colors.border, borderRadius: radii.md, padding: 10, gap: 4 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Text style={{ color: colors.text, fontSize: fontSize.sm, fontWeight: '500', flex: 1 }}>{asText(c?.criterion)}</Text>
                {APPLIES_TO_LABEL[c?.applies_to] ? <Badge label={APPLIES_TO_LABEL[c.applies_to]} /> : null}
                <Text style={{ color: colors.textDim, fontSize: fontSize.xs }}>max {asText(c?.max_score)}</Text>
              </View>
              {c?.description ? <Text style={{ color: colors.textMuted, fontSize: fontSize.xs }}>{asText(c.description)}</Text> : null}
            </View>
          ))}
        </View>
        {problem.solution_writeup ? (
          <Collapsible title="Key points a strong answer should hit" testID="practice-design-editorial">
            <Markdown style={mdStyles}>{asText(problem.solution_writeup)}</Markdown>
          </Collapsible>
        ) : null}
      </Card>

      {problem.supports_diagram ? (
        <Card style={{ gap: 10 }} testID="practice-design-diagram">
          <Text style={{ color: colors.text, fontSize: fontSize.sm, fontWeight: '600' }}>Architecture diagram</Text>
          <Text style={{ color: colors.textMuted, fontSize: fontSize.xs }}>
            Sketch your design on paper or in any drawing app, then attach a photo of it. It is graded alongside your written answer.
          </Text>
          {designDiagram ? (
            <View>
              <Image
                source={{ uri: designDiagram.uri }}
                resizeMode="contain"
                style={{ width: '100%', height: 200, borderRadius: radii.md, backgroundColor: colors.surfaceElevated }}
              />
              <TouchableOpacity
                onPress={() => setDesignDiagram(null)}
                testID="practice-design-diagram-remove"
                style={{ position: 'absolute', top: 6, right: 6, padding: 6, borderRadius: radii.full, backgroundColor: '#000a' }}
              >
                <X size={14} color="#fff" />
              </TouchableOpacity>
            </View>
          ) : null}
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <TouchableOpacity
              onPress={() => pickDiagram(false)}
              testID="practice-design-diagram-pick"
              style={{ flex: 1, height: 42, borderRadius: radii.md, borderWidth: 1, borderColor: colors.border, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 }}
            >
              <ImagePlus size={15} color={colors.text} />
              <Text style={{ color: colors.text, fontSize: fontSize.sm }}>{designDiagram ? 'Replace image' : 'Choose image'}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => pickDiagram(true)}
              testID="practice-design-diagram-camera"
              style={{ flex: 1, height: 42, borderRadius: radii.md, borderWidth: 1, borderColor: colors.border, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 }}
            >
              <Camera size={15} color={colors.text} />
              <Text style={{ color: colors.text, fontSize: fontSize.sm }}>Take photo</Text>
            </TouchableOpacity>
          </View>
          {diagramNote ? <Text style={{ color: colors.warning, fontSize: fontSize.xs }}>{diagramNote}</Text> : null}
        </Card>
      ) : null}

      {problem.supports_calculation ? (
        <Card style={{ gap: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Calculator size={14} color={colors.text} />
            <Text style={{ color: colors.text, fontSize: fontSize.sm, fontWeight: '600' }}>Back-of-envelope calculations</Text>
          </View>
          <TextInput
            testID="practice-calculation-textarea"
            value={designCalculation}
            onChangeText={setDesignCalculation}
            multiline
            scrollEnabled={false}
            autoCapitalize="none"
            autoCorrect={false}
            maxLength={5000}
            textAlignVertical="top"
            placeholder={'Work out your scale estimates here, e.g.:\n500e6 * 0.1 * 5 / 86400'}
            placeholderTextColor={colors.textDim}
            style={{
              minHeight: 110, borderWidth: 1, borderColor: colors.border, borderRadius: radii.md, padding: spacing.md,
              color: colors.text, fontFamily: MONO, fontSize: fontSize.sm, backgroundColor: colors.surface,
            }}
          />
          {calcResult !== null && calcResult !== undefined ? (
            <Text testID="practice-calculation-live-result" style={{ color: colors.textMuted, fontSize: fontSize.xs }}>
              = {Number(calcResult).toLocaleString(undefined, { maximumFractionDigits: 6 })}
            </Text>
          ) : null}
        </Card>
      ) : null}

      <Card style={{ gap: 10 }}>
        <TextInput
          testID="practice-design-textarea"
          value={designAnswer}
          onChangeText={setDesignAnswer}
          multiline
          scrollEnabled={false}
          maxLength={20000}
          textAlignVertical="top"
          placeholder="Write your design here: cover the architecture, data model, key trade-offs, and edge cases the rubric asks about..."
          placeholderTextColor={colors.textDim}
          style={{
            minHeight: 260, borderWidth: 1, borderColor: colors.border, borderRadius: radii.md, padding: spacing.md,
            color: colors.text, fontSize: fontSize.sm, lineHeight: 20, backgroundColor: colors.surface,
          }}
        />
        <Text style={{ color: colors.textDim, fontSize: fontSize.xs }}>
          Graded against the rubric above. Uses credits.
        </Text>
        <Button
          title="Submit for Grading"
          onPress={submitDesign}
          loading={submitting}
          disabled={!designAnswer.trim()}
          testID="practice-design-submit-btn"
        />
      </Card>

      {feedback}

      {designResult ? (
        <Card testID="practice-design-result" style={{ gap: spacing.md }}>
          <View style={{ gap: 4 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              {designResult.all_passed ? <CheckCircle2 size={18} color={colors.success} /> : <XCircle size={18} color={colors.warning} />}
              <Text style={{ color: colors.text, fontSize: fontSize.md, fontWeight: '600' }}>
                {asText(designResult.total_score ?? 0)}/{asText(designResult.max_total_score ?? 0)} ({asText(designResult.pct ?? 0)}%)
              </Text>
            </View>
            <CreditsLine result={designResult} />
          </View>
          {asArray(designResult.criteria).map((c, i) => (
            <View
              key={i}
              testID={`practice-design-criterion-${i}`}
              style={{ borderWidth: 1, borderColor: colors.border, borderRadius: radii.md, padding: 10, gap: 4 }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Text style={{ color: colors.text, fontSize: fontSize.sm, fontWeight: '500', flex: 1 }}>{asText(c?.criterion)}</Text>
                {APPLIES_TO_LABEL[c?.applies_to] ? <Badge label={APPLIES_TO_LABEL[c.applies_to]} /> : null}
                <Text style={{ color: colors.text, fontSize: fontSize.xs }}>{asText(c?.score)}/{asText(c?.max_score)}</Text>
              </View>
              {c?.feedback ? <Text style={{ color: colors.textMuted, fontSize: fontSize.xs }}>{asText(c.feedback)}</Text> : null}
            </View>
          ))}
          {designResult.overall_feedback ? (
            <View style={{ borderWidth: 1, borderColor: colors.primary + '44', backgroundColor: colors.primaryDim, borderRadius: radii.md, padding: 10, gap: 4 }}>
              <Text style={{ color: colors.text, fontSize: fontSize.sm, fontWeight: '600' }}>Overall feedback</Text>
              <Text style={{ color: colors.textMuted, fontSize: fontSize.xs }}>{asText(designResult.overall_feedback)}</Text>
            </View>
          ) : null}
        </Card>
      ) : null}
    </View>
  );

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView
        contentContainerStyle={{ padding: spacing.md, gap: spacing.md, paddingBottom: spacing.xxl }}
        keyboardShouldPersistTaps="handled"
        testID="practice-problem-view"
      >
        {backRow}
        {contestBanner}

        {loadingProblem ? <Loading label="Loading problem…" testID="practice-problem-loading" /> : null}
        {!loadingProblem && loadError ? (
          <ErrorCard message={loadError} onRetry={() => setReloadKey((k) => k + 1)} testID="practice-load-error" />
        ) : null}

        {problem && isCodeLike ? (
          <>
            <TitleRow
              problem={problem}
              TypeIcon={questionType === 'sql' ? Database : undefined}
              typeLabel={questionType === 'sql' ? 'SQL' : null}
            />
            <SegmentTabs
              testIDPrefix="practice-tab"
              value={tab}
              onChange={onTab}
              tabs={[
                { value: 'description', label: 'Problem' },
                { value: 'code', label: 'Code' },
                { value: 'solution', label: 'Solution' },
                { value: 'submissions', label: 'History' },
              ]}
            />
            {tab === 'description' ? <Card testID="practice-statement">{renderDescriptionTab()}</Card> : null}
            {tab === 'code' ? renderCodeTab() : null}
            {tab === 'solution' ? <Card>{renderSolutionTab()}</Card> : null}
            {tab === 'submissions' ? <Card>{renderSubmissionsTab()}</Card> : null}
          </>
        ) : null}

        {problem && questionType === 'mcq' ? renderMcq() : null}
        {problem && questionType === 'design' ? renderDesign() : null}

        {problem && !isCodeLike && questionType !== 'mcq' && questionType !== 'design' ? (
          <Card>
            <TitleRow problem={problem} />
            <Text style={{ color: colors.textMuted, fontSize: fontSize.sm, marginTop: spacing.md }}>
              This question type is not supported in the app yet. Update the app or open it on the web.
            </Text>
          </Card>
        ) : null}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
