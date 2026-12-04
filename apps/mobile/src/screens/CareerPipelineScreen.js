import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View, Text, ScrollView, TouchableOpacity, TextInput, ActivityIndicator, Switch, Linking, Modal,
  KeyboardAvoidingView, Platform, RefreshControl,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Clipboard from 'expo-clipboard';
import {
  Mail, RefreshCw, Copy, ExternalLink, MapPin, Users, Search, Send, FileText, MessageSquareText,
  IndianRupee, X, ChevronDown,
} from 'lucide-react-native';
import api, { API_BASE } from '../api';
import { errorDetail, isOutOfCredits } from '../apiError';
import ScreenHeader from '../components/ScreenHeader';
import ReportButton from '../components/ReportButton';
import { Card, Button } from '../components/UI';
import { Badge, Chip, Loading, ErrorCard, CreditsNotice, InfoNote, Collapsible, asText, asArray } from '../components/Extras';
import { colors, spacing, fontSize, radii } from '../theme';

export const STATUS_OPTIONS = [
  { value: 'new', label: 'New' },
  { value: 'applied', label: 'Applied' },
  { value: 'contacted', label: 'Contacted' },
  { value: 'interviewing', label: 'Interviewing' },
  { value: 'offer', label: 'Offer' },
  { value: 'rejected', label: 'Rejected' },
];

export const ADDON_CONFIG = {
  tailor: { path: 'tailor', label: 'Tailor resume', color: '#3b82f6', Icon: FileText },
  prep: { path: 'interview-prep', label: 'Interview prep', color: '#8b5cf6', Icon: MessageSquareText },
  salary: { path: 'salary-coach', label: 'Salary coach', color: '#10b981', Icon: IndianRupee },
};

// Gmail's consent screen only redirects back to the web app's registered
// /career URL, so connecting has to happen there.
const WEB_ORIGIN = typeof API_BASE === 'string' && API_BASE
  ? API_BASE.replace(/\/api\/?$/, '').replace('://api.', '://')
  : 'https://iema.ai';

export function fitColor(score) {
  if (typeof score !== 'number') return colors.textMuted;
  if (score >= 70) return colors.success;
  if (score >= 40) return colors.warning;
  return '#f43f5e';
}

const statusLabel = (v) => STATUS_OPTIONS.find((o) => o.value === v)?.label || asText(v) || 'New';

function ReadOnlyBlock({ text }) {
  return (
    <Text
      selectable
      style={{
        color: colors.text, fontSize: fontSize.sm, lineHeight: 20, borderWidth: 1, borderColor: colors.border,
        borderRadius: radii.md, backgroundColor: colors.surface, padding: spacing.md,
      }}
    >
      {asText(text)}
    </Text>
  );
}

function Bullets({ items }) {
  return asArray(items).map((t, i) => (
    <View key={i} style={{ flexDirection: 'row', gap: 8 }}>
      <Text style={{ color: colors.textMuted, fontSize: fontSize.sm }}>•</Text>
      <Text style={{ color: colors.text, fontSize: fontSize.sm, lineHeight: 20, flex: 1 }}>{asText(t)}</Text>
    </View>
  ));
}

function CopyButton({ text, label, onCopied }) {
  return (
    <TouchableOpacity
      onPress={async () => {
        try { await Clipboard.setStringAsync(asText(text)); onCopied?.(label); } catch { /* clipboard unavailable */ }
      }}
      style={{
        alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1,
        borderColor: colors.border, borderRadius: radii.md, paddingHorizontal: 10, paddingVertical: 6,
      }}
    >
      <Copy size={12} color={colors.text} />
      <Text style={{ color: colors.text, fontSize: fontSize.xs }}>Copy {label}</Text>
    </TouchableOpacity>
  );
}

