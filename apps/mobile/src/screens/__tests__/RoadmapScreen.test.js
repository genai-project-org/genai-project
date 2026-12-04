/**
 * RoadmapScreen: progress panel, path tabs, company filter and the
 * click-through into Practice. `api` is mocked: no real network calls.
 */
import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react-native';
import RoadmapScreen, { groupInOrder } from '../RoadmapScreen';
import api from '../../api';

jest.mock('../../api', () => ({ __esModule: true, default: { get: jest.fn() } }));

const ITEMS = [
  { id: 'two-sum', title: 'Two Sum', difficulty: 'Easy', companies: ['Amazon', 'Google'], path: 'DSA', step: 'Arrays', order: 1, question_type: 'code', solved: true },
  { id: 'lru', title: 'LRU Cache', difficulty: 'Hard', companies: ['Meta'], path: 'DSA', step: 'Design', order: 1, question_type: 'code', solved: false },
  { id: 'joins', title: 'Join Basics', difficulty: 'Medium', companies: [], path: 'SQL', step: 'Joins', order: 1, question_type: 'sql', solved: false },
];
const PROGRESS = {
  total_solved: 1, total_problems: 3, overall_pct: 33, current_streak_days: 4,
  paths: [
    { path: 'DSA', solved: 1, total: 2, pct: 50, steps: [{ step: 'Arrays', solved: 1, total: 1, pct: 100 }, { step: 'Design', solved: 0, total: 1, pct: 0 }] },
    { path: 'SQL', solved: 0, total: 1, pct: 0, steps: [{ step: 'Joins', solved: 0, total: 1, pct: 0 }] },
  ],
};

function mockApi({ items = ITEMS, progress = PROGRESS } = {}) {
  api.get.mockImplementation((path) => {
    if (path === '/practice/roadmap') return Promise.resolve({ data: { items } });
    if (path === '/practice/progress') return Promise.resolve({ data: progress });
    return Promise.reject(new Error(`unexpected GET ${path}`));
  });
}

const nav = () => ({ navigate: jest.fn(), toggleDrawer: jest.fn(), addListener: jest.fn(() => jest.fn()) });

describe('RoadmapScreen', () => {
  beforeEach(() => {
    api.get.mockReset();
    mockApi();
  });

  it('groups in first-seen order without re-sorting', () => {
    expect(groupInOrder(ITEMS, 'path').map((g) => [g.path, g.items.length])).toEqual([['DSA', 2], ['SQL', 1]]);
    expect(groupInOrder([null, { step: 'A' }, 3, { step: 'A' }], 'step')).toEqual([{ step: 'A', items: [{ step: 'A' }, { step: 'A' }] }]);
    expect(groupInOrder(undefined, 'path')).toEqual([]);
  });

  it('shows overall progress, the streak and the first path', async () => {
    render(<RoadmapScreen navigation={nav()} />);
    await waitFor(() => expect(screen.getByTestId('roadmap-progress-panel')).toBeTruthy());

    expect(screen.getByTestId('roadmap-total-solved').props.children).toBe('1');
    expect(screen.getByTestId('roadmap-streak').props.children).toBe(4);
    expect(screen.getByTestId('roadmap-path-progress-DSA')).toBeTruthy();
    expect(screen.getByTestId('roadmap-row-two-sum')).toBeTruthy();
    expect(screen.getByTestId('roadmap-solved-two-sum')).toBeTruthy();
    expect(screen.queryByTestId('roadmap-row-joins')).toBeNull();
  });

  it('switches paths and opens a problem in Practice', async () => {
    const navigation = nav();
    render(<RoadmapScreen navigation={navigation} />);
    await waitFor(() => expect(screen.getByTestId('roadmap-path-tab-SQL')).toBeTruthy());

    fireEvent.press(screen.getByTestId('roadmap-path-tab-SQL'));
    expect(screen.getByTestId('roadmap-row-joins')).toBeTruthy();
    expect(screen.queryByTestId('roadmap-row-two-sum')).toBeNull();

    fireEvent.press(screen.getByTestId('roadmap-row-joins'));
    expect(navigation.navigate).toHaveBeenCalledWith('Practice', expect.objectContaining({ problemId: 'joins', contestId: null }));
  });

  it('filters by company and can clear the filter', async () => {
    render(<RoadmapScreen navigation={nav()} />);
    await waitFor(() => expect(screen.getByTestId('roadmap-company-chip-Meta')).toBeTruthy());

    fireEvent.press(screen.getByTestId('roadmap-company-chip-Meta'));
    expect(screen.getByTestId('roadmap-row-lru')).toBeTruthy();
    expect(screen.queryByTestId('roadmap-row-two-sum')).toBeNull();

    fireEvent.press(screen.getByTestId('roadmap-clear-filter'));
    expect(screen.getByTestId('roadmap-row-two-sum')).toBeTruthy();
  });

  it('shows an error with retry, then recovers', async () => {
    api.get.mockRejectedValue({ response: { status: 500, data: { detail: 'Roadmap is down' } } });
    render(<RoadmapScreen navigation={nav()} />);
    await waitFor(() => expect(screen.getByText('Roadmap is down')).toBeTruthy());

    mockApi();
    fireEvent.press(screen.getByTestId('roadmap-load-error-retry'));
    await waitFor(() => expect(screen.getByTestId('roadmap-row-two-sum')).toBeTruthy());
  });

  it('handles an empty roadmap and odd payloads', async () => {
    mockApi({ items: 'nope', progress: { paths: 'x' } });
    render(<RoadmapScreen navigation={nav()} />);
    await waitFor(() => expect(screen.getByTestId('roadmap-empty')).toBeTruthy());
    expect(screen.getByTestId('roadmap-streak').props.children).toBe(0);
  });
});
