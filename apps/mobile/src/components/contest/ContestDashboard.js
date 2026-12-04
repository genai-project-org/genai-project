import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, TouchableOpacity, ActivityIndicator } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import {
  Trophy, Users, Clock, Download, Award, Code2, Megaphone, Lock, Snowflake, EyeOff, MessageCircleQuestion,
  ScrollText, ChevronRight,
} from 'lucide-react-native';
import api, { API_BASE } from '../../api';
import { errorDetail } from '../../apiError';
import { Card, Button, Input } from '../UI';
import { Badge, DifficultyBadge, InfoNote, asText, asArray } from '../Extras';
import { colors, spacing, fontSize, radii } from '../../theme';

const STATUS_COLOR = {
  draft: colors.textMuted,
  paused: colors.warning,
  upcoming: '#0ea5e9',
  live: colors.success,
  ended: colors.textMuted,
};

export function fmtDuration(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return '0s';
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m ${sec}s`;
  if (m > 0) return `${m}m ${sec}s`;
  return `${sec}s`;
}

export function windowInfo(contest, now) {
  if (!contest) return null;
  const start = new Date(contest.start_at).getTime();
  const end = new Date(contest.end_at).getTime();
  if (contest.status === 'ended') return { label: 'Ended', ms: 0, status: 'ended' };
  if (now < start) return { label: 'Starts in', ms: start - now, status: 'upcoming' };
  if (contest.status === 'paused') return { label: 'Paused. Clock stopped', ms: 0, status: 'paused' };
  if (now > end) return { label: 'Ended', ms: 0, status: 'ended' };
  return { label: 'Ends in', ms: end - now, status: 'live' };
}

function when(iso, timeOnly) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return timeOnly ? d.toLocaleTimeString() : d.toLocaleString();
}

function SectionTitle({ Icon, color = colors.textMuted, children, right }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 10 }}>
      <Icon size={15} color={color} />
      <Text style={{ color: colors.text, fontSize: fontSize.md, fontWeight: '600', flex: 1 }}>{children}</Text>
      {right}
    </View>
  );
}

/**
 * What a registered participant sees: announcements, the countdown, the
 * problem set (each opening in Practice in contest mode), their team, the
 * leaderboard, rules, clarifications and the certificate / stats downloads.
 */
export default function ContestDashboard({ contest, navigation, onRefreshContest }) {
  const contestId = contest.id;
  const [leaderboard, setLeaderboard] = useState(null);
  const [myStats, setMyStats] = useState(null);
  const [announcements, setAnnouncements] = useState([]);
  const [clarifications, setClarifications] = useState([]);
  const [question, setQuestion] = useState('');
  const [askingQ, setAskingQ] = useState(false);
  const [downloading, setDownloading] = useState(null);
  const [note, setNote] = useState(null);
  const [now, setNow] = useState(() => Date.now());
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  // Each panel loads independently so one failing endpoint never blanks the rest.
  const loadExtras = useCallback(async () => {
    const [lb, stats, ann, clar] = await Promise.allSettled([
      api.get(`/contest/${contestId}/leaderboard`),
      api.get(`/contest/${contestId}/my-stats`),
      api.get(`/contest/${contestId}/announcements`),
      api.get(`/contest/${contestId}/clarifications`),
    ]);
    if (!alive.current) return;
    if (lb.status === 'fulfilled') setLeaderboard(lb.value?.data || null);
    if (stats.status === 'fulfilled') setMyStats(stats.value?.data || null);
    if (ann.status === 'fulfilled') setAnnouncements(asArray(ann.value?.data?.items));
    if (clar.status === 'fulfilled') setClarifications(asArray(clar.value?.data?.items));
  }, [contestId]);

  useEffect(() => {
    setLeaderboard(null);
    setMyStats(null);
    setAnnouncements([]);
    setClarifications([]);
    setNote(null);
    loadExtras();
  }, [loadExtras]);

  // Live refresh while the screen is in front; paused when it is not.
  useEffect(() => {
    const t = setInterval(() => {
      if (navigation?.isFocused && !navigation.isFocused()) return;
      loadExtras();
      onRefreshContest?.();
    }, 15000);
    return () => clearInterval(t);
  }, [loadExtras, onRefreshContest, navigation]);

  // Coming back from solving a problem: refresh attempts + standings at once.
  useEffect(() => {
    const unsub = navigation?.addListener?.('focus', () => {
      loadExtras();
      onRefreshContest?.();
    });
    return typeof unsub === 'function' ? unsub : undefined;
  }, [navigation, loadExtras, onRefreshContest]);

  const win = useMemo(() => windowInfo(contest, now), [contest, now]);
  const problems = asArray(contest.problems);
  const rows = asArray(leaderboard?.items);
  const myTeamId = contest.my_team?.id;
  const myRow = rows.find((r) => r?.team_id === myTeamId);
  const settings = contest.settings && typeof contest.settings === 'object' ? contest.settings : {};
  const branding = settings.branding && typeof settings.branding === 'object' ? settings.branding : {};
  const prizes = asArray(settings.prizes);

  const openProblem = (p) => {
    navigation?.navigate?.('Practice', { problemId: p.id, contestId, t: Date.now() });
  };

  const askQuestion = async () => {
    if (!question.trim() || askingQ) return;
    setAskingQ(true);
    setNote(null);
    try {
      await api.post(`/contest/${contestId}/clarifications`, { question: question.trim() });
      setQuestion('');
      const { data } = await api.get(`/contest/${contestId}/clarifications`);
      setClarifications(asArray(data?.items));
      setNote({ tone: 'success', text: 'Question sent to the organisers' });
    } catch (e) {
      setNote({ tone: 'error', text: errorDetail(e, 'Could not send your question') });
    } finally {
      setAskingQ(false);
    }
  };

  const download = async (kind) => {
    if (downloading) return;
    setDownloading(kind);
    setNote(null);
    try {
      const filename = kind === 'certificate' ? `certificate-${contestId}.pdf` : `stats-card-${contestId}.png`;
      const target = `${FileSystem.cacheDirectory}${filename}`;
      const token = require('../../store/store').store.getState().auth.access_token;
      const res = await FileSystem.downloadAsync(`${API_BASE}/contest/${contestId}/${kind}`, target, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res || res.status < 200 || res.status >= 300) {
        await FileSystem.deleteAsync(target, { idempotent: true }).catch(() => {});
        throw new Error('download failed');
      }
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(res.uri, {
          mimeType: kind === 'certificate' ? 'application/pdf' : 'image/png',
          UTI: kind === 'certificate' ? 'com.adobe.pdf' : 'public.png',
        });
      } else {
        setNote({ tone: 'info', text: 'Saved, but sharing is not available on this device.' });
      }
    } catch {
      setNote({ tone: 'error', text: 'Download failed. Make a contest submission first, then try again.' });
    } finally {
      setDownloading(null);
    }
  };

  return (
    <View style={{ gap: spacing.md }} testID="contest-dashboard">
      {announcements.length > 0 ? (
        <Card style={{ borderColor: colors.primary + '55', backgroundColor: colors.primaryDim }} testID="contest-announcements">
          <SectionTitle Icon={Megaphone} color={colors.primary}>Announcements</SectionTitle>
          {announcements.slice(0, 5).map((a, i) => (
            <View key={a?.id ?? i} style={{ marginBottom: 8, gap: 2 }}>
              <Text style={{ color: colors.text, fontSize: fontSize.sm }}>
                {a?.pinned ? <Text style={{ color: colors.primary, fontWeight: '600' }}>Pinned · </Text> : null}
                {asText(a?.text)}
              </Text>
              <Text style={{ color: colors.textDim, fontSize: fontSize.xs }}>{when(a?.created_at, true)}</Text>
            </View>
          ))}
        </Card>
      ) : null}

      <Card testID="contest-window-panel" style={{ gap: 8 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <Text style={{ color: colors.text, fontSize: fontSize.lg, fontWeight: '700', flexShrink: 1 }}>{asText(contest.name)}</Text>
          <Badge label={contest.status} color={STATUS_COLOR[contest.status] || colors.textMuted} />
        </View>
        <Text style={{ color: colors.textDim, fontSize: fontSize.xs }}>
          {when(contest.start_at)} → {when(contest.end_at)}
        </Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }} testID="contest-countdown">
          <Clock size={18} color={colors.primary} />
          <Text style={{ color: colors.text, fontSize: fontSize.lg, fontWeight: '600' }}>
            {win?.status === 'ended' ? 'Contest has ended'
              : win?.status === 'paused' ? win.label
                : `${win?.label}: ${fmtDuration(win?.ms || 0)}`}
          </Text>
        </View>
      </Card>

      <Card testID="contest-problems">
        <SectionTitle Icon={Code2}>Problem set</SectionTitle>
        <View style={{ gap: 8 }}>
          {problems.length === 0 ? (
            <Text style={{ color: colors.textMuted, fontSize: fontSize.sm }}>No problems have been published yet.</Text>
          ) : null}
          {problems.map((p, i) => {
            const max = Number(p?.max_attempts) || 0;
            const used = Number(p?.attempts) || 0;
            const noAttempts = max > 0 && used >= max;
            return (
              <TouchableOpacity
                key={p?.id ?? i}
                disabled={!!p?.locked || p?.id == null}
                onPress={() => openProblem(p)}
                testID={`contest-problem-${p?.id}`}
                style={{
                  flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderColor: colors.border,
                  borderRadius: radii.md, paddingHorizontal: 12, paddingVertical: 10, opacity: p?.locked ? 0.6 : 1,
                }}
              >
                {p?.locked ? <Lock size={14} color={colors.textMuted} /> : null}
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={{ color: colors.text, fontSize: fontSize.sm, fontWeight: '500' }}>
                    {p?.locked ? 'Locked problem' : asText(p?.title) || 'Problem'}
                  </Text>
                  {p?.locked && p?.release_at ? (
                    <Text style={{ color: colors.textDim, fontSize: fontSize.xs }}>
                      Unlocks {when(p.release_at)} ({fmtDuration(new Date(p.release_at).getTime() - now)})
                    </Text>
                  ) : null}
                  {!p?.locked && max > 0 ? (
                    <Text style={{ color: noAttempts ? colors.destructive : colors.textDim, fontSize: fontSize.xs }}>
                      {Math.max(0, max - used)} of {max} attempts left
                    </Text>
                  ) : null}
                </View>
                {Number(p?.points) > 0 ? <Text style={{ color: colors.textMuted, fontSize: fontSize.xs }}>{asText(p.points)} pts</Text> : null}
                <DifficultyBadge difficulty={p?.locked ? null : p?.difficulty} />
                {!p?.locked ? <ChevronRight size={16} color={colors.textDim} /> : null}
              </TouchableOpacity>
            );
          })}
        </View>
        <Text style={{ color: colors.textDim, fontSize: fontSize.xs, marginTop: 10 }}>
          Opens the code editor for that problem. Run checks the samples, Submit grades every test and counts on the
          leaderboard. Free, no credits charged.
        </Text>
      </Card>

      <Card testID="contest-team-panel">
        <SectionTitle Icon={Users}>Your team</SectionTitle>
        <Text style={{ color: colors.text, fontSize: fontSize.lg, fontWeight: '600' }}>{asText(contest.my_team?.name)}</Text>
        <Text style={{ color: colors.textDim, fontSize: fontSize.xs, marginBottom: 6 }}>
          {asArray(contest.my_team?.member_user_ids).length} member(s)
        </Text>
        {myRow ? (
          <>
            {asArray(myRow.members).map((m, i) => (
              <Text key={m?.user_id ?? i} style={{ color: colors.text, fontSize: fontSize.sm }}>{asText(m?.name)}</Text>
            ))}
            <Text style={{ color: colors.textDim, fontSize: fontSize.xs, marginTop: 6 }}>
              Rank #{asText(myRow.rank)} · {asText(myRow.problems_solved ?? 0)}/{problems.length} solved
            </Text>
          </>
        ) : null}
      </Card>

      <Card testID="contest-leaderboard">
        <SectionTitle
          Icon={Trophy}
          color={colors.warning}
          right={leaderboard?.frozen ? <Badge label="Frozen" Icon={Snowflake} testID="contest-lb-frozen" /> : null}
        >
          Leaderboard
        </SectionTitle>
        {leaderboard === null ? (
          <ActivityIndicator color={colors.primary} />
        ) : leaderboard.hidden ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 16 }} testID="contest-lb-hidden">
            <EyeOff size={15} color={colors.textMuted} />
            <Text style={{ color: colors.textMuted, fontSize: fontSize.sm }}>The organisers have hidden the leaderboard for now.</Text>
          </View>
        ) : rows.length === 0 ? (
          <Text style={{ color: colors.textMuted, fontSize: fontSize.sm, textAlign: 'center', paddingVertical: 16 }}>
            No team has solved a problem yet.
          </Text>
        ) : rows.map((row, i) => {
          const mine = row?.team_id === myTeamId;
          const top = Number(row?.rank) <= 5;
          const seconds = Number(leaderboard.mode === 'points' ? row?.total_time_seconds : row?.penalty_seconds) || 0;
          return (
            <View
              key={row?.team_id ?? i}
              testID={`contest-leaderboard-row-${row?.rank}`}
              style={{
                flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 9, paddingHorizontal: 6,
                borderTopWidth: i === 0 ? 0 : 1, borderColor: colors.border, borderRadius: radii.sm,
                backgroundColor: mine ? colors.primaryDim : 'transparent',
              }}
            >
              <Text style={{ width: 32, color: top ? colors.primary : colors.textMuted, fontSize: fontSize.sm, fontWeight: top ? '600' : '400' }}>
                #{asText(row?.rank)}
              </Text>
              <View style={{ flex: 1 }}>
                <Text numberOfLines={1} style={{ color: colors.text, fontSize: fontSize.sm, fontWeight: top ? '600' : '400' }}>
                  {asText(row?.team_name)}
                </Text>
                <Text numberOfLines={1} style={{ color: colors.textDim, fontSize: fontSize.xs }}>
                  {asArray(row?.members).map((m) => asText(m?.name)).filter(Boolean).join(', ')}
                </Text>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                <Text style={{ color: colors.text, fontSize: fontSize.xs }}>
                  {asText(row?.problems_solved ?? 0)} solved
                  {leaderboard.mode === 'points' ? ` · ${asText(row?.score ?? 0)} pts` : ''}
                </Text>
                <Text style={{ color: colors.textDim, fontSize: fontSize.xs }}>{Math.floor(seconds / 60)}m</Text>
              </View>
            </View>
          );
        })}
        <Text style={{ color: colors.textDim, fontSize: fontSize.xs, marginTop: 10 }}>
          {leaderboard?.mode === 'points'
            ? 'Ranked by total points (problem points, partial credit, bonuses and penalties).'
            : 'Ranked by distinct problems solved by the team, tie-broken by total time plus wrong-submission penalties.'}
          {leaderboard?.frozen ? ' Standings are frozen. Final results are revealed by the organisers.' : ''}
        </Text>
      </Card>

      {branding.rules_text || branding.description || prizes.length > 0 ? (
        <Card testID="contest-rules" style={{ gap: 8 }}>
          <SectionTitle Icon={ScrollText}>Rules & prizes</SectionTitle>
          {branding.description ? <Text style={{ color: colors.text, fontSize: fontSize.sm }}>{asText(branding.description)}</Text> : null}
          {branding.rules_text ? <Text style={{ color: colors.textMuted, fontSize: fontSize.xs, lineHeight: 18 }}>{asText(branding.rules_text)}</Text> : null}
          {prizes.map((t, i) => (
            <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <Badge label={t?.from_rank === t?.to_rank ? `#${asText(t?.from_rank)}` : `#${asText(t?.from_rank)}-${asText(t?.to_rank)}`} />
              <Text style={{ color: colors.text, fontSize: fontSize.sm, flex: 1 }}>
                <Text style={{ fontWeight: '600' }}>{asText(t?.title)}</Text>{t?.prize ? `: ${asText(t.prize)}` : ''}
              </Text>
            </View>
          ))}
        </Card>
      ) : null}

      {settings.clarifications_enabled ? (
        <Card testID="contest-clarifications" style={{ gap: 8 }}>
          <SectionTitle Icon={MessageCircleQuestion}>Ask the organisers</SectionTitle>
          <Input
            value={question}
            onChangeText={setQuestion}
            placeholder="Your question about the contest or a problem"
            maxLength={1000}
            autoCapitalize="sentences"
            testID="contest-question-input"
          />
          <Button title="Send" onPress={askQuestion} loading={askingQ} disabled={!question.trim()} testID="contest-question-send" />
          {clarifications.map((c, i) => (
            <View key={c?.id ?? i} style={{ borderWidth: 1, borderColor: colors.border, borderRadius: radii.md, padding: 10, gap: 2 }}>
              <Text style={{ color: colors.text, fontSize: fontSize.sm }}>Q: {asText(c?.question)}</Text>
              {c?.answer ? (
                <Text style={{ color: colors.textMuted, fontSize: fontSize.sm }}>A: {asText(c.answer)}</Text>
              ) : (
                <Text style={{ color: colors.textDim, fontSize: fontSize.xs }}>Awaiting an answer…</Text>
              )}
            </View>
          ))}
        </Card>
      ) : null}

      {myStats?.has_participated ? (
        <Card testID="contest-downloads" style={{ gap: 8 }}>
          <SectionTitle Icon={Award} color={colors.primary}>Your contest stats</SectionTitle>
          <Text style={{ color: colors.textMuted, fontSize: fontSize.xs }}>
            {asText(myStats.problems_solved ?? 0)}/{asText(myStats.total_contest_problems ?? problems.length)} solved
            {myStats.team_rank ? ` · Team rank #${asText(myStats.team_rank)}` : ''}
            {myStats.strongest_topic && myStats.strongest_topic !== 'N/A' ? ` · Strongest topic: ${asText(myStats.strongest_topic)}` : ''}
          </Text>
          {[['certificate', 'Certificate (PDF)'], ['stats-card', 'Stats card (PNG)']].map(([kind, label]) => (
            <TouchableOpacity
              key={kind}
              onPress={() => download(kind)}
              disabled={downloading !== null}
              testID={`contest-download-${kind}`}
              style={{
                height: 42, borderRadius: radii.md, borderWidth: 1, borderColor: colors.border, flexDirection: 'row',
                alignItems: 'center', justifyContent: 'center', gap: 8, opacity: downloading && downloading !== kind ? 0.5 : 1,
              }}
            >
              {downloading === kind ? <ActivityIndicator size="small" color={colors.text} /> : <Download size={15} color={colors.text} />}
              <Text style={{ color: colors.text, fontSize: fontSize.sm }}>{label}</Text>
            </TouchableOpacity>
          ))}
        </Card>
      ) : null}

      {note ? <InfoNote text={note.text} tone={note.tone} testID="contest-note" /> : null}
    </View>
  );
}
