/**
 * CareerPipelineScreen: load, job-board discovery, status tracking, apply,
 * the paid add-on panel with its follow-up chat, and the out-of-credits path.
 * `api` is mocked: no real network calls.
 */
import React from 'react';
import { Linking } from 'react-native';
import { render, screen, waitFor, fireEvent } from '@testing-library/react-native';
import CareerPipelineScreen, { fitColor } from '../CareerPipelineScreen';
import api from '../../api';

jest.mock('../../api', () => ({
  __esModule: true,
  API_BASE: 'https://api.example.test/api',
  default: { get: jest.fn(), post: jest.fn(), patch: jest.fn() },
}));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(() => Promise.resolve(true)) }));

const JOB = {
  id: 'j1', title: 'Backend Engineer', company: 'Acme', location: 'Pune', job_url: 'https://jobs.example.test/1',
  fit_score: 82, fit_reason: 'Strong Python match', status: 'new', recruiter_title: 'Tech Recruiter',
  linkedin_search_query: 'Acme recruiter', outreach_message: 'Hi there',
};

function mockGets({ jobs = [JOB], profile = 'Python backend dev, 3 years', connected = false } = {}) {
  api.get.mockImplementation((path) => {
    if (path === '/career/gmail/status') return Promise.resolve({ data: { connected, email: connected ? 'me@example.test' : null } });
    if (path === '/career/profile') return Promise.resolve({ data: { profile_text: profile, digest_enabled: false } });
    if (path === '/career/pipeline') return Promise.resolve({ data: { items: jobs } });
    return Promise.reject(new Error(`unexpected GET ${path}`));
  });
}

const nav = () => ({ navigate: jest.fn(), toggleDrawer: jest.fn(), addListener: jest.fn(() => jest.fn()) });

