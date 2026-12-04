import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  FlatList,
  TextInput,
  TouchableOpacity,
  KeyboardAvoidingView,
  Platform,
  Alert,
  AppState,
  ActivityIndicator,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useDispatch } from 'react-redux';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withRepeat,
  withTiming,
  withSequence,
} from 'react-native-reanimated';
import { Mic, Square, Send, LogOut } from 'lucide-react-native';
// The legacy entry point on purpose: in this SDK the root "expo-file-system"
// export of writeAsStringAsync throws at runtime (and has no cacheDirectory),
// which silently disabled every interviewer audio clip.
import * as FileSystem from 'expo-file-system/legacy';
import {
  useAudioRecorder,
  RecordingPresets,
  createAudioPlayer,
  useAudioPlayerStatus,
  useAudioSampleListener,
} from 'expo-audio';
import {
  getSessionStatus,
  startSession,
  submitTurn,
  endSession,
  reportViolation,
  acknowledgeWarning,
} from '../services/interviewApi';
import { setWarningCount, clearActiveSession } from '../store/slices/interviewSlice';
import InterviewAvatar from '../components/InterviewAvatar';
import InterviewProctoringCamera from '../components/InterviewProctoringCamera';
import { colors, spacing, fontSize, radii } from '../theme';

const STATUS_POLL_MS = 4000;
// Consecutive bad face-status samples (each ~1.2s apart, see
// InterviewProctoringCamera's own throttle) before we treat it as a real,
// sustained problem rather than a blink/head-turn.
const FACE_VIOLATION_STREAK = 3;
// How long a backgrounding has to persist before it counts as a violation —
// long enough that a quick permission re-prompt or an incoming-call dismissal
// doesn't false-positive.
const BACKGROUND_DEBOUNCE_MS = 2000;
const VIOLATION_COOLDOWN_MS = 20000;
// On the terminating violation the interviewer says so out loud; keep the live
// screen (and its audio player) up long enough for that message to finish.
// Same delay as the web app (InterviewSession.jsx).
export const TERMINATION_SPEECH_DELAY_MS = 9000;
// "Interview complete" interstitial before the report, as on the web.
export const COMPLETED_REDIRECT_DELAY_MS = 3500;
const ACTIVE_STATUSES = ['created', 'technical_in_progress', 'behavioral_in_progress'];

const errorDetail = (err, fallback) => {
  const detail = err?.response?.data?.detail;
  if (typeof detail === 'string' && detail.trim()) return detail;
  if (detail && typeof detail === 'object' && typeof detail.message === 'string') return detail.message;
  return fallback;
};