function AddonResult({ addonKey, result, onCopied }) {
  const r = result && typeof result === 'object' ? result : {};
  if (addonKey === 'tailor') {
    return (
      <View style={{ gap: spacing.md }}>
        {r.ats_score != null ? (
          <Text style={{ color: colors.textMuted, fontSize: fontSize.sm }}>
            Estimated ATS match: <Text style={{ color: colors.text, fontWeight: '700' }}>{asText(r.ats_score)}%</Text>
          </Text>
        ) : null}
        <Bullets items={r.tailoring_tips} />
        {r.cover_letter ? (
          <View style={{ gap: 8 }}>
            <ReadOnlyBlock text={r.cover_letter} />
            <CopyButton text={r.cover_letter} label="cover letter" onCopied={onCopied} />
          </View>
        ) : null}
      </View>
    );
  }
  if (addonKey === 'prep') {
    return (
      <View style={{ gap: spacing.lg }}>
        {asArray(r.questions).map((q, i) => (
          <View key={i} style={{ gap: 4 }}>
            <Text style={{ color: colors.text, fontSize: fontSize.sm, fontWeight: '600' }}>{asText(q?.question)}</Text>
            {q?.why_asked ? (
              <Text style={{ color: colors.textMuted, fontSize: fontSize.xs, fontStyle: 'italic' }}>Why they ask: {asText(q.why_asked)}</Text>
            ) : null}
            {q?.model_answer ? <Text style={{ color: colors.textMuted, fontSize: fontSize.sm, lineHeight: 20 }}>{asText(q.model_answer)}</Text> : null}
          </View>
        ))}
        {asArray(r.talking_points).length > 0 ? (
          <View style={{ gap: 6 }}>
            <Text style={{ color: colors.textMuted, fontSize: fontSize.xs }}>Talking points:</Text>
            <Bullets items={r.talking_points} />
          </View>
        ) : null}
      </View>
    );
  }
  return (
    <View style={{ gap: spacing.md }}>
      {r.suggested_range ? (
        <Text style={{ color: colors.textMuted, fontSize: fontSize.sm }}>
          Suggested range: <Text style={{ color: colors.text, fontWeight: '700' }}>{asText(r.suggested_range)}</Text>
        </Text>
      ) : null}
      {r.negotiation_script ? (
        <View style={{ gap: 8 }}>
          <Text style={{ color: colors.textMuted, fontSize: fontSize.xs }}>Negotiation script:</Text>
          <ReadOnlyBlock text={r.negotiation_script} />
          <CopyButton text={r.negotiation_script} label="script" onCopied={onCopied} />
        </View>
      ) : null}
      <Bullets items={r.key_points} />
    </View>
  );
}

/**
 * The pipeline itself, without a screen frame, so it can live both inside
 * Career Intelligence's "Pipeline" tab and as its own drawer screen.
 * `reloadSignal` lets a parent's pull-to-refresh trigger a reload.
 */