describe('CareerPipelineScreen', () => {
  let openSpy;
  beforeEach(() => {
    api.get.mockReset();
    api.post.mockReset();
    api.patch.mockReset();
    mockGets();
    openSpy = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
  });
  afterEach(() => openSpy.mockRestore());

  it('colours the fit badge by score', () => {
    expect(fitColor(90)).not.toBe(fitColor(50));
    expect(fitColor(50)).not.toBe(fitColor(10));
    expect(fitColor(null)).toBe(fitColor(undefined));
  });

  it('loads tracked jobs with fit, outreach and add-on actions', async () => {
    render(<CareerPipelineScreen navigation={nav()} />);
    await waitFor(() => expect(screen.getByTestId('career-pipeline-job-j1')).toBeTruthy());
    expect(screen.getByText('82% fit')).toBeTruthy();
    expect(screen.getByText('Strong Python match')).toBeTruthy();
    expect(screen.getByTestId('career-pipeline-count').props.children.join('')).toBe('1 job tracked');

    fireEvent.press(screen.getByTestId('career-pipeline-outreach-j1'));
    expect(screen.getByText('Hi there')).toBeTruthy();
  });

  it('sends Gmail connection to the website and gates the Gmail scan on it', async () => {
    render(<CareerPipelineScreen navigation={nav()} />);
    await waitFor(() => expect(screen.getByTestId('career-pipeline-gmail-connect')).toBeTruthy());
    fireEvent.press(screen.getByTestId('career-pipeline-gmail-connect'));
    expect(openSpy).toHaveBeenCalledWith('https://example.test/career');

    fireEvent.press(screen.getByTestId('career-pipeline-scan-btn'));
    expect(api.post).not.toHaveBeenCalled();
  });

  it('searches job boards and reports how many new jobs were found', async () => {
    mockGets({ jobs: [] });
    api.post.mockResolvedValue({ data: { new_count: 2, limited: false } });
    render(<CareerPipelineScreen navigation={nav()} />);
    await waitFor(() => expect(screen.getByTestId('career-pipeline-empty')).toBeTruthy());

    mockGets({ jobs: [JOB, { ...JOB, id: 'j2', fit_score: null }] });
    fireEvent.press(screen.getByTestId('career-pipeline-discover-btn'));
    await waitFor(() => expect(screen.getByTestId('career-pipeline-job-j2')).toBeTruthy());
    expect(api.post).toHaveBeenCalledWith('/career/pipeline/discover');
    expect(screen.getByText('Found 2 new jobs across job boards')).toBeTruthy();
    expect(screen.getByText('unscored')).toBeTruthy();
  });

  it('updates a job status optimistically and rolls back on failure', async () => {
    api.patch.mockResolvedValueOnce({ data: {} });
    render(<CareerPipelineScreen navigation={nav()} />);
    await waitFor(() => expect(screen.getByTestId('career-pipeline-status-j1')).toBeTruthy());

    fireEvent.press(screen.getByTestId('career-pipeline-status-j1'));
    fireEvent.press(screen.getByTestId('career-pipeline-status-j1-interviewing'));
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/career/pipeline/j1/status', { status: 'interviewing' }));
    expect(screen.getByText('Interviewing')).toBeTruthy();

    api.patch.mockRejectedValueOnce({ response: { status: 500, data: { detail: 'DB down' } } });
    fireEvent.press(screen.getByTestId('career-pipeline-status-j1'));
    fireEvent.press(screen.getByTestId('career-pipeline-status-j1-offer'));
    await waitFor(() => expect(screen.getByText('DB down')).toBeTruthy());
    expect(screen.getByText('Interviewing')).toBeTruthy();
  });

  it('marks a job applied and opens the posting', async () => {
    api.post.mockResolvedValue({ data: { id: 'j1', status: 'applied', job_url: 'https://jobs.example.test/1' } });
    render(<CareerPipelineScreen navigation={nav()} />);
    await waitFor(() => expect(screen.getByTestId('career-pipeline-apply-j1')).toBeTruthy());
    fireEvent.press(screen.getByTestId('career-pipeline-apply-j1'));
    await waitFor(() => expect(openSpy).toHaveBeenCalledWith('https://jobs.example.test/1'));
    expect(api.post).toHaveBeenCalledWith('/career/pipeline/j1/apply');
    expect(screen.getByText('Applied')).toBeTruthy();
  });

  it('opens an add-on result and carries the follow-up chat with context', async () => {
    const result = { ats_score: 77, tailoring_tips: ['Lead with FastAPI'], cover_letter: 'Dear team' };
    api.post.mockImplementation((path) => {
      if (path === '/career/pipeline/j1/tailor') return Promise.resolve({ data: result });
      if (path === '/career/pipeline/j1/tailor/chat') return Promise.resolve({ data: { reply: 'Shorter version' } });
      return Promise.reject(new Error(`unexpected POST ${path}`));
    });
    render(<CareerPipelineScreen navigation={nav()} />);
    await waitFor(() => expect(screen.getByTestId('career-pipeline-addon-tailor-j1')).toBeTruthy());

    fireEvent.press(screen.getByTestId('career-pipeline-addon-tailor-j1'));
    await waitFor(() => expect(screen.getByTestId('career-pipeline-addon-panel')).toBeTruthy());
    expect(screen.getByText('Lead with FastAPI')).toBeTruthy();
    expect(screen.getByText('Dear team')).toBeTruthy();

    fireEvent.changeText(screen.getByTestId('career-pipeline-addon-input'), 'Make it shorter');
    fireEvent.press(screen.getByTestId('career-pipeline-addon-send'));
    await waitFor(() => expect(screen.getByText('Shorter version')).toBeTruthy());
    expect(api.post).toHaveBeenCalledWith('/career/pipeline/j1/tailor/chat', {
      message: 'Make it shorter', context: result, history: [],
    });

    // Re-opening reuses the cached result instead of paying again.
    fireEvent.press(screen.getByTestId('career-pipeline-addon-close'));
    fireEvent.press(screen.getByTestId('career-pipeline-addon-tailor-j1'));
    expect(api.post.mock.calls.filter(([p]) => p === '/career/pipeline/j1/tailor')).toHaveLength(1);
  });

  it('shows a recharge path when an add-on is out of credits', async () => {
    api.post.mockRejectedValue({ response: { status: 402, data: { detail: { message: 'Insufficient credits' } } } });
    const navigation = nav();
    render(<CareerPipelineScreen navigation={navigation} />);
    await waitFor(() => expect(screen.getByTestId('career-pipeline-addon-prep-j1')).toBeTruthy());
    fireEvent.press(screen.getByTestId('career-pipeline-addon-prep-j1'));

    await waitFor(() => expect(screen.getByTestId('career-pipeline-credits-notice')).toBeTruthy());
    expect(screen.queryByTestId('career-pipeline-addon-panel')).toBeNull();
    fireEvent.press(screen.getByTestId('career-pipeline-credits-notice-recharge'));
    expect(navigation.navigate).toHaveBeenCalledWith('Billing');
  });

  it('saves the profile only once it is long enough', async () => {
    mockGets({ jobs: [], profile: '' });
    api.post.mockResolvedValue({ data: { profile_text: 'Senior Python developer' } });
    render(<CareerPipelineScreen navigation={nav()} />);
    await waitFor(() => expect(screen.getByTestId('career-pipeline-profile')).toBeTruthy());

    fireEvent.changeText(screen.getByTestId('career-pipeline-profile'), 'short');
    fireEvent.press(screen.getByTestId('career-pipeline-save-profile'));
    expect(api.post).not.toHaveBeenCalled();

    fireEvent.changeText(screen.getByTestId('career-pipeline-profile'), 'Senior Python developer');
    fireEvent.press(screen.getByTestId('career-pipeline-save-profile'));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/career/profile', { profile_text: 'Senior Python developer' }));
    await waitFor(() => expect(screen.getByText('Profile saved')).toBeTruthy());
  });

  it('shows a retryable error when the pipeline fails to load', async () => {
    api.get.mockRejectedValue({ response: { status: 503, data: { detail: 'Try later' } } });
    render(<CareerPipelineScreen navigation={nav()} />);
    await waitFor(() => expect(screen.getByText('Try later')).toBeTruthy());

    mockGets();
    fireEvent.press(screen.getByTestId('career-pipeline-error-retry'));
    await waitFor(() => expect(screen.getByTestId('career-pipeline-job-j1')).toBeTruthy());
  });
});
