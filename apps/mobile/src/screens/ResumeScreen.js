import React, { useState } from 'react';
import { View, Text, ScrollView, TouchableOpacity, TextInput, Share, KeyboardAvoidingView, Platform } from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import * as Clipboard from 'expo-clipboard';
import Markdown from 'react-native-markdown-display';
import { FileText, Upload, X, Share2, Copy, Check } from 'lucide-react-native';
import api from '../api';
import { errorDetail, isOutOfCredits } from '../apiError';
import { syncWalletBalance } from '../walletSync';
import ScreenHeader from '../components/ScreenHeader';
import ReportButton from '../components/ReportButton';
import { Card, Button, Input } from '../components/UI';
import { ErrorCard, CreditsNotice, InfoNote, mdStyles, asText, MONO } from '../components/Extras';
import { colors, spacing, fontSize, radii } from '../theme';

export const MIN_RESUME_CHARS = 200; // mirrors the backend's minimum
export const MAX_FILE_BYTES = 5 * 1024 * 1024;

const PICKER_TYPES = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'text/plain',
  'text/markdown',
];
const MIME_BY_EXT = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  txt: 'text/plain',
  md: 'text/markdown',
};

// Derived from the number so the label can never disagree with it.
export const band = (n) => (n == null ? '' : n >= 65 ? 'Strong' : n >= 35 ? 'Moderate' : 'Long shot');

function filePart(file) {
  const name = file.name || 'resume.pdf';
  const ext = name.split('.').pop()?.toLowerCase();
  return { uri: file.uri, name, type: file.mimeType || MIME_BY_EXT[ext] || 'application/octet-stream' };
}

const scoreOrNull = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function TextArea({ value, onChangeText, placeholder, minHeight, testID }) {
  return (
    <TextInput
      testID={testID}
      value={value}
      onChangeText={onChangeText}
      placeholder={placeholder}
      placeholderTextColor={colors.textDim}
      multiline
      scrollEnabled={false}
      autoCapitalize="sentences"
      textAlignVertical="top"
      style={{
        minHeight, borderWidth: 1, borderColor: colors.border, borderRadius: radii.md, backgroundColor: colors.surface,
        color: colors.text, fontSize: fontSize.sm, lineHeight: 20, padding: spacing.md,
      }}
    />
  );
}

function ScoreTile({ label, children, testID }) {
  return (
    <View
      testID={testID}
      style={{
        flex: 1, borderWidth: 1, borderColor: colors.primary + '44', backgroundColor: colors.primaryDim,
        borderRadius: radii.lg, paddingHorizontal: spacing.md, paddingVertical: 10,
      }}
    >
      <Text style={{ color: colors.textMuted, fontSize: fontSize.xs }}>{label}</Text>
      {children}
    </View>
  );
}

