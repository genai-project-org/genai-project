/**
 * ContestScreen: registration rules before joining, and the participant
 * dashboard after (problem set opening in Practice in contest mode,
 * leaderboard, clarifications). `api` is mocked: no real network calls.
 */
import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react-native';
import ContestScreen, { availableModes } from '../ContestScreen';
import { fmtDuration, windowInfo } from '../../components/contest/ContestDashboard';
import api from '../../api';

jest.mock('../../api', () => ({
  __esModule: true,
  API_BASE: 'https://api.example.test/api',
  default: { get: jest.fn(), post: jest.fn() },
}));
jest.mock('expo-file-system/legacy', () => ({ cacheDirectory: 'file:///cache/', downloadAsync: jest.fn(), deleteAsync: jest.fn() }));
jest.mock('expo-sharing', () => ({ isAvailableAsync: jest.fn(), shareAsync: jest.fn() }));

const FUTURE = new Date(Date.now() + 3600e3).toISOString();
const PAST = new Date(Date.now() - 3600e3).toISOString();

const BASE = {
  id: 'c1', name: 'Winter Hack', start_at: PAST, end_at: FUTURE, status: 'live',
  problems: [
    { id: 'two-sum', title: 'Two Sum', difficulty: 'Easy', points: 100, max_attempts: 3, attempts: 1, locked: false },
    { id: 'secret', locked: true, release_at: FUTURE, points: 200 },
  ],
  settings: { clarifications_enabled: true, branding: { rules_text: 'Be fair.' }, prizes: [{ from_rank: 1, to_rank: 1, title: 'Winner', prize: 'Swag' }] },
  registration: { open: true, mode: 'any', access: 'open', spots_left: null },
  landing_page: null,
  my_team: null,
};
const TEAM = { id: 't1', name: 'Bytes', member_user_ids: ['u1'] };

function mockGets(contest, extra = {}) {
  api.get.mockImplementation((path) => {
    if (path in extra) return extra[path]();
    if (path === '/contest/') return Promise.resolve({ data: { items: [{ id: 'c1', name: 'Winter Hack', status: 'live' }] } });
    if (path === '/contest/c1') return Promise.resolve({ data: contest });
    if (path === '/contest/c1/leaderboard') {
      return Promise.resolve({ data: { mode: 'icpc', hidden: false, frozen: false, items: [
        { team_id: 't1', team_name: 'Bytes', rank: 1, problems_solved: 1, penalty_seconds: 600, members: [{ user_id: 'u1', name: 'Asha' }] },
      ] } });
    }
    if (path === '/contest/c1/my-stats') return Promise.resolve({ data: { has_participated: false } });
    if (path === '/contest/c1/announcements') return Promise.resolve({ data: { items: [{ id: 'a1', text: 'Welcome all', pinned: true, created_at: PAST }] } });
    if (path === '/contest/c1/clarifications') return Promise.resolve({ data: { items: [] } });
    if (path === '/contest/c1/teams/open') return Promise.resolve({ data: { items: [] } });
    return Promise.reject(new Error(`unexpected GET ${path}`));
  });
}

const nav = () => ({
  navigate: jest.fn(), toggleDrawer: jest.fn(), isFocused: () => true, addListener: jest.fn(() => jest.fn()),
});

