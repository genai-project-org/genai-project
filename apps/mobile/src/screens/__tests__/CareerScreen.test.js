/**
 * CareerScreen: the Jobs / Learning Path / Pipeline tabs still work together
 * and the recent mock interviews strip deep-links into the interview stack.
 * `api` is mocked: no real network calls.
 */
import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react-native';
import CareerScreen from '../CareerScreen';
import api from '../../api';

jest.mock('../../api', () => ({
  __esModule: true,
  API_BASE: 'https://api.example.test/api',
  default: { get: jest.fn(), post: jest.fn(), patch: jest.fn() },
}));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('react-native-markdown-display', () => {
  const mockReact = require('react');
  const { Text: MockText } = require('react-native');
  return { __esModule: true, default: ({ children }) => mockReact.createElement(MockText, null, children) };
});

const nav = () => ({ navigate: jest.fn(), toggleDrawer: jest.fn(), addListener: jest.fn(() => jest.fn()) });

function mockGets(sessions = []) {
  api.get.mockImplementation((path) => {
    if (path === '/interview/sessions') return Promise.resolve({ data: { items: sessions } });
    if (path === '/career/gmail/status') return Promise.resolve({ data: { connected: false } });
    if (path === '/career/profile') return Promise.resolve({ data: { profile_text: '', digest_enabled: false } });
    if (path === '/career/pipeline') return Promise.resolve({ data: { items: [] } });
    return Promise.reject(new Error(`unexpected GET ${path}`));
  });
}

describe('CareerScreen', () => {
  beforeEach(() => {
    api.get.mockReset();
    api.post.mockReset();
    mockGets();
  });

  it('searches jobs and shows an empty result message', async () => {
    api.post.mockResolvedValue({ data: { results: [], source: 'adzuna' } });
    render(<CareerScreen navigation={nav()} />);
    expect(screen.getByText('Search to see jobs.')).toBeTruthy();

    fireEvent.press(screen.getByTestId('career-jobs-search-btn'));
    await waitFor(() => expect(screen.getByText('No jobs found. Try a different role or city.')).toBeTruthy());
    expect(api.post).toHaveBeenCalledWith('/career/jobs', { query: 'python developer', location: 'Bengaluru', page: 1 });
  });

  it('surfaces a job search failure instead of swallowing it', async () => {
    api.post.mockRejectedValue({ response: { status: 500, data: { detail: 'Job search is down' } } });
    render(<CareerScreen navigation={nav()} />);
    fireEvent.press(screen.getByTestId('career-jobs-search-btn'));
    await waitFor(() => expect(screen.getByTestId('career-jobs-error')).toBeTruthy());
    expect(screen.getByText('Job search is down')).toBeTruthy();
  });

  it('embeds the pipeline as a third tab', async () => {
    render(<CareerScreen navigation={nav()} />);
    fireEvent.press(screen.getByTestId('career-tab-pipeline'));
    await waitFor(() => expect(screen.getByTestId('career-pipeline')).toBeTruthy());
    expect(screen.getByTestId('career-pipeline-empty')).toBeTruthy();
  });

  it('links recent mock interviews to their session or report', async () => {
    mockGets([
      { id: 's1', topic: 'system_design', status: 'completed', created_at: '2026-01-02T00:00:00Z' },
      { id: 's2', topic: 'dsa', status: 'technical_in_progress', created_at: '2026-01-03T00:00:00Z' },
    ]);
    const navigation = nav();
    render(<CareerScreen navigation={navigation} />);
    await waitFor(() => expect(screen.getByTestId('career-recent-interviews')).toBeTruthy());

    fireEvent.press(screen.getByTestId('career-recent-interview-s1'));
    expect(navigation.navigate).toHaveBeenCalledWith('Mock Interviews', { screen: 'InterviewReport', params: { sessionId: 's1' } });
    fireEvent.press(screen.getByTestId('career-recent-interview-s2'));
    expect(navigation.navigate).toHaveBeenCalledWith('Mock Interviews', { screen: 'InterviewSession', params: { sessionId: 's2' } });
  });
});