export function PipelineContent({ navigation, reloadSignal = 0 }) {
  const insets = useSafeAreaInsets();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [connected, setConnected] = useState(false);
  const [gmailEmail, setGmailEmail] = useState('');

  const [profileDraft, setProfileDraft] = useState('');
  const [profileSaved, setProfileSaved] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);

  const [jobs, setJobs] = useState([]);
  const [scanning, setScanning] = useState(false);
  const [discovering, setDiscovering] = useState(false);
  const [digestEnabled, setDigestEnabled] = useState(false);
  const [applyingId, setApplyingId] = useState(null);
  const [statusOpenId, setStatusOpenId] = useState(null);

  const [note, setNote] = useState(null); // { tone, text }
  const [needCredits, setNeedCredits] = useState(false);

  // { [jobId]: { tailor|prep|salary: {result, chat, input, sending}, loading: {key: bool} } }
  const [addons, setAddons] = useState({});
  const [activeAddon, setActiveAddon] = useState(null); // { job, key }
  const [panelNote, setPanelNote] = useState(null);
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);

  const say = (tone, text) => { setNote({ tone, text }); };

  // 402 already raised the global recharge prompt; keep an inline path to Billing.
  const report = (e, fallback) => {
    if (isOutOfCredits(e)) { setNeedCredits(true); return; }
    say('error', errorDetail(e, fallback));
  };

  const loadAll = useCallback(async (silent) => {
    if (!silent) { setLoading(true); setLoadError(''); }
    try {
      const [statusRes, profileRes, pipelineRes] = await Promise.all([
        api.get('/career/gmail/status'),
        api.get('/career/profile'),
        api.get('/career/pipeline'),
      ]);
      if (!mounted.current) return;
      setConnected(!!statusRes?.data?.connected);
      setGmailEmail(asText(statusRes?.data?.email));
      const text = typeof profileRes?.data?.profile_text === 'string' ? profileRes.data.profile_text : '';
      setProfileSaved(text);
      // Never clobber an edit in progress on a background refresh.
      setProfileDraft((cur) => (silent && cur !== '' ? cur : text));
      setDigestEnabled(!!profileRes?.data?.digest_enabled);
      setJobs(asArray(pipelineRes?.data?.items).filter((j) => j && j.id != null));
    } catch (e) {
      if (!silent && mounted.current) setLoadError(errorDetail(e, 'Failed to load Pipeline'));
    } finally {
      if (mounted.current) setLoading(false);
    }
  }, []);

  useEffect(() => { loadAll(false); }, [loadAll]);

  useEffect(() => {
    if (reloadSignal > 0) loadAll(true);
  }, [reloadSignal, loadAll]);

  // Coming back from the browser (Gmail connect) or another tab: refresh quietly.
  useEffect(() => {
    // Ignore the focus event that accompanies the first mount.
    const mountedAt = Date.now();
    const unsub = navigation?.addListener?.('focus', () => {
      if (Date.now() - mountedAt < 1500) return;
      loadAll(true);
    });
    return typeof unsub === 'function' ? unsub : undefined;
  }, [navigation, loadAll]);

  const refreshJobs = async () => {
    const { data } = await api.get('/career/pipeline');
    setJobs(asArray(data?.items).filter((j) => j && j.id != null));
  };

  const connectGmail = () => {
    Linking.openURL(`${WEB_ORIGIN}/career`).catch(() => say('error', 'Could not open the browser.'));
  };

  const disconnectGmail = async () => {
    try {
      await api.post('/career/gmail/disconnect');
      setConnected(false);
      setGmailEmail('');
      say('success', 'Gmail disconnected');
    } catch (e) { report(e, 'Failed to disconnect'); }
  };

  const saveProfile = async () => {
    if (profileDraft.trim().length < 10) { say('error', 'Add a bit more detail (at least 10 characters)'); return; }
    setSavingProfile(true);
    try {
      await api.post('/career/profile', { profile_text: profileDraft });
      setProfileSaved(profileDraft);
      say('success', 'Profile saved');
    } catch (e) { report(e, 'Failed to save profile'); }
    finally { setSavingProfile(false); }
  };

  const findJobs = async (kind) => {
    const setBusy = kind === 'scan' ? setScanning : setDiscovering;
    setBusy(true);
    setNote(null);
    setNeedCredits(false);
    try {
      const { data } = await api.post(`/career/pipeline/${kind}`);
      await refreshJobs();
      const n = Number(data?.new_count) || 0;
      if (data?.limited) {
        say('warning', `Found ${n} new. Stopped early: out of credits for this window.`);
      } else if (n > 0) {
        say('success', `Found ${n} new job${n === 1 ? '' : 's'}${kind === 'discover' ? ' across job boards' : ''}`);
      } else {
        say('info', kind === 'scan' ? 'No new job alerts since last scan' : 'No new matches right now. Try again later.');
      }
    } catch (e) { report(e, kind === 'scan' ? 'Scan failed' : 'Search failed'); }
    finally { setBusy(false); }
  };

  const toggleDigest = async (enabled) => {
    setDigestEnabled(enabled);
    try {
      await api.post('/career/digest/toggle', { enabled });
      say('success', enabled ? 'Daily digest emails turned on' : 'Daily digest emails turned off');
    } catch (e) {
      setDigestEnabled(!enabled);
      report(e, 'Failed to update digest setting');
    }
  };

  const openUrl = (url) => {
    if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) { say('error', 'This posting has no valid link.'); return; }
    Linking.openURL(url).catch(() => say('error', 'Could not open this posting'));
  };

  const applyToJob = async (job) => {
    setApplyingId(job.id);
    try {
      const { data } = await api.post(`/career/pipeline/${job.id}/apply`);
      setJobs((cur) => cur.map((j) => (j.id === job.id ? { ...j, status: 'applied' } : j)));
      openUrl(data?.job_url || job.job_url);
    } catch (e) { report(e, 'Could not open this posting'); }
    finally { setApplyingId(null); }
  };

  const updateStatus = async (jobId, status) => {
    setStatusOpenId(null);
    const prev = jobs;
    setJobs((cur) => cur.map((j) => (j.id === jobId ? { ...j, status } : j)));
    try {
      await api.patch(`/career/pipeline/${jobId}/status`, { status });
    } catch (e) {
      setJobs(prev);
      report(e, 'Failed to update status');
    }
  };

  const setAddonLoading = (jobId, key, value) => setAddons((cur) => ({
    ...cur,
    [jobId]: { ...cur[jobId], loading: { ...(cur[jobId]?.loading || {}), [key]: value } },
  }));

  const openAddon = async (job, key) => {
    setPanelNote(null);
    if (addons[job.id]?.[key]?.result) { setActiveAddon({ job, key }); return; }
    setAddonLoading(job.id, key, true);
    setNote(null);
    setNeedCredits(false);
    try {
      const { data } = await api.post(`/career/pipeline/${job.id}/${ADDON_CONFIG[key].path}`);
      setAddons((cur) => ({
        ...cur,
        [job.id]: {
          ...cur[job.id],
          [key]: { result: data && typeof data === 'object' ? data : {}, chat: [], input: '', sending: false },
          loading: { ...(cur[job.id]?.loading || {}), [key]: false },
        },
      }));
      setActiveAddon({ job, key });
    } catch (e) {
      setAddonLoading(job.id, key, false);
      report(e, `${ADDON_CONFIG[key].label} failed`);
    }
  };

  const patchAddon = (jobId, key, patch) => setAddons((cur) => ({
    ...cur,
    [jobId]: { ...cur[jobId], [key]: { ...cur[jobId]?.[key], ...patch } },
  }));

  const sendAddonChat = async (jobId, key) => {
    const state = addons[jobId]?.[key];
    const text = (state?.input || '').trim();
    if (!text || state?.sending) return;
    const priorHistory = asArray(state.chat);
    const newHistory = [...priorHistory, { role: 'user', content: text }];
    patchAddon(jobId, key, { chat: newHistory, input: '', sending: true });
    setPanelNote(null);
    try {
      const { data } = await api.post(`/career/pipeline/${jobId}/${ADDON_CONFIG[key].path}/chat`, {
        message: text.slice(0, 2000),
        context: state.result,
        history: priorHistory,
      });
      patchAddon(jobId, key, { chat: [...newHistory, { role: 'assistant', content: asText(data?.reply) }], sending: false });
    } catch (e) {
      // Put the question back so it can be re-sent.
      patchAddon(jobId, key, { chat: priorHistory, input: text, sending: false });
      setPanelNote(isOutOfCredits(e)
        ? { tone: 'warning', text: 'You need a few more credits for a follow-up. Recharge from Billing.' }
        : { tone: 'error', text: errorDetail(e, 'Follow-up failed') });
    }
  };

  const profileDirty = profileDraft !== profileSaved;
  const hasProfile = !!profileSaved.trim();
  const activeState = activeAddon ? addons[activeAddon.job.id]?.[activeAddon.key] : null;
  const activeCfg = activeAddon ? ADDON_CONFIG[activeAddon.key] : null;

  if (loading) return <Loading label="Loading pipeline…" testID="career-pipeline-loading" />;
  if (loadError) return <ErrorCard message={loadError} onRetry={() => loadAll(false)} testID="career-pipeline-error" />;

  return (
    <View style={{ gap: spacing.md }} testID="career-pipeline">
      <Card style={{ gap: 10 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Mail size={16} color={colors.primary} />
          <Text style={{ color: colors.text, fontSize: fontSize.sm, fontWeight: '600', flex: 1 }}>Gmail</Text>
          {connected ? (
            <TouchableOpacity onPress={disconnectGmail} testID="career-pipeline-gmail-disconnect">
              <Text style={{ color: colors.destructive, fontSize: fontSize.sm }}>Disconnect</Text>
            </TouchableOpacity>
          ) : null}
        </View>
        {connected ? (
          <Text style={{ color: colors.textMuted, fontSize: fontSize.xs }} testID="career-pipeline-gmail-email">
            Connected{gmailEmail ? `: ${gmailEmail}` : ''}
          </Text>
        ) : (
          <>
            <Button title="Connect Gmail on the web" variant="outline" onPress={connectGmail} testID="career-pipeline-gmail-connect" />
            <Text style={{ color: colors.textDim, fontSize: fontSize.xs }}>
              Google only lets Gmail be linked from the website. Sign in there, press Connect Gmail on the Career page,
              then come back here. Job-board search below works without it.
            </Text>
          </>
        )}
        <Text style={{ color: colors.textDim, fontSize: fontSize.xs }}>
          Reads LinkedIn job-alert emails from this Gmail account only, on-demand. Nothing is sent or read automatically in the background.
        </Text>
      </Card>

      <Card style={{ gap: 10 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Search size={16} color={colors.primary} />
          <Text style={{ color: colors.text, fontSize: fontSize.sm, fontWeight: '600' }}>Search job boards</Text>
        </View>
        <Button
          title="Find matching jobs now"
          onPress={() => findJobs('discover')}
          loading={discovering}
          disabled={!hasProfile || scanning}
          testID="career-pipeline-discover-btn"
        />
        <Text style={{ color: colors.textDim, fontSize: fontSize.xs }}>
          Searches LinkedIn, Naukri, Indeed and TimesJobs directly using your profile below. No LinkedIn account or job-alert subscription needed.
        </Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, borderTopWidth: 1, borderColor: colors.border, paddingTop: 10 }}>
          <View style={{ flex: 1 }}>
            <Text style={{ color: colors.text, fontSize: fontSize.sm }}>Email me a daily digest</Text>
            <Text style={{ color: colors.textDim, fontSize: fontSize.xs }}>One email a day if new matching jobs show up.</Text>
          </View>
          <Switch
            value={digestEnabled}
            onValueChange={toggleDigest}
            disabled={!hasProfile}
            trackColor={{ true: colors.primary, false: colors.borderStrong }}
            testID="career-pipeline-digest-switch"
          />
        </View>
      </Card>

      <Card style={{ gap: 10 }}>
        <Text style={{ color: colors.text, fontSize: fontSize.sm, fontWeight: '600' }}>Your profile</Text>
        <TextInput
          testID="career-pipeline-profile"
          value={profileDraft}
          onChangeText={setProfileDraft}
          multiline
          scrollEnabled={false}
          maxLength={8000}
          textAlignVertical="top"
          placeholder="Paste a short resume summary or target-role blurb. It is used to score each job's fit and draft outreach."
          placeholderTextColor={colors.textDim}
          style={{
            minHeight: 100, borderWidth: 1, borderColor: colors.border, borderRadius: radii.md, backgroundColor: colors.surface,
            color: colors.text, fontSize: fontSize.sm, lineHeight: 20, padding: spacing.md,
          }}
        />
        <Button
          title="Save profile"
          variant="outline"
          onPress={saveProfile}
          loading={savingProfile}
          disabled={!profileDirty}
          testID="career-pipeline-save-profile"
        />
      </Card>

      {needCredits ? <CreditsNotice navigation={navigation} testID="career-pipeline-credits-notice" /> : null}
      {note ? <InfoNote text={note.text} tone={note.tone} testID="career-pipeline-note" /> : null}

      <View style={{ gap: 8 }}>
        <Text style={{ color: colors.textDim, fontSize: fontSize.xs }} testID="career-pipeline-count">
          {jobs.length} job{jobs.length === 1 ? '' : 's'} tracked
        </Text>
        <TouchableOpacity
          onPress={() => findJobs('scan')}
          disabled={scanning || discovering || !connected || !hasProfile}
          testID="career-pipeline-scan-btn"
          style={{
            height: 46, borderRadius: radii.md, borderWidth: 1, borderColor: colors.border, flexDirection: 'row',
            alignItems: 'center', justifyContent: 'center', gap: 8,
            opacity: scanning || discovering || !connected || !hasProfile ? 0.5 : 1,
          }}
        >
          {scanning ? <ActivityIndicator size="small" color={colors.text} /> : <RefreshCw size={15} color={colors.text} />}
          <Text style={{ color: colors.text, fontSize: fontSize.md, fontWeight: '500' }}>Scan Gmail for new jobs</Text>
        </TouchableOpacity>
        {!connected ? (
          <Text style={{ color: colors.textDim, fontSize: fontSize.xs }}>Connect Gmail to scan your job-alert emails.</Text>
        ) : null}
      </View>

      <View style={{ gap: spacing.md }} testID="career-pipeline-results">
        {jobs.map((j) => {
          const jobAddon = addons[j.id];
          return (
            <Card key={j.id} style={{ gap: 10 }} testID={`career-pipeline-job-${j.id}`}>
              <View style={{ gap: 6 }}>
                <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
                  <Text style={{ color: colors.text, fontSize: fontSize.md, fontWeight: '600', flex: 1 }}>{asText(j.title) || 'Untitled role'}</Text>
                  <Badge
                    label={typeof j.fit_score === 'number' ? `${j.fit_score}% fit` : 'unscored'}
                    color={fitColor(j.fit_score)}
                  />
                </View>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
                  {j.company ? <Text style={{ color: colors.textMuted, fontSize: fontSize.xs }}>{asText(j.company)}</Text> : null}
                  {j.location ? (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
                      <MapPin size={11} color={colors.textMuted} />
                      <Text style={{ color: colors.textMuted, fontSize: fontSize.xs }}>{asText(j.location)}</Text>
                    </View>
                  ) : null}
                  {j.job_url ? (
                    <TouchableOpacity onPress={() => openUrl(j.job_url)} style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
                      <Text style={{ color: colors.primary, fontSize: fontSize.xs }}>View posting</Text>
                      <ExternalLink size={11} color={colors.primary} />
                    </TouchableOpacity>
                  ) : null}
                </View>
              </View>

              {j.fit_reason ? <Text style={{ color: colors.textMuted, fontSize: fontSize.sm, lineHeight: 20 }}>{asText(j.fit_reason)}</Text> : null}

              <View style={{ flexDirection: 'row', gap: 8 }}>
                <TouchableOpacity
                  onPress={() => applyToJob(j)}
                  disabled={applyingId === j.id || !j.job_url}
                  testID={`career-pipeline-apply-${j.id}`}
                  style={{
                    flex: 1, height: 40, borderRadius: radii.md, backgroundColor: colors.primary, flexDirection: 'row',
                    alignItems: 'center', justifyContent: 'center', gap: 6, opacity: !j.job_url ? 0.5 : 1,
                  }}
                >
                  {applyingId === j.id ? <ActivityIndicator size="small" color="#fff" /> : <Send size={14} color="#fff" />}
                  <Text style={{ color: '#fff', fontSize: fontSize.sm, fontWeight: '600' }}>Apply</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => setStatusOpenId(statusOpenId === j.id ? null : j.id)}
                  testID={`career-pipeline-status-${j.id}`}
                  style={{
                    flex: 1, height: 40, borderRadius: radii.md, borderWidth: 1, borderColor: colors.border, flexDirection: 'row',
                    alignItems: 'center', justifyContent: 'center', gap: 6,
                  }}
                >
                  <Text style={{ color: colors.text, fontSize: fontSize.sm }}>{statusLabel(j.status)}</Text>
                  <ChevronDown size={14} color={colors.textDim} />
                </TouchableOpacity>
              </View>
              {statusOpenId === j.id ? (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                  {STATUS_OPTIONS.map((o) => (
                    <Chip
                      key={o.value}
                      label={o.label}
                      active={j.status === o.value}
                      onPress={() => updateStatus(j.id, o.value)}
                      testID={`career-pipeline-status-${j.id}-${o.value}`}
                    />
                  ))}
                </View>
              ) : null}

              {j.recruiter_title || j.linkedin_search_query || j.outreach_message ? (
                <Collapsible title="Recruiter outreach" Icon={Users} testID={`career-pipeline-outreach-${j.id}`}>
                  <View style={{ gap: 8 }}>
                    {j.recruiter_title ? (
                      <Text style={{ color: colors.text, fontSize: fontSize.xs }}>
                        <Text style={{ color: colors.textMuted }}>Likely title: </Text>{asText(j.recruiter_title)}
                      </Text>
                    ) : null}
                    {j.linkedin_search_query ? (
                      <Text selectable style={{ color: colors.text, fontSize: fontSize.xs }}>
                        <Text style={{ color: colors.textMuted }}>Search on LinkedIn: </Text>{asText(j.linkedin_search_query)}
                      </Text>
                    ) : null}
                    {j.outreach_message ? (
                      <>
                        <ReadOnlyBlock text={j.outreach_message} />
                        <CopyButton text={j.outreach_message} label="outreach message" onCopied={(l) => say('success', `Copied ${l}`)} />
                      </>
                    ) : null}
                  </View>
                </Collapsible>
              ) : null}

              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                {Object.entries(ADDON_CONFIG).map(([key, cfg]) => {
                  const loadingThis = !!jobAddon?.loading?.[key];
                  const hasResult = !!jobAddon?.[key]?.result;
                  const Icon = cfg.Icon;
                  return (
                    <TouchableOpacity
                      key={key}
                      disabled={loadingThis}
                      onPress={() => openAddon(j, key)}
                      testID={`career-pipeline-addon-${key}-${j.id}`}
                      style={{
                        flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderRadius: radii.full,
                        borderColor: hasResult ? cfg.color + '88' : colors.border, paddingHorizontal: 10, paddingVertical: 7,
                      }}
                    >
                      {loadingThis ? <ActivityIndicator size="small" color={cfg.color} /> : <Icon size={13} color={cfg.color} />}
                      <Text style={{ color: colors.textMuted, fontSize: fontSize.xs }}>{cfg.label}</Text>
                      {hasResult ? <View style={{ height: 6, width: 6, borderRadius: 3, backgroundColor: cfg.color }} /> : null}
                    </TouchableOpacity>
                  );
                })}
              </View>
            </Card>
          );
        })}
        {jobs.length === 0 ? (
          <Text style={{ color: colors.textMuted, fontSize: fontSize.sm, textAlign: 'center', paddingVertical: 24 }} testID="career-pipeline-empty">
            {hasProfile
              ? 'No jobs yet. Tap "Find matching jobs now" or scan Gmail.'
              : 'Add a profile summary above, then search job boards or connect Gmail to get started.'}
          </Text>
        ) : null}
      </View>

      <Modal
        visible={!!activeAddon}
        animationType="slide"
        onRequestClose={() => setActiveAddon(null)}
        presentationStyle="pageSheet"
      >
        {activeAddon ? (
          <KeyboardAvoidingView
            style={{ flex: 1, backgroundColor: colors.bg }}
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            testID="career-pipeline-addon-panel"
          >
            <View
              style={{
                flexDirection: 'row', alignItems: 'center', gap: 10, padding: spacing.lg,
                paddingTop: Platform.OS === 'android' ? insets.top + spacing.md : spacing.lg,
                borderBottomWidth: 1, borderColor: colors.border, borderLeftWidth: 3, borderLeftColor: activeCfg.color,
              }}
            >
              <View style={{ flex: 1 }}>
                <Text style={{ color: colors.text, fontSize: fontSize.lg, fontWeight: '600' }}>{activeCfg.label}</Text>
                <Text numberOfLines={1} style={{ color: colors.textMuted, fontSize: fontSize.xs }}>
                  {asText(activeAddon.job.title)}{activeAddon.job.company ? ` · ${asText(activeAddon.job.company)}` : ''}
                </Text>
              </View>
              <TouchableOpacity onPress={() => setActiveAddon(null)} testID="career-pipeline-addon-close" style={{ padding: 6 }}>
                <X size={20} color={colors.text} />
              </TouchableOpacity>
            </View>

            <ScrollView contentContainerStyle={{ padding: spacing.lg, gap: spacing.lg }} keyboardShouldPersistTaps="handled">
              {activeState?.result ? (
                <>
                  <AddonResult
                    addonKey={activeAddon.key}
                    result={activeState.result}
                    onCopied={(l) => setPanelNote({ tone: 'success', text: `Copied ${l}` })}
                  />
                  <ReportButton contentType="career" contentPreview={asText(activeState.result).slice(0, 500)} />
                </>
              ) : null}

              {asArray(activeState?.chat).length > 0 || activeState?.sending ? (
                <View style={{ gap: 8, borderTopWidth: 1, borderColor: colors.border, paddingTop: spacing.md }}>
                  {asArray(activeState?.chat).map((m, i) => {
                    const mine = m?.role === 'user';
                    return (
                      <View
                        key={i}
                        style={{
                          alignSelf: mine ? 'flex-end' : 'flex-start', maxWidth: '85%', borderRadius: radii.lg,
                          paddingHorizontal: 12, paddingVertical: 8, backgroundColor: mine ? colors.primary : colors.surfaceElevated,
                        }}
                      >
                        <Text selectable style={{ color: mine ? '#fff' : colors.text, fontSize: fontSize.sm, lineHeight: 20 }}>{asText(m?.content)}</Text>
                      </View>
                    );
                  })}
                  {activeState?.sending ? (
                    <View style={{ alignSelf: 'flex-start', borderRadius: radii.lg, paddingHorizontal: 12, paddingVertical: 10, backgroundColor: colors.surfaceElevated }}>
                      <ActivityIndicator size="small" color={colors.textMuted} />
                    </View>
                  ) : null}
                </View>
              ) : null}
              {panelNote ? <InfoNote text={panelNote.text} tone={panelNote.tone} testID="career-pipeline-addon-note" /> : null}
            </ScrollView>

            <View
              style={{
                flexDirection: 'row', alignItems: 'flex-end', gap: 8, padding: spacing.md,
                paddingBottom: Math.max(insets.bottom, spacing.md), borderTopWidth: 1, borderColor: colors.border,
              }}
            >
              <TextInput
                testID="career-pipeline-addon-input"
                value={activeState?.input || ''}
                onChangeText={(v) => patchAddon(activeAddon.job.id, activeAddon.key, { input: v })}
                placeholder="Ask a follow-up or push back on this…"
                placeholderTextColor={colors.textDim}
                multiline
                maxLength={2000}
                style={{
                  flex: 1, maxHeight: 110, borderWidth: 1, borderColor: colors.border, borderRadius: radii.md,
                  backgroundColor: colors.surface, color: colors.text, fontSize: fontSize.sm, paddingHorizontal: spacing.md, paddingVertical: 10,
                }}
              />
              <TouchableOpacity
                testID="career-pipeline-addon-send"
                disabled={activeState?.sending || !(activeState?.input || '').trim()}
                onPress={() => sendAddonChat(activeAddon.job.id, activeAddon.key)}
                style={{
                  height: 42, width: 46, borderRadius: radii.md, backgroundColor: colors.primary, alignItems: 'center',
                  justifyContent: 'center', opacity: activeState?.sending || !(activeState?.input || '').trim() ? 0.5 : 1,
                }}
              >
                <Send size={16} color="#fff" />
              </TouchableOpacity>
            </View>
          </KeyboardAvoidingView>
        ) : null}
      </Modal>
    </View>
  );
}

export default function CareerPipelineScreen({ navigation }) {
  const [reloadSignal, setReloadSignal] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const onRefresh = () => {
    setRefreshing(true);
    setReloadSignal((n) => n + 1);
    setTimeout(() => setRefreshing(false), 600);
  };
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }} testID="career-pipeline-screen">
      <ScreenHeader title="Career Pipeline" navigation={navigation} />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView
          contentContainerStyle={{ padding: spacing.md, gap: spacing.md, paddingBottom: spacing.xxl }}
          keyboardShouldPersistTaps="handled"
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} />}
        >
          <View>
            <Text style={{ color: colors.text, fontSize: fontSize.xl, fontWeight: '700' }}>Job Pipeline</Text>
            <Text style={{ color: colors.textMuted, fontSize: fontSize.sm, marginTop: 2 }}>
              Track matching jobs, score their fit, and prepare for each one.
            </Text>
          </View>
          <PipelineContent navigation={navigation} reloadSignal={reloadSignal} />
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}