describe('ContestScreen', () => {
  beforeEach(() => {
    api.get.mockReset();
    api.post.mockReset();
  });

  it('derives registration modes and the countdown window', () => {
    expect(availableModes({ mode: 'solo' })).toEqual(['solo']);
    expect(availableModes({ mode: 'team' })).toEqual(['create', 'join']);
    expect(availableModes(undefined)).toEqual(['create', 'join', 'solo']);

    expect(fmtDuration(0)).toBe('0s');
    expect(fmtDuration(NaN)).toBe('0s');
    expect(fmtDuration(65000)).toBe('1m 5s');
    expect(fmtDuration(90061000)).toBe('1d 1h 1m');

    const now = Date.now();
    expect(windowInfo(BASE, now).status).toBe('live');
    expect(windowInfo({ ...BASE, start_at: FUTURE }, now).status).toBe('upcoming');
    expect(windowInfo({ ...BASE, status: 'ended' }, now).status).toBe('ended');
    expect(windowInfo({ ...BASE, status: 'paused' }, now).status).toBe('paused');
    expect(windowInfo(null, now)).toBeNull();
  });

  it('shows registration with the access code a contest requires', async () => {
    mockGets({ ...BASE, registration: { open: true, mode: 'solo', access: 'code', spots_left: 4 } });
    api.post.mockResolvedValue({ data: {} });
    render(<ContestScreen navigation={nav()} />);
    await waitFor(() => expect(screen.getByTestId('contest-mobile-registration')).toBeTruthy());

    expect(screen.queryByTestId('contest-mobile-mode-create')).toBeNull();
    expect(screen.getByText('4 spot(s) left')).toBeTruthy();
    fireEvent.changeText(screen.getByTestId('contest-mobile-access-code'), ' LET-ME-IN ');
    await waitFor(() => expect(screen.getByTestId('contest-mobile-solo-btn')).toBeTruthy());
    fireEvent.press(screen.getByTestId('contest-mobile-solo-btn'));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/contest/c1/teams', {
      name: 'Solo Team', member_emails: [], open_to_join: false, access_code: 'LET-ME-IN',
    }));
  });

  it('explains why registration is closed', async () => {
    mockGets({ ...BASE, registration: { open: false, reason: 'This contest is full' } });
    render(<ContestScreen navigation={nav()} />);
    await waitFor(() => expect(screen.getByTestId('contest-mobile-closed')).toBeTruthy());
    expect(screen.getByText('This contest is full')).toBeTruthy();
    expect(screen.queryByTestId('contest-mobile-registration')).toBeNull();
  });

  it('opens a contest problem in Practice in contest mode once registered', async () => {
    mockGets({ ...BASE, my_team: TEAM });
    const navigation = nav();
    render(<ContestScreen navigation={navigation} />);
    await waitFor(() => expect(screen.getByTestId('contest-dashboard')).toBeTruthy());

    expect(screen.getByText('2 of 3 attempts left')).toBeTruthy();
    expect(screen.getByText('Locked problem')).toBeTruthy();
    fireEvent.press(screen.getByTestId('contest-problem-two-sum'));
    expect(navigation.navigate).toHaveBeenCalledWith('Practice', expect.objectContaining({ problemId: 'two-sum', contestId: 'c1' }));

    fireEvent.press(screen.getByTestId('contest-problem-secret'));
    expect(navigation.navigate).toHaveBeenCalledTimes(1);
  });

  it('renders announcements, standings and rules, and sends a clarification', async () => {
    mockGets({ ...BASE, my_team: TEAM });
    api.post.mockResolvedValue({ data: {} });
    render(<ContestScreen navigation={nav()} />);
    await waitFor(() => expect(screen.getByTestId('contest-leaderboard-row-1')).toBeTruthy());

    expect(screen.getByText(/Welcome all/)).toBeTruthy();
    expect(screen.getByText('Rank #1 · 1/2 solved')).toBeTruthy();
    expect(screen.getByText('Be fair.')).toBeTruthy();
    expect(screen.queryByTestId('contest-downloads')).toBeNull();

    fireEvent.changeText(screen.getByTestId('contest-question-input'), 'Is input 1-indexed?');
    fireEvent.press(screen.getByTestId('contest-question-send'));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/contest/c1/clarifications', { question: 'Is input 1-indexed?' }));
    await waitFor(() => expect(screen.getByText('Question sent to the organisers')).toBeTruthy());
  });

  it('keeps the dashboard usable when the side panels fail or return junk', async () => {
    mockGets({ ...BASE, my_team: TEAM, problems: null, settings: null }, {
      '/contest/c1/leaderboard': () => Promise.resolve({ data: { hidden: true } }),
      '/contest/c1/my-stats': () => Promise.reject(new Error('boom')),
      '/contest/c1/announcements': () => Promise.resolve({ data: { items: 'nope' } }),
    });
    render(<ContestScreen navigation={nav()} />);
    await waitFor(() => expect(screen.getByTestId('contest-lb-hidden')).toBeTruthy());
    expect(screen.getByText('No problems have been published yet.')).toBeTruthy();
    expect(screen.queryByTestId('contest-announcements')).toBeNull();
  });
});