export default function InterviewSessionScreen({ navigation, route }) {
  const { sessionId } = route.params || {};
  const insets = useSafeAreaInsets();
  const dispatch = useDispatch();

  const [messages, setMessages] = useState([]);
  const [inputText, setInputText] = useState('');
  const [avatarState, setAvatarState] = useState('idle');
  const [talkIntensity, setTalkIntensity] = useState(0);
  const [round, setRound] = useState('technical');
  const [minutesRemaining, setMinutesRemaining] = useState(null);
  const [busy, setBusy] = useState(false); // awaiting a turn response
  const [isRecording, setIsRecording] = useState(false);
  const [terminated, setTerminated] = useState(false);
  const [completed, setCompleted] = useState(false);
  const [ending, setEnding] = useState(false); // session is over; the final message is still playing
  const [warningBanner, setWarningBanner] = useState(null);
  const [openingLoading, setOpeningLoading] = useState(true);
  const [openingError, setOpeningError] = useState(false);

  const [activePlayer, setActivePlayer] = useState(null);
  const listRef = useRef(null);
  const cameraRef = useRef(null);
  const faceBadStreakRef = useRef(0);
  const lastViolationAtRef = useRef({});
  const bgTimerRef = useRef(null);
  const pollRef = useRef(null);
  const endedRef = useRef(false);
  const lastRoundRef = useRef('technical');
  const mountedRef = useRef(true);
  const timersRef = useRef([]);

  // Timers that must not fire after the screen is gone.
  const later = useCallback((fn, ms) => {
    const id = setTimeout(() => { if (mountedRef.current) fn(); }, ms);
    timersRef.current.push(id);
    return id;
  }, []);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      timersRef.current.forEach(clearTimeout);
      timersRef.current = [];
    };
  }, []);

  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);

  const borderPulse = useSharedValue(0);
  const interstitial = useSharedValue(0);

  // ---- Disable the drawer swipe while a live session is on screen, so an
  // accidental drawer-open gesture is never mistaken for "leaving the app". ----
  useFocusEffect(
    useCallback(() => {
      navigation.getParent()?.setOptions({ swipeEnabled: false });
      return () => navigation.getParent()?.setOptions({ swipeEnabled: true });
    }, [navigation])
  );

  const appendMessage = useCallback((msg) => {
    setMessages((m) => [...m, msg]);
    setTimeout(() => listRef.current?.scrollToEnd?.({ animated: true }), 50);
  }, []);

  // ---- Interviewer voice: ONE player for replies, the opening and the spoken
  // proctoring warnings. Starting a new clip replaces (and releases) the
  // previous one, so a warning cuts in over whatever was being said. ----
  const playInterviewerAudio = useCallback(
    async (base64) => {
      if (!base64 || typeof base64 !== 'string') return false;
      try {
        const path = `${FileSystem.cacheDirectory}interview-tts-${Date.now()}.wav`;
        await FileSystem.writeAsStringAsync(path, base64, { encoding: FileSystem.EncodingType.Base64 });
        if (!mountedRef.current) return false;
        const player = createAudioPlayer(path);
        setActivePlayer(player);
        setAvatarState('talking');
        player.play();
        return true;
      } catch {
        // Playback is a nice-to-have — the interviewer's text is always shown.
        setAvatarState('nodding');
        later(() => setAvatarState('listening'), 1200);
        return false;
      }
    },
    [later]
  );

  // One place that reacts to the session being over, whether that arrives via
  // the status poll, a turn response or the opening call.
  const handleTerminalStatus = useCallback(
    (status) => {
      if (!status || ACTIVE_STATUSES.includes(status)) return false;
      if (endedRef.current) return true; // already being handled (e.g. final warning is playing)
      endedRef.current = true;
      if (status === 'terminated_violations') {
        setTerminated(true);
        return true;
      }
      // completed / expired / abandoned / terminated_error: say so, then go to
      // the report on our own (the candidate should never have to find it).
      setCompleted(true);
      dispatch(clearActiveSession());
      later(() => navigation.replace('InterviewReport', { sessionId }), COMPLETED_REDIRECT_DELAY_MS);
      return true;
    },
    [dispatch, navigation, sessionId, later]
  );

  const acknowledgeFinalWarning = useCallback(async () => {
    try {
      const data = await acknowledgeWarning(sessionId);
      if (!mountedRef.current || endedRef.current) return;
      if (Number.isFinite(Number(data?.minutes_remaining))) setMinutesRemaining(Number(data.minutes_remaining));
      if (data?.round) {
        setRound(data.round);
        lastRoundRef.current = data.round;
      }
      handleTerminalStatus(data?.session_status);
    } catch {
      // The status poll resyncs the clock either way.
    }
  }, [sessionId, handleTerminalStatus]);

  const applyViolationResult = useCallback(
    (result) => {
      if (!result || typeof result !== 'object') return;
      const count = Number(result.warning_count) || 0;
      dispatch(setWarningCount(count));
      // The interviewer says the warning out loud, sternly, in their own voice
      // (same player as their replies). Text is shown too in case audio fails.
      const spoken = typeof result.warning_audio_base64 === 'string' && result.warning_audio_base64.length > 0;
      const warningText = typeof result.warning_text === 'string' ? result.warning_text.trim() : '';
      if (spoken) {
        playInterviewerAudio(result.warning_audio_base64).then((ok) => {
          // The clip drives the avatar while it plays; fall back to the warning pose.
          if (!ok && mountedRef.current) setAvatarState('warning');
        });
      }
      if (result.terminated) {
        endedRef.current = true;
        setEnding(true);
        if (!spoken) setAvatarState('warning');
        borderPulse.value = withRepeat(withSequence(withTiming(1, { duration: 200 }), withTiming(0.2, { duration: 200 })), 4, true);
        dispatch(clearActiveSession());
        if (spoken) {
          // Let the interviewer finish saying it before the screen is replaced.
          setWarningBanner(warningText || 'Your interview is being ended after repeated proctoring warnings.');
          later(() => setTerminated(true), TERMINATION_SPEECH_DELAY_MS);
        } else {
          setTerminated(true);
        }
        return;
      }
      if (count === 1) {
        if (!spoken) setAvatarState('warning');
        borderPulse.value = withSequence(withTiming(1, { duration: 200 }), withTiming(0, { duration: 800 }));
        const remaining = Number.isFinite(Number(result.warnings_remaining)) ? Number(result.warnings_remaining) : 1;
        setWarningBanner(warningText || `Warning 1 of 2 — ${remaining} more ends your interview.`);
        later(() => setWarningBanner(null), spoken ? 9000 : 5000);
      } else if (count >= 2) {
        if (!spoken) setAvatarState('warning');
        borderPulse.value = withRepeat(withSequence(withTiming(1, { duration: 200 }), withTiming(0.2, { duration: 200 })), 4, true);
        // The server paused the round clock for this warning; acknowledging resumes it.
        Alert.alert(
          'Final warning',
          `${warningText ? `${warningText}\n\n` : ''}This is your final warning. One more violation will end your interview. Your timer is paused until you acknowledge.`,
          [{ text: 'I understand', onPress: acknowledgeFinalWarning }],
          { cancelable: false }
        );
      }
    },
    [dispatch, borderPulse, playInterviewerAudio, later, acknowledgeFinalWarning]
  );

  const fireViolation = useCallback(
    async (type) => {
      if (endedRef.current) return;
      const now = Date.now();
      const last = lastViolationAtRef.current[type] || 0;
      if (now - last < VIOLATION_COOLDOWN_MS) return;
      lastViolationAtRef.current[type] = now;
      try {
        const evidence = await cameraRef.current?.captureEvidenceClip?.();
        const result = await reportViolation(sessionId, {
          type,
          detectedAt: new Date().toISOString(),
          evidence,
        });
        applyViolationResult(result);
      } catch {
        // Violation reporting is best-effort from the client's point of
        // view — the server remains the source of truth either way.
      }
    },
    [sessionId, applyViolationResult]
  );

  const handleFaceStatus = useCallback(
    (status) => {
      if (status === 'ok') {
        faceBadStreakRef.current = 0;
        return;
      }
      faceBadStreakRef.current += 1;
      if (faceBadStreakRef.current >= FACE_VIOLATION_STREAK) {
        faceBadStreakRef.current = 0;
        fireViolation(status);
      }
    },
    [fireViolation]
  );

  // ---- AppState backgrounding, debounced ----
  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'background' || next === 'inactive') {
        if (bgTimerRef.current) clearTimeout(bgTimerRef.current);
        bgTimerRef.current = setTimeout(() => {
          fireViolation('app_backgrounded');
        }, BACKGROUND_DEBOUNCE_MS);
      } else if (next === 'active') {
        if (bgTimerRef.current) {
          clearTimeout(bgTimerRef.current);
          bgTimerRef.current = null;
        }
      }
    });
    return () => {
      sub.remove();
      if (bgTimerRef.current) clearTimeout(bgTimerRef.current);
    };
  }, [fireViolation]);

  // Release the native player when it's replaced or the screen unmounts.
  useEffect(() => () => activePlayer?.remove?.(), [activePlayer]);

  // ---- Status polling ----
  useEffect(() => {
    if (!sessionId) return undefined;
    const poll = async () => {
      try {
        const status = await getSessionStatus(sessionId);
        if (endedRef.current) return;
        setMinutesRemaining(status.minutes_remaining);
        dispatch(setWarningCount(status.warning_count));
        if (status.round && status.round !== lastRoundRef.current) {
          lastRoundRef.current = status.round;
          setRound(status.round);
          interstitial.value = withSequence(withTiming(1, { duration: 400 }), withTiming(0, { duration: 400 }));
        }
        handleTerminalStatus(status.session_status);
      } catch {
        // Transient network hiccups shouldn't crash a live session.
      }
    };
    poll();
    pollRef.current = setInterval(poll, STATUS_POLL_MS);
    return () => clearInterval(pollRef.current);
  }, [sessionId, dispatch, interstitial, handleTerminalStatus]);

  // ---- Opening: the interviewer greets the candidate and asks the first
  // question; the candidate never has to speak first. Idempotent server-side,
  // so resuming a session replays the existing opening. Retryable on failure. ----
  const beginOpening = useCallback(async () => {
    if (!sessionId || endedRef.current) return;
    setOpeningError(false);
    setOpeningLoading(true);
    setAvatarState('thinking');
    try {
      const data = await startSession(sessionId);
      if (!mountedRef.current || endedRef.current) return;
      if (data?.interviewer_text) {
        appendMessage({ id: `open${Date.now()}`, role: 'interviewer', text: String(data.interviewer_text) });
      }
      if (Number.isFinite(Number(data?.minutes_remaining))) setMinutesRemaining(Number(data.minutes_remaining));
      if (data?.round) {
        setRound(data.round);
        lastRoundRef.current = data.round;
      }
      if (data?.warning_count != null) dispatch(setWarningCount(Number(data.warning_count) || 0));
      if (handleTerminalStatus(data?.session_status)) return;
      const played = await playInterviewerAudio(data?.interviewer_audio_base64);
      if (!played && mountedRef.current) setAvatarState('listening');
    } catch (err) {
      if (!mountedRef.current || endedRef.current) return;
      // The session may have ended while we were away (expired / completed).
      try {
        const status = await getSessionStatus(sessionId);
        if (handleTerminalStatus(status?.session_status)) return;
      } catch { /* fall through to the retry state */ }
      if (!mountedRef.current) return;
      setOpeningError(true);
      setAvatarState('idle');
    } finally {
      if (mountedRef.current) setOpeningLoading(false);
    }
  }, [sessionId, appendMessage, dispatch, handleTerminalStatus, playInterviewerAudio]);

  useEffect(() => {
    beginOpening();
    // Once per session: beginOpening is also the manual "Try again" action.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId]);

  // ---- Turn submission ----
  const sendTurn = useCallback(
    async ({ modality, text = '', audio = null }) => {
      if (busy || endedRef.current) return false;
      // Typed answers show up right away; the bubble is taken back if the turn fails.
      const optimisticId = modality === 'text' ? `u${Date.now()}` : null;
      if (optimisticId) appendMessage({ id: optimisticId, role: 'candidate', text });
      setBusy(true);
      setAvatarState('thinking');
      try {
        const result = (await submitTurn(sessionId, { modality, text, audio })) || {};
        if (!mountedRef.current) return true;
        if (result.transcript && modality !== 'text') {
          appendMessage({ id: `u${Date.now()}`, role: 'candidate', text: String(result.transcript) });
        }
        if (result.interviewer_text) {
          appendMessage({ id: `a${Date.now()}`, role: 'interviewer', text: String(result.interviewer_text) });
        }
        if (Number.isFinite(Number(result.minutes_remaining))) setMinutesRemaining(Number(result.minutes_remaining));
        if (result.round) {
          setRound(result.round);
          lastRoundRef.current = result.round;
        }
        if (result.warning_count != null) dispatch(setWarningCount(Number(result.warning_count) || 0));
        const played = await playInterviewerAudio(result.interviewer_audio_base64);
        if (!played && !result.interviewer_audio_base64) {
          setAvatarState('nodding');
          later(() => setAvatarState('listening'), 1200);
        }
        // The interviewer can end the interview in a turn (final round done, time up):
        // show that and move on to the report without waiting for the next poll.
        handleTerminalStatus(result.session_status);
        return true;
      } catch (err) {
        if (!mountedRef.current) return false;
        if (optimisticId) setMessages((m) => m.filter((x) => x.id !== optimisticId));
        setAvatarState('listening');
        // A turn can fail because the session just ended server-side.
        let ended = false;
        try {
          const status = await getSessionStatus(sessionId);
          ended = handleTerminalStatus(status?.session_status);
        } catch { /* keep the generic message */ }
        if (!ended) {
          Alert.alert(
            'Turn failed',
            `${errorDetail(err, 'That turn did not go through.')}${modality === 'text' ? ' Your answer is still in the box, so you can send it again.' : ' Please try again.'}`
          );
        }
        return false;
      } finally {
        if (mountedRef.current) setBusy(false);
      }
    },
    [busy, sessionId, appendMessage, dispatch, playInterviewerAudio, handleTerminalStatus, later]
  );

  const submitText = async () => {
    const text = inputText.trim();
    if (!text || busy || endedRef.current) return;
    setInputText('');
    const ok = await sendTurn({ modality: 'text', text });
    // Never lose a typed answer to a failed turn (unless something newer was typed meanwhile).
    if (!ok && mountedRef.current) setInputText((cur) => cur || text);
  };

  const toggleRecording = async () => {
    if (busy || endedRef.current) return;
    if (isRecording) {
      setIsRecording(false);
      try {
        await recorder.stop();
        if (!recorder.uri) {
          setAvatarState('listening');
          Alert.alert('Nothing was recorded', 'Tap the mic and try again, or type your answer instead.');
          return;
        }
        setAvatarState('thinking');
        sendTurn({ modality: 'voice', audio: { uri: recorder.uri, name: 'answer.m4a', type: 'audio/m4a' } });
      } catch {
        setAvatarState('listening');
        Alert.alert('Recording failed', 'Tap the mic and try again, or type your answer instead.');
      }
      return;
    }
    try {
      await recorder.prepareToRecordAsync();
      recorder.record();
      setIsRecording(true);
      setAvatarState('listening');
    } catch {
      Alert.alert('Microphone unavailable', 'Could not start recording. You can type your answer instead.');
    }
  };

  const confirmEnd = () => {
    Alert.alert('End interview?', 'Your session will be scored on what you completed so far.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'End Interview',
        style: 'destructive',
        onPress: async () => {
          endedRef.current = true;
          try {
            await endSession(sessionId);
          } catch {
            // Report screen will still poll/resolve status server-side.
          }
          dispatch(clearActiveSession());
          navigation.replace('InterviewReport', { sessionId });
        },
      },
    ]);
  };

  const borderStyle = useAnimatedStyle(() => ({
    borderColor: borderPulse.value > 0 ? colors.destructive : 'transparent',
    borderWidth: borderPulse.value > 0 ? 3 : 0,
  }));
  const interstitialStyle = useAnimatedStyle(() => ({
    opacity: interstitial.value,
  }));

  const handlePlaybackDone = useCallback(() => setAvatarState('listening'), []);

  if (!sessionId) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center', padding: spacing.xl }}>
        <Text style={{ color: colors.text, fontSize: fontSize.lg, fontWeight: '600', textAlign: 'center' }}>
          This interview could not be opened
        </Text>
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          style={{ marginTop: spacing.xl, backgroundColor: colors.primary, borderRadius: radii.md, paddingHorizontal: spacing.xl, paddingVertical: 14 }}
        >
          <Text style={{ color: '#fff', fontWeight: '600' }}>Go back</Text>
        </TouchableOpacity>
      </View>
    );
  }

  if (completed) {
    return (
      <View
        testID="interview-completed-screen"
        style={{ flex: 1, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center', padding: spacing.xl }}
      >
        <Text style={{ color: colors.text, fontSize: fontSize.xxl, fontWeight: '700', textAlign: 'center' }}>
          Interview complete
        </Text>
        <Text style={{ color: colors.textMuted, fontSize: fontSize.md, textAlign: 'center', marginTop: spacing.md }}>
          Generating your report. This takes a few moments.
        </Text>
        <ActivityIndicator color={colors.primary} style={{ marginTop: spacing.xl }} />
      </View>
    );
  }

  if (terminated) {
    return (
      <View
        testID="interview-terminated-screen"
        style={{ flex: 1, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center', padding: spacing.xl }}
      >
        <Text style={{ color: colors.destructive, fontSize: fontSize.xxl, fontWeight: '700', textAlign: 'center' }}>
          Interview ended
        </Text>
        <Text style={{ color: colors.textMuted, fontSize: fontSize.md, textAlign: 'center', marginTop: spacing.md }}>
          Your interview was ended after repeated proctoring warnings. You'll still get a report based
          on what was completed.
        </Text>
        <TouchableOpacity
          onPress={() => navigation.replace('InterviewReport', { sessionId })}
          style={{ marginTop: spacing.xl, backgroundColor: colors.primary, borderRadius: radii.md, paddingHorizontal: spacing.xl, paddingVertical: 14 }}
        >
          <Text style={{ color: '#fff', fontWeight: '600' }}>View report</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={{ flex: 1, backgroundColor: colors.bg }}
      testID="interview-session-screen"
    >
      <Animated.View style={[{ flex: 1 }, borderStyle]}>
        <View style={{ paddingTop: insets.top, paddingHorizontal: spacing.md, paddingBottom: 8, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Text style={{ color: colors.text, fontWeight: '600', textTransform: 'uppercase', fontSize: fontSize.sm }}>
            {round === 'behavioral' ? 'Behavioral' : 'Technical'} round
          </Text>
          <Text style={{ color: colors.textMuted, fontSize: fontSize.sm }}>
            {minutesRemaining != null ? `${Math.max(0, Math.round(minutesRemaining))} min left` : ''}
          </Text>
          <TouchableOpacity onPress={confirmEnd} disabled={ending} style={{ flexDirection: 'row', alignItems: 'center', gap: 4, opacity: ending ? 0.4 : 1 }}>
            <LogOut color={colors.destructive} size={16} />
            <Text style={{ color: colors.destructive, fontSize: fontSize.sm }}>End</Text>
          </TouchableOpacity>
        </View>

        {!!warningBanner && (
          <View testID="interview-warning-banner" style={{ backgroundColor: colors.warning + '30', borderColor: colors.warning, borderWidth: 1, marginHorizontal: spacing.md, borderRadius: radii.md, padding: spacing.sm }}>
            <Text style={{ color: colors.warning, fontSize: fontSize.sm, fontWeight: '600' }}>{warningBanner}</Text>
          </View>
        )}

        <View style={{ height: '42%', alignItems: 'center', justifyContent: 'center' }}>
          <InterviewAvatar state={avatarState} talkIntensity={talkIntensity} />
          {activePlayer && (
            <PlaybackAmplitudeBridge
              player={activePlayer}
              onIntensity={setTalkIntensity}
              onDone={handlePlaybackDone}
            />
          )}
          <View style={{ position: 'absolute', top: 8, right: spacing.md, width: 90, height: 120 }}>
            <InterviewProctoringCamera
              ref={cameraRef}
              isActive
              style={{ width: 90, height: 120 }}
              onFaceStatus={handleFaceStatus}
            />
          </View>
          <Animated.View pointerEvents="none" style={[{ position: 'absolute', alignItems: 'center' }, interstitialStyle]}>
            <Text style={{ color: colors.primary, fontWeight: '700', fontSize: fontSize.lg }}>
              Moving to the {round === 'behavioral' ? 'behavioral' : 'technical'} round
            </Text>
          </Animated.View>
        </View>

        <FlatList
          ref={listRef}
          data={messages}
          keyExtractor={(m) => m.id}
          style={{ flex: 1 }}
          contentContainerStyle={{ padding: spacing.md, gap: spacing.md }}
          renderItem={({ item }) => <TurnBubble message={item} />}
          ListFooterComponent={busy ? <ThinkingIndicator /> : null}
          ListEmptyComponent={
            <OpeningState loading={openingLoading} error={openingError} onRetry={beginOpening} />
          }
        />

        <View style={{ borderTopWidth: 1, borderColor: colors.border, padding: spacing.md, paddingBottom: Math.max(insets.bottom, spacing.md), flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <TextInput
            value={inputText}
            onChangeText={setInputText}
            placeholder="Type your answer..."
            placeholderTextColor={colors.textDim}
            multiline
            editable={!busy && !ending}
            style={{ flex: 1, maxHeight: 100, borderWidth: 1, borderColor: colors.border, borderRadius: radii.md, backgroundColor: colors.card, color: colors.text, paddingHorizontal: 14, paddingVertical: 10 }}
            testID="interview-text-input"
          />
          {inputText.trim() ? (
            <TouchableOpacity onPress={submitText} disabled={busy || ending} testID="interview-send-btn" style={{ padding: 12, borderRadius: radii.md, backgroundColor: colors.primary, opacity: busy || ending ? 0.5 : 1 }}>
              <Send color="#fff" size={18} />
            </TouchableOpacity>
          ) : (
            <TouchableOpacity
              onPress={toggleRecording}
              disabled={busy || ending}
              testID="interview-mic-fab"
              style={{
                height: 52, width: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center',
                backgroundColor: isRecording ? colors.destructive : colors.primary,
                opacity: busy || ending ? 0.5 : 1,
              }}
            >
              {isRecording ? <Square color="#fff" size={20} fill="#fff" /> : <Mic color="#fff" size={22} />}
            </TouchableOpacity>
          )}
        </View>
      </Animated.View>
    </KeyboardAvoidingView>
  );
}

/**
 * Bridges expo-audio's amplitude sampling of the currently-playing
 * interviewer TTS clip to the avatar's `talkIntensity` prop. Only mounted
 * while a real player exists (see InterviewSessionScreen's `activePlayer`
 * state), so it never needs a dummy/fallback player just to satisfy the
 * rules of hooks. If amplitude sampling isn't supported on this
 * platform/build, `useAudioSampleListener`'s callback simply never fires and
 * `talkIntensity` stays at 0 — the avatar still animates via its own
 * "talking" Lottie loop (see InterviewAvatar's doc comment), which is the
 * timed/looping fallback the task spec calls for.
 */
function PlaybackAmplitudeBridge({ player, onIntensity, onDone }) {
  const status = useAudioPlayerStatus(player);
  useAudioSampleListener(player, (sample) => {
    const frames = sample?.channels?.[0]?.frames || [];
    if (!frames.length) return;
    const peak = frames.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    onIntensity(Math.min(1, peak * 3));
  });

  // Once per clip: without this guard every later render would report "done"
  // again and overwrite the avatar's thinking / warning state.
  const doneForRef = useRef(null);
  useEffect(() => {
    if (status && !status.playing && status.currentTime > 0 && doneForRef.current !== player) {
      doneForRef.current = player;
      onIntensity(0);
      onDone();
    }
  }, [status, player, onIntensity, onDone]);

  return null;
}

function OpeningState({ loading, error, onRetry }) {
  if (error) {
    return (
      <View style={{ alignItems: 'center', paddingVertical: spacing.xl, gap: spacing.md }} testID="interview-opening-error">
        <Text style={{ color: colors.textMuted, fontSize: fontSize.sm, textAlign: 'center' }}>
          We couldn't reach your interviewer.
        </Text>
        <TouchableOpacity
          onPress={onRetry}
          testID="interview-opening-retry-btn"
          style={{ backgroundColor: colors.primary, borderRadius: radii.md, paddingHorizontal: spacing.xl, paddingVertical: 10 }}
        >
          <Text style={{ color: '#fff', fontWeight: '600' }}>Try again</Text>
        </TouchableOpacity>
      </View>
    );
  }
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: spacing.xl }}>
      {loading && <ActivityIndicator size="small" color={colors.primary} />}
      <Text style={{ color: colors.textMuted, fontSize: fontSize.sm }}>
        {loading ? 'The interviewer is joining…' : 'Tap the mic to reply, or type your answer.'}
      </Text>
    </View>
  );
}

function ThinkingIndicator() {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 4 }}>
      <ActivityIndicator size="small" color={colors.primary} />
      <Text style={{ color: colors.textMuted, fontSize: fontSize.sm }}>Transcribing / thinking…</Text>
    </View>
  );
}

function TurnBubble({ message }) {
  const isCandidate = message.role === 'candidate';
  return (
    <View style={{ flexDirection: 'row', justifyContent: isCandidate ? 'flex-end' : 'flex-start' }}>
      <View
        style={{
          maxWidth: '85%',
          borderRadius: 14,
          padding: 12,
          ...(isCandidate
            ? { backgroundColor: colors.primaryDim, borderWidth: 1, borderColor: colors.primary + '40', borderTopRightRadius: 4 }
            : { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, borderTopLeftRadius: 4 }),
        }}
      >
        <Text style={{ color: colors.text, fontSize: fontSize.md, lineHeight: 20 }}>{message.text}</Text>
      </View>
    </View>
  );
}
