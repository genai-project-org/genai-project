/**
 * InterviewSessionScreen: the parts of the live interview that must match the
 * web app (apps/web/src/pages/interview/InterviewSession.jsx):
 *  - the interviewer opens the conversation, with a retry when that fails
 *  - spoken proctoring warnings go through the same player as replies, and the
 *    termination screen waits for the final message
 *  - a typed answer is not lost when a turn fails
 *  - a turn that ends the interview leads to the report on its own
 *
 * Native modules (audio, file system, camera, avatar) are mocked.
 */
import React from 'react';
import { Alert } from 'react-native';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react-native';
import * as FileSystem from 'expo-file-system/legacy';
import { createAudioPlayer } from 'expo-audio';
import InterviewSessionScreen, {
  TERMINATION_SPEECH_DELAY_MS,
  COMPLETED_REDIRECT_DELAY_MS,
} from '../InterviewSessionScreen';
import interviewReducer from '../../store/slices/interviewSlice';
import * as interviewApi from '../../services/interviewApi';

jest.mock('../../services/interviewApi');
jest.mock('../../api', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }));
// The official reanimated mock (jest.setup.js) still imports react-native-worklets,
// whose native module does not exist under Jest. This screen only needs these few.
jest.mock('react-native-reanimated', () => {
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: { View },
    useSharedValue: (value) => ({ value }),
    useAnimatedStyle: (factory) => factory(),
    withTiming: (value) => value,
    withRepeat: (value) => value,
    withSequence: (...values) => values[values.length - 1],
  };
});
jest.mock('@react-navigation/native', () => ({ useFocusEffect: jest.fn() }));
jest.mock('expo-file-system/legacy', () => ({
  cacheDirectory: 'file:///cache/',
  EncodingType: { Base64: 'base64' },
  writeAsStringAsync: jest.fn(() => Promise.resolve()),
}));
jest.mock('expo-audio', () => ({
  useAudioRecorder: jest.fn(() => ({
    prepareToRecordAsync: jest.fn(() => Promise.resolve()),
    record: jest.fn(),
    stop: jest.fn(() => Promise.resolve()),
    uri: null,
  })),
  RecordingPresets: { HIGH_QUALITY: {} },
  createAudioPlayer: jest.fn(),
  useAudioPlayerStatus: jest.fn(() => ({ playing: true, currentTime: 0 })),
  useAudioSampleListener: jest.fn(),
}));
jest.mock('../../components/InterviewAvatar', () => {
  const { Text } = require('react-native');
  return { __esModule: true, default: ({ state }) => <Text testID="avatar-state">{state}</Text> };
});
let mockFaceStatus = null;
jest.mock('../../components/InterviewProctoringCamera', () => {
  const ReactLocal = require('react');
  return {
    __esModule: true,
    default: ReactLocal.forwardRef(({ onFaceStatus }, ref) => {
      mockFaceStatus = onFaceStatus;
      ReactLocal.useImperativeHandle(ref, () => ({ captureEvidenceClip: () => Promise.resolve(null) }));
      return null;
    }),
  };
});

const ACTIVE = { session_status: 'technical_in_progress', round: 'technical', minutes_remaining: 30, warning_count: 0 };
const OPENING = { ...ACTIVE, interviewer_text: 'Welcome. Tell me about yourself.', interviewer_audio_base64: 'T1BFTg==' };

function renderSession() {
  const store = configureStore({ reducer: { interview: interviewReducer } });
  const navigation = {
    replace: jest.fn(),
    navigate: jest.fn(),
    goBack: jest.fn(),
    getParent: () => ({ setOptions: jest.fn() }),
  };
  render(
    <Provider store={store}>
      <InterviewSessionScreen navigation={navigation} route={{ params: { sessionId: 'sess1' } }} />
    </Provider>
  );
  return { store, navigation };
}

/** Three sustained bad face samples trip one violation report. */
async function tripViolation() {
  await act(async () => {
    mockFaceStatus('face_not_visible');
    mockFaceStatus('face_not_visible');
    mockFaceStatus('face_not_visible');
  });
}

const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });

describe('InterviewSessionScreen', () => {
  let players;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    players = [];
    createAudioPlayer.mockImplementation((path) => {
      const player = { path, play: jest.fn(), remove: jest.fn() };
      players.push(player);
      return player;
    });
    interviewApi.getSessionStatus.mockResolvedValue(ACTIVE);
    interviewApi.startSession.mockResolvedValue(OPENING);
    jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  });

  afterEach(() => {
    screen.unmount();
    jest.clearAllTimers();
    jest.useRealTimers();
    Alert.alert.mockRestore();
  });

  it('the interviewer opens the interview: text is shown and the audio is played', async () => {
    renderSession();

    await waitFor(() => expect(screen.getByText('Welcome. Tell me about yourself.')).toBeTruthy());
    expect(interviewApi.startSession).toHaveBeenCalledWith('sess1');
    await waitFor(() => expect(players).toHaveLength(1));
    expect(FileSystem.writeAsStringAsync).toHaveBeenCalledWith(
      expect.stringMatching(/^file:\/\/\/cache\/interview-tts-.*\.wav$/), 'T1BFTg==', { encoding: 'base64' });
    expect(players[0].play).toHaveBeenCalled();
  });

  it('offers a retry when the opening fails, and recovers', async () => {
    interviewApi.startSession.mockRejectedValueOnce(new Error('Network Error'));
    renderSession();

    await waitFor(() => expect(screen.getByTestId('interview-opening-retry-btn')).toBeTruthy());
    expect(players).toHaveLength(0);

    await act(async () => { fireEvent.press(screen.getByTestId('interview-opening-retry-btn')); });

    await waitFor(() => expect(screen.getByText('Welcome. Tell me about yourself.')).toBeTruthy());
    expect(interviewApi.startSession).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId('interview-opening-error')).toBeNull();
  });

  it('goes to the report instead of a retry when the opening fails because the session is already over', async () => {
    interviewApi.startSession.mockRejectedValue({ response: { status: 409, data: { detail: 'Session is not active' } } });
    interviewApi.getSessionStatus.mockResolvedValue({ ...ACTIVE, session_status: 'expired' });
    const { navigation } = renderSession();

    await waitFor(() => expect(screen.getByTestId('interview-completed-screen')).toBeTruthy());
    act(() => { jest.advanceTimersByTime(COMPLETED_REDIRECT_DELAY_MS); });
    expect(navigation.replace).toHaveBeenCalledWith('InterviewReport', { sessionId: 'sess1' });
  });

  it('plays the spoken warning through the interviewer player and shows its text', async () => {
    interviewApi.reportViolation.mockResolvedValue({
      warning_count: 1, warnings_remaining: 1, terminated: false,
      warning_text: 'Please stay in front of the camera.', warning_audio_base64: 'V0FSTg==',
    });
    const { store } = renderSession();
    await waitFor(() => expect(players).toHaveLength(1)); // the opening clip

    // The status poll keeps running and reports the server's count too.
    interviewApi.getSessionStatus.mockResolvedValue({ ...ACTIVE, warning_count: 1 });
    await tripViolation();

    await waitFor(() => expect(players).toHaveLength(2));
    expect(interviewApi.reportViolation).toHaveBeenCalledWith('sess1', expect.objectContaining({ type: 'face_not_visible' }));
    expect(FileSystem.writeAsStringAsync).toHaveBeenLastCalledWith(expect.any(String), 'V0FSTg==', { encoding: 'base64' });
    expect(players[1].play).toHaveBeenCalled();
    // The warning replaces the clip that was playing: the old player is released.
    await waitFor(() => expect(players[0].remove).toHaveBeenCalled());
    expect(screen.getByTestId('interview-warning-banner')).toHaveTextContent('Please stay in front of the camera.');
    expect(store.getState().interview.warningCount).toBe(1);
    expect(screen.queryByTestId('interview-terminated-screen')).toBeNull();
  });

  it('second warning: blocking alert, and acknowledging it resumes the paused clock', async () => {
    interviewApi.reportViolation.mockResolvedValue({ warning_count: 2, warnings_remaining: 0, terminated: false });
    interviewApi.acknowledgeWarning.mockResolvedValue({ ...ACTIVE, minutes_remaining: 22 });
    renderSession();
    await waitFor(() => expect(players).toHaveLength(1));

    interviewApi.getSessionStatus.mockResolvedValue({ ...ACTIVE, warning_count: 2, minutes_remaining: 22 });
    await tripViolation();

    await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith('Final warning', expect.any(String), expect.any(Array), { cancelable: false }));
    const buttons = Alert.alert.mock.calls.find((c) => c[0] === 'Final warning')[2];
    await act(async () => { await buttons[0].onPress(); });

    expect(interviewApi.acknowledgeWarning).toHaveBeenCalledWith('sess1');
    await waitFor(() => expect(screen.getByText('22 min left')).toBeTruthy());
  });

  it('on termination, lets the final spoken message finish (~9s) before the termination screen', async () => {
    interviewApi.reportViolation.mockResolvedValue({
      warning_count: 3, terminated: true,
      warning_text: 'This interview is now over.', warning_audio_base64: 'RU5E',
    });
    renderSession();
    await waitFor(() => expect(players).toHaveLength(1));

    await tripViolation();
    await waitFor(() => expect(players).toHaveLength(2));
    expect(players[1].play).toHaveBeenCalled();

    // Still on the live screen while the interviewer is speaking, with input locked.
    expect(screen.queryByTestId('interview-terminated-screen')).toBeNull();
    expect(screen.getByTestId('interview-warning-banner')).toHaveTextContent('This interview is now over.');
    expect(screen.getByTestId('interview-text-input').props.editable).toBe(false);

    // A status poll that already reports the termination must not cut the message short.
    interviewApi.getSessionStatus.mockResolvedValue({ ...ACTIVE, session_status: 'terminated_violations' });
    act(() => { jest.advanceTimersByTime(TERMINATION_SPEECH_DELAY_MS - 500); });
    await flush();
    expect(screen.queryByTestId('interview-terminated-screen')).toBeNull();

    act(() => { jest.advanceTimersByTime(500); });
    expect(screen.getByTestId('interview-terminated-screen')).toBeTruthy();
  });

  it('terminates immediately when the server sent no audio for the final message', async () => {
    interviewApi.reportViolation.mockResolvedValue({ warning_count: 3, terminated: true });
    renderSession();
    await waitFor(() => expect(players).toHaveLength(1));

    await tripViolation();

    await waitFor(() => expect(screen.getByTestId('interview-terminated-screen')).toBeTruthy());
  });

  it('does not lose a typed answer when the turn fails', async () => {
    interviewApi.submitTurn.mockRejectedValueOnce({ response: { status: 500, data: { detail: 'Interview turn failed: timeout' } } });
    renderSession();
    await waitFor(() => expect(screen.getByText('Welcome. Tell me about yourself.')).toBeTruthy());

    fireEvent.changeText(screen.getByTestId('interview-text-input'), 'I would shard by user id.');
    await act(async () => { fireEvent.press(screen.getByTestId('interview-send-btn')); });

    await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith('Turn failed', expect.stringContaining('Interview turn failed: timeout')));
    // Back in the box, and the optimistic bubble is gone (no duplicate on resend).
    expect(screen.getByTestId('interview-text-input').props.value).toBe('I would shard by user id.');
    expect(screen.queryByText('I would shard by user id.')).toBeNull();

    interviewApi.submitTurn.mockResolvedValueOnce({ ...ACTIVE, interviewer_text: 'Good. Why that key?', interviewer_audio_base64: 'UkVQTFk=' });
    await act(async () => { fireEvent.press(screen.getByTestId('interview-send-btn')); });

    await waitFor(() => expect(screen.getByText('Good. Why that key?')).toBeTruthy());
    expect(screen.getByText('I would shard by user id.')).toBeTruthy();
    expect(screen.getByTestId('interview-text-input').props.value).toBe('');
    expect(interviewApi.submitTurn).toHaveBeenLastCalledWith('sess1', { modality: 'text', text: 'I would shard by user id.', audio: null });
  });

  it('navigates to the report on its own when a turn ends the interview', async () => {
    interviewApi.submitTurn.mockResolvedValue({
      session_status: 'completed', round: 'behavioral', minutes_remaining: 0, warning_count: 0,
      interviewer_text: 'That is all from my side. Thank you.', interviewer_audio_base64: 'QllF',
    });
    const { navigation, store } = renderSession();
    await waitFor(() => expect(screen.getByText('Welcome. Tell me about yourself.')).toBeTruthy());

    fireEvent.changeText(screen.getByTestId('interview-text-input'), 'Thanks.');
    await act(async () => { fireEvent.press(screen.getByTestId('interview-send-btn')); });

    await waitFor(() => expect(screen.getByTestId('interview-completed-screen')).toBeTruthy());
    expect(navigation.replace).not.toHaveBeenCalled();
    act(() => { jest.advanceTimersByTime(COMPLETED_REDIRECT_DELAY_MS); });
    expect(navigation.replace).toHaveBeenCalledWith('InterviewReport', { sessionId: 'sess1' });
    expect(store.getState().interview.activeSession).toBeFalsy();
  });

  it('survives unexpected turn and violation payloads', async () => {
    interviewApi.submitTurn.mockResolvedValue(null);
    interviewApi.reportViolation.mockResolvedValue('nope');
    renderSession();
    await waitFor(() => expect(screen.getByText('Welcome. Tell me about yourself.')).toBeTruthy());

    fireEvent.changeText(screen.getByTestId('interview-text-input'), 'Hello');
    await act(async () => { fireEvent.press(screen.getByTestId('interview-send-btn')); });
    await tripViolation();
    await flush();

    expect(screen.getByTestId('interview-session-screen')).toBeTruthy();
  });
});
