/**
 * ResumeScreen: paste vs. upload, the analysis report, saving the resume
 * profile and the out-of-credits path. `api` is mocked: no real network calls.
 */
import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react-native';
import * as DocumentPicker from 'expo-document-picker';
import ResumeScreen, { band, MIN_RESUME_CHARS, MAX_FILE_BYTES } from '../ResumeScreen';
import api from '../../api';

jest.mock('../../api', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }));
jest.mock('../../walletSync', () => ({ syncWalletBalance: jest.fn() }));
jest.mock('expo-document-picker', () => ({ getDocumentAsync: jest.fn() }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('react-native-markdown-display', () => {
  const mockReact = require('react');
  const { Text: MockText } = require('react-native');
  return { __esModule: true, default: ({ children }) => mockReact.createElement(MockText, null, children) };
});

const nav = () => ({ navigate: jest.fn(), toggleDrawer: jest.fn() });
const LONG = 'x'.repeat(MIN_RESUME_CHARS);
const REPORT = {
  response: '## Strengths\nClear impact.', ats_score: 72, shortlist_chance: 40, resume_text: 'parsed resume text',
  source: 'llm', credits_used: 8, balance: 92,
};

// A recording stand-in for FormData, so the test can read back what was sent
// (including the `{ uri, name, type }` file part React Native uploads).
class RecordingFormData {
  constructor() { this._parts = []; }

  append(key, value) { this._parts.push([key, value]); }
}
const parts = (form) => Object.fromEntries(form._parts);

describe('ResumeScreen', () => {
  const RealFormData = global.FormData;
  beforeAll(() => { global.FormData = RecordingFormData; });
  afterAll(() => { global.FormData = RealFormData; });

  beforeEach(() => {
    api.post.mockReset();
    DocumentPicker.getDocumentAsync.mockReset();
  });

  it('labels the shortlist estimate by band', () => {
    expect(band(80)).toBe('Strong');
    expect(band(40)).toBe('Moderate');
    expect(band(10)).toBe('Long shot');
    expect(band(null)).toBe('');
  });

  it('keeps Analyze disabled until enough resume text is pasted', () => {
    render(<ResumeScreen navigation={nav()} />);
    fireEvent.changeText(screen.getByTestId('resume-text'), 'too short');
    expect(screen.getByTestId('resume-chars-left')).toBeTruthy();
    fireEvent.press(screen.getByTestId('resume-btn'));
    expect(api.post).not.toHaveBeenCalled();
  });

  it('analyzes pasted text and renders scores, report and parsed text', async () => {
    api.post.mockResolvedValue({ data: REPORT });
    render(<ResumeScreen navigation={nav()} />);
    fireEvent.changeText(screen.getByTestId('resume-text'), LONG);
    fireEvent.changeText(screen.getByTestId('resume-role'), 'Backend Engineer');
    fireEvent.changeText(screen.getByTestId('resume-jd'), 'Python, FastAPI');
    fireEvent.press(screen.getByTestId('resume-btn'));

    await waitFor(() => expect(screen.getByTestId('resume-result')).toBeTruthy());
    const [path, form] = api.post.mock.calls[0];
    expect(path).toBe('/resume/analyze');
    expect(parts(form)).toEqual({ resume_text: LONG, job_description: 'Python, FastAPI', target_role: 'Backend Engineer' });

    expect(screen.getByText('Moderate')).toBeTruthy();
    expect(screen.getByTestId('resume-meta').props.children).toBe('8 credits used.');
    expect(screen.getByText(/Clear impact/)).toBeTruthy();

    fireEvent.press(screen.getByTestId('resume-parsed-toggle'));
    expect(screen.getByTestId('resume-parsed').props.children).toBe('parsed resume text');
  });

  it('uploads a picked file instead of the pasted text', async () => {
    DocumentPicker.getDocumentAsync.mockResolvedValue({
      canceled: false, assets: [{ uri: 'file:///cv.pdf', name: 'cv.pdf', mimeType: 'application/pdf', size: 1000 }],
    });
    api.post.mockResolvedValue({ data: { ...REPORT, source: 'kb', credits_used: 0 } });
    render(<ResumeScreen navigation={nav()} />);

    fireEvent.press(screen.getByTestId('resume-pick-btn'));
    await waitFor(() => expect(screen.getByText('cv.pdf')).toBeTruthy());
    expect(screen.queryByTestId('resume-text')).toBeNull();

    fireEvent.press(screen.getByTestId('resume-btn'));
    await waitFor(() => expect(screen.getByTestId('resume-result')).toBeTruthy());
    const sent = parts(api.post.mock.calls[0][1]);
    expect(sent.file).toEqual({ uri: 'file:///cv.pdf', name: 'cv.pdf', type: 'application/pdf' });
    expect(sent.resume_text).toBe('');
    expect(screen.getByTestId('resume-meta').props.children).toBe('Served from cache. No credits used.');
  });

  it('rejects a file over the size limit and ignores a cancelled pick', async () => {
    DocumentPicker.getDocumentAsync.mockResolvedValueOnce({ canceled: true, assets: null });
    render(<ResumeScreen navigation={nav()} />);
    fireEvent.press(screen.getByTestId('resume-pick-btn'));
    await waitFor(() => expect(DocumentPicker.getDocumentAsync).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId('resume-file')).toBeNull();

    DocumentPicker.getDocumentAsync.mockResolvedValueOnce({
      canceled: false, assets: [{ uri: 'file:///big.pdf', name: 'big.pdf', size: MAX_FILE_BYTES + 1 }],
    });
    fireEvent.press(screen.getByTestId('resume-pick-btn'));
    await waitFor(() => expect(screen.getByText('File too large. Max 5MB.')).toBeTruthy());
    expect(screen.queryByTestId('resume-file')).toBeNull();
  });

  it('saves the analyzed resume as the account profile with its scores', async () => {
    api.post.mockResolvedValueOnce({ data: REPORT }).mockResolvedValueOnce({ data: { profile: { id: 'p1' } } });
    render(<ResumeScreen navigation={nav()} />);
    fireEvent.changeText(screen.getByTestId('resume-text'), LONG);
    fireEvent.press(screen.getByTestId('resume-btn'));
    await waitFor(() => expect(screen.getByTestId('resume-save-profile-btn')).toBeTruthy());

    fireEvent.press(screen.getByTestId('resume-save-profile-btn'));
    await waitFor(() => expect(screen.getByTestId('resume-profile-note')).toBeTruthy());
    const [path, form] = api.post.mock.calls[1];
    expect(path).toBe('/resume/profile');
    expect(parts(form)).toEqual({ resume_text: LONG, ats_score: '72', shortlist_chance: '40' });
  });

  it('offers a recharge instead of an error when out of credits', async () => {
    api.post.mockRejectedValue({ response: { status: 402, data: { detail: { message: 'Insufficient credits' } } } });
    const navigation = nav();
    render(<ResumeScreen navigation={navigation} />);
    fireEvent.changeText(screen.getByTestId('resume-text'), LONG);
    fireEvent.press(screen.getByTestId('resume-btn'));

    await waitFor(() => expect(screen.getByTestId('resume-credits-notice')).toBeTruthy());
    expect(screen.queryByTestId('resume-error')).toBeNull();
    fireEvent.press(screen.getByTestId('resume-credits-notice-recharge'));
    expect(navigation.navigate).toHaveBeenCalledWith('Billing');
  });

  it('shows the server reason on failure and tolerates missing scores', async () => {
    api.post.mockRejectedValueOnce({ response: { status: 400, data: { detail: 'Could not read that PDF' } } });
    render(<ResumeScreen navigation={nav()} />);
    fireEvent.changeText(screen.getByTestId('resume-text'), LONG);
    fireEvent.press(screen.getByTestId('resume-btn'));
    await waitFor(() => expect(screen.getByText('Could not read that PDF')).toBeTruthy());

    api.post.mockResolvedValueOnce({ data: { response: 'Report only', ats_score: null, shortlist_chance: 'n/a' } });
    fireEvent.press(screen.getByTestId('resume-btn'));
    await waitFor(() => expect(screen.getByTestId('resume-result')).toBeTruthy());
    expect(screen.queryByTestId('resume-parsed-toggle')).toBeNull();
  });
});