export default function ResumeScreen({ navigation }) {
  const [file, setFile] = useState(null); // { uri, name, mimeType, size }
  const [pasted, setPasted] = useState('');
  const [role, setRole] = useState('');
  const [jd, setJd] = useState('');
  const [report, setReport] = useState('');
  const [scores, setScores] = useState({});
  const [parsed, setParsed] = useState('');
  const [showParsed, setShowParsed] = useState(false);
  const [meta, setMeta] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [needCredits, setNeedCredits] = useState(false);
  const [copied, setCopied] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileNote, setProfileNote] = useState(null); // { tone, text }

  const ready = !!file || pasted.trim().length >= MIN_RESUME_CHARS;

  const pickFile = async () => {
    setError('');
    try {
      const res = await DocumentPicker.getDocumentAsync({ type: PICKER_TYPES, copyToCacheDirectory: true, multiple: false });
      if (!res || res.canceled) return;
      const asset = res.assets?.[0];
      if (!asset?.uri) return;
      if (typeof asset.size === 'number' && asset.size > MAX_FILE_BYTES) {
        setError('File too large. Max 5MB.');
        return;
      }
      setFile(asset);
      setPasted(''); // a file wins; keep one source of truth visible
    } catch {
      setError('Could not open the file picker.');
    }
  };

  const run = async () => {
    if (!ready || loading) return;
    setLoading(true);
    setReport(''); setScores({}); setParsed(''); setMeta(null); setShowParsed(false);
    setError(''); setNeedCredits(false); setProfileNote(null);
    try {
      const form = new FormData();
      if (file) form.append('file', filePart(file));
      form.append('resume_text', file ? '' : pasted);
      form.append('job_description', jd);
      form.append('target_role', role);
      const { data } = await api.post('/resume/analyze', form, { headers: { 'Content-Type': 'multipart/form-data' } });
      const text = asText(data?.response);
      if (!text) throw new Error('empty');
      setReport(text);
      setScores({ ats: scoreOrNull(data?.ats_score), shortlist: scoreOrNull(data?.shortlist_chance) });
      setParsed(typeof data?.resume_text === 'string' ? data.resume_text : '');
      setMeta({ source: data?.source, credits: data?.credits_used });
      syncWalletBalance(data?.balance);
    } catch (e) {
      if (isOutOfCredits(e)) setNeedCredits(true);
      else setError(errorDetail(e, 'Resume analysis failed'));
    } finally {
      setLoading(false);
    }
  };

  // Career Pipeline's tailor / interview-prep / salary add-ons and Mock
  // Interviews read the saved resume profile, so offer to keep this one.
  const saveProfile = async () => {
    if (savingProfile) return;
    setSavingProfile(true);
    setProfileNote(null);
    try {
      const form = new FormData();
      if (file) form.append('file', filePart(file));
      form.append('resume_text', file ? '' : (pasted || parsed));
      form.append('ats_score', scores.ats != null ? String(Math.round(scores.ats)) : '');
      form.append('shortlist_chance', scores.shortlist != null ? String(Math.round(scores.shortlist)) : '');
      await api.post('/resume/profile', form, { headers: { 'Content-Type': 'multipart/form-data' } });
      setProfileNote({ tone: 'success', text: 'Saved. Career Pipeline and Mock Interviews will use this resume.' });
    } catch (e) {
      setProfileNote({ tone: 'error', text: errorDetail(e, 'Could not save your resume profile') });
    } finally {
      setSavingProfile(false);
    }
  };

  const shareText = () => {
    const head = [
      'Resume Intelligence report',
      scores.ats != null ? `ATS score: ${scores.ats}/100` : null,
      scores.shortlist != null ? `Shortlist chance: ${scores.shortlist}% (${band(scores.shortlist)})` : null,
    ].filter(Boolean).join('\n');
    return `${head}\n\n${report}`;
  };

  const share = async () => {
    try { await Share.share({ message: shareText() }); } catch { /* dismissed */ }
  };

  const copy = async () => {
    try {
      await Clipboard.setStringAsync(shareText());
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch { /* clipboard unavailable */ }
  };

  const remaining = Math.max(0, MIN_RESUME_CHARS - pasted.trim().length);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }} testID="resume-screen">
      <ScreenHeader title="Resume" navigation={navigation} />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView
          contentContainerStyle={{ padding: spacing.md, gap: spacing.md, paddingBottom: spacing.xxl }}
          keyboardShouldPersistTaps="handled"
        >
          <View>
            <Text style={{ color: colors.text, fontSize: fontSize.xl, fontWeight: '700' }}>Resume Intelligence</Text>
            <Text style={{ color: colors.textMuted, fontSize: fontSize.sm, marginTop: 2 }}>
              ATS scoring, keyword matching against a job description, and rewritten bullets.
            </Text>
          </View>

          <Card style={{ gap: spacing.md }}>
            <TouchableOpacity
              onPress={pickFile}
              testID="resume-pick-btn"
              style={{
                height: 46, borderRadius: radii.md, borderWidth: 1, borderColor: colors.border,
                flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
              }}
            >
              <Upload size={16} color={colors.text} />
              <Text style={{ color: colors.text, fontSize: fontSize.md, fontWeight: '500' }}>{file ? 'Change file' : 'Upload resume'}</Text>
            </TouchableOpacity>

            {file ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }} testID="resume-file">
                <FileText size={16} color={colors.textMuted} />
                <Text numberOfLines={1} style={{ color: colors.textMuted, fontSize: fontSize.sm, flex: 1 }}>{asText(file.name) || 'resume'}</Text>
                <TouchableOpacity onPress={() => setFile(null)} testID="resume-clear-btn" accessibilityLabel="Remove file" style={{ padding: 4 }}>
                  <X size={16} color={colors.textMuted} />
                </TouchableOpacity>
              </View>
            ) : (
              <>
                <Text style={{ color: colors.textDim, fontSize: fontSize.xs }}>PDF, DOCX or TXT · max 5MB</Text>
                <TextArea
                  testID="resume-text"
                  value={pasted}
                  onChangeText={setPasted}
                  minHeight={130}
                  placeholder={`…or paste your resume text here (at least ${MIN_RESUME_CHARS} characters)`}
                />
                {pasted.trim().length > 0 && remaining > 0 ? (
                  <Text style={{ color: colors.textDim, fontSize: fontSize.xs }} testID="resume-chars-left">
                    {remaining} more character{remaining === 1 ? '' : 's'} needed
                  </Text>
                ) : null}
              </>
            )}

            <Input
              testID="resume-role"
              value={role}
              onChangeText={setRole}
              autoCapitalize="words"
              placeholder="Target role (optional, e.g. Backend Python Engineer)"
            />
            <TextArea
              testID="resume-jd"
              value={jd}
              onChangeText={setJd}
              minHeight={100}
              placeholder="Paste the job description (optional, enables keyword matching)"
            />

            <Text style={{ color: colors.textDim, fontSize: fontSize.xs }}>Your resume is analyzed in memory and never stored.</Text>
            <Button title="Analyze Resume" onPress={run} loading={loading} disabled={!ready} testID="resume-btn" />
          </Card>

          {needCredits ? <CreditsNotice navigation={navigation} testID="resume-credits-notice" /> : null}
          <ErrorCard message={error} testID="resume-error" />

          {report ? (
            <Card testID="resume-result" style={{ gap: spacing.md }}>
              <View style={{ flexDirection: 'row', gap: spacing.md }}>
                <ScoreTile label="ATS Score" testID="resume-score">
                  <Text style={{ color: colors.text, fontSize: fontSize.xxl, fontWeight: '600' }}>
                    {scores.ats ?? '—'}
                    <Text style={{ color: colors.textMuted, fontSize: fontSize.sm, fontWeight: '400' }}> / 100</Text>
                  </Text>
                </ScoreTile>
                <ScoreTile label="Shortlist Chance" testID="resume-shortlist">
                  <Text style={{ color: colors.text, fontSize: fontSize.xxl, fontWeight: '600' }}>
                    {scores.shortlist != null ? `${scores.shortlist}%` : '—'}
                  </Text>
                  {scores.shortlist != null ? (
                    <Text style={{ color: colors.textMuted, fontSize: fontSize.xs }}>{band(scores.shortlist)}</Text>
                  ) : null}
                </ScoreTile>
              </View>
              <Text style={{ color: colors.textMuted, fontSize: fontSize.sm }} testID="resume-meta">
                {meta?.source === 'kb' ? 'Served from cache. No credits used.' : `${asText(meta?.credits ?? 0)} credits used.`}
              </Text>
              <Text style={{ color: colors.textDim, fontSize: fontSize.xs, fontStyle: 'italic' }}>
                Shortlist chance is an estimate from your resume and the job description alone. It can't see the other
                applicants, the hiring bar, or the recruiter. Treat it as a direction to push, not a prediction.
              </Text>

              <Markdown style={mdStyles}>{report}</Markdown>

              <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.lg }}>
                <TouchableOpacity onPress={share} testID="resume-share-btn" style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Share2 size={15} color={colors.primary} />
                  <Text style={{ color: colors.primary, fontSize: fontSize.sm, fontWeight: '500' }}>Share report</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={copy} testID="resume-copy-btn" style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  {copied ? <Check size={15} color={colors.success} /> : <Copy size={15} color={colors.primary} />}
                  <Text style={{ color: copied ? colors.success : colors.primary, fontSize: fontSize.sm, fontWeight: '500' }}>
                    {copied ? 'Copied' : 'Copy'}
                  </Text>
                </TouchableOpacity>
              </View>
              <ReportButton contentType="resume_analysis" contentPreview={report} />

              <View style={{ borderTopWidth: 1, borderColor: colors.border, paddingTop: spacing.md, gap: 8 }}>
                <Text style={{ color: colors.textMuted, fontSize: fontSize.xs }}>
                  Keep this resume on your account so Career Pipeline and Mock Interviews can use it without another upload.
                </Text>
                <Button
                  title="Save as my resume profile"
                  variant="outline"
                  onPress={saveProfile}
                  loading={savingProfile}
                  testID="resume-save-profile-btn"
                />
                {profileNote ? <InfoNote text={profileNote.text} tone={profileNote.tone} testID="resume-profile-note" /> : null}
              </View>

              {parsed ? (
                <View style={{ borderTopWidth: 1, borderColor: colors.border, paddingTop: spacing.md, gap: 8 }}>
                  <TouchableOpacity onPress={() => setShowParsed((v) => !v)} testID="resume-parsed-toggle">
                    <Text style={{ color: colors.textMuted, fontSize: fontSize.xs }}>
                      {showParsed ? 'Hide' : 'Show'} the text the parser extracted ({parsed.length.toLocaleString()} chars)
                    </Text>
                  </TouchableOpacity>
                  {showParsed ? (
                    <ScrollView
                      nestedScrollEnabled
                      style={{ maxHeight: 320, borderWidth: 1, borderColor: colors.border, borderRadius: radii.md, backgroundColor: colors.surfaceElevated }}
                    >
                      <Text selectable testID="resume-parsed" style={{ color: colors.text, fontFamily: MONO, fontSize: fontSize.xs, padding: spacing.md }}>
                        {parsed}
                      </Text>
                    </ScrollView>
                  ) : null}
                </View>
              ) : null}
            </Card>
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}
