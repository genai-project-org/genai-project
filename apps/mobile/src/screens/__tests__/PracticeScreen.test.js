/**
 * PracticeScreen: problem bank + filters, the code editor's Run / Submit
 * routing (practice vs. the free contest endpoint), MCQ and design flows, and
 * the out-of-credits path. `api` is mocked: no real network calls.
 */
import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react-native';
import PracticeScreen from '../PracticeScreen';
import api from '../../api';
import { syncWalletBalance } from '../../walletSync';
import * as ImagePicker from 'expo-image-picker';

jest.mock('../../api', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn() },
}));
jest.mock('../../walletSync', () => ({ syncWalletBalance: jest.fn() }));
jest.mock('expo-image-picker', () => ({
  requestCameraPermissionsAsync: jest.fn(),
  launchCameraAsync: jest.fn(),
  launchImageLibraryAsync: jest.fn(),
}));
jest.mock('react-native-markdown-display', () => {
  const mockReact = require('react');
  const { Text: MockText } = require('react-native');
  return { __esModule: true, default: ({ children }) => mockReact.createElement(MockText, null, children) };
});

const LIST = [
  { id: 'two-sum', title: 'Two Sum', difficulty: 'Easy', tags: ['hash-map'], path: 'DSA', question_type: 'code' },
  { id: 'top-earners', title: 'Top Earners', difficulty: 'Medium', tags: [], path: 'SQL', question_type: 'sql' },
  { id: 'osi', title: 'OSI Layers', difficulty: 'Easy', tags: [], path: 'Computer Networks', question_type: 'mcq' },
  { id: 'cache', title: 'Design a Cache', difficulty: 'Hard', tags: [], path: 'System Design', question_type: 'design' },
];

const DETAIL = {
  'two-sum': {
    id: 'two-sum', title: 'Two Sum', difficulty: 'Easy', tags: ['hash-map'], question_type: 'code',
    description: 'Find two numbers.', hints: ['Use a map'], solution_writeup: 'Editorial text', video_links: [],
    examples: [{ input: '[2,7], 9', output: '[0,1]' }], constraints: ['n <= 10^4'],
    starter_code: { python: 'def two_sum():\n    pass', javascript: 'function twoSum() {}' },
    languages: ['python', 'javascript'],
  },
  osi: {
    id: 'osi', title: 'OSI Layers', difficulty: 'Easy', question_type: 'mcq', description: 'Which layer routes?',
    options: [{ id: 'a', text: 'Network' }, { id: 'b', text: 'Session' }], solution_writeup: '',
  },
  cache: {
    id: 'cache', title: 'Design a Cache', difficulty: 'Hard', question_type: 'design', description: 'Design it.',
    rubric: [{ criterion: 'Eviction', description: 'LRU etc.', max_score: 10, applies_to: 'answer' }],
    supports_diagram: false, supports_calculation: true,
  },
};

const RUN_OK = { results: [{ index: 0, passed: true, input: [1], expected: 1, actual_raw: '1' }], passed_count: 1, total: 1, all_passed: true };

function mockGets(overrides = {}) {
  api.get.mockImplementation((path) => {
    if (path in overrides) return overrides[path]();
    if (path === '/practice/problems') return Promise.resolve({ data: { items: LIST } });
    const m = /^\/practice\/problems\/([^/]+)$/.exec(path);
    if (m && DETAIL[m[1]]) return Promise.resolve({ data: DETAIL[m[1]] });
    if (/\/submissions$/.test(path)) return Promise.resolve({ data: { items: [] } });
    return Promise.reject(new Error(`unexpected GET ${path}`));
  });
}

function nav() {
  return { navigate: jest.fn(), toggleDrawer: jest.fn(), setParams: jest.fn(), isFocused: () => true };
}

function renderScreen(params, navigation = nav()) {
  render(<PracticeScreen navigation={navigation} route={{ params }} />);
  return navigation;
}

async function openCodeTab() {
  await waitFor(() => expect(screen.getByTestId('practice-statement')).toBeTruthy());
  fireEvent.press(screen.getByTestId('practice-tab-code'));
}

describe('PracticeScreen', () => {
  beforeEach(() => {
    api.get.mockReset();
    api.post.mockReset();
    syncWalletBalance.mockReset();
    mockGets();
  });

  it('lists the problem bank and narrows it with search and filters', async () => {
    renderScreen();
    await waitFor(() => expect(screen.getByTestId('practice-row-two-sum')).toBeTruthy());
    expect(screen.getByTestId('practice-count').props.children.join('')).toBe('4 of 4 problems');

    fireEvent.press(screen.getByTestId('practice-difficulty-Hard'));
    expect(screen.queryByTestId('practice-row-two-sum')).toBeNull();
    expect(screen.getByTestId('practice-row-cache')).toBeTruthy();

    fireEvent.press(screen.getByTestId('practice-clear-filters'));
    fireEvent.changeText(screen.getByTestId('practice-search'), 'hash');
    expect(screen.getByTestId('practice-row-two-sum')).toBeTruthy();
    expect(screen.queryByTestId('practice-row-cache')).toBeNull();

    fireEvent.changeText(screen.getByTestId('practice-search'), 'zzz');
    expect(screen.getByTestId('practice-empty')).toBeTruthy();
  });

  it('shows a retryable error when the problem bank fails to load', async () => {
    mockGets({ '/practice/problems': () => Promise.reject({ response: { status: 500, data: { detail: 'Server on fire' } } }) });
    renderScreen();
    await waitFor(() => expect(screen.getByText('Server on fire')).toBeTruthy());

    mockGets();
    fireEvent.press(screen.getByTestId('practice-load-error-retry'));
    await waitFor(() => expect(screen.getByTestId('practice-row-two-sum')).toBeTruthy());
  });

  it('survives a malformed problem list', async () => {
    mockGets({ '/practice/problems': () => Promise.resolve({ data: { items: [null, 'x', { title: 'no id' }, { id: 7, title: { odd: true } }] } }) });
    renderScreen();
    await waitFor(() => expect(screen.getByTestId('practice-row-7')).toBeTruthy());
  });

  it('opens a problem, runs the samples for free and submits to the practice endpoint', async () => {
    api.post.mockImplementation((path) => {
      if (path === '/practice/problems/two-sum/run') return Promise.resolve({ data: RUN_OK });
      if (path === '/practice/problems/two-sum/submit') {
        return Promise.resolve({ data: { ...RUN_OK, results: [{ index: 0, passed: false, hidden: true }], passed_count: 0, all_passed: false, credits_used: 2, balance: 98 } });
      }
      return Promise.reject(new Error(`unexpected POST ${path}`));
    });
    renderScreen();
    await waitFor(() => expect(screen.getByTestId('practice-row-two-sum')).toBeTruthy());
    fireEvent.press(screen.getByTestId('practice-row-two-sum'));
    await openCodeTab();

    expect(screen.getByTestId('practice-editor').props.value).toBe(DETAIL['two-sum'].starter_code.python);

    fireEvent.press(screen.getByTestId('practice-run-btn'));
    await waitFor(() => expect(screen.getByTestId('practice-results')).toBeTruthy());
    expect(api.post).toHaveBeenCalledWith('/practice/problems/two-sum/run', {
      code: DETAIL['two-sum'].starter_code.python, language: 'python',
    });
    expect(screen.getByText('sample tests only · free')).toBeTruthy();

    fireEvent.press(screen.getByTestId('practice-submit-btn'));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/practice/problems/two-sum/submit', expect.any(Object)));
    await waitFor(() => expect(screen.getByText('Failed. Details are hidden for this test case.')).toBeTruthy());
    expect(syncWalletBalance).toHaveBeenCalledWith(98);
  });

  it('swaps the starter on a language change only while the buffer is untouched', async () => {
    renderScreen({ problemId: 'two-sum' });
    await openCodeTab();

    fireEvent.press(screen.getByTestId('practice-language-javascript'));
    expect(screen.getByTestId('practice-editor').props.value).toBe('function twoSum() {}');

    fireEvent.changeText(screen.getByTestId('practice-editor'), 'let x = “mine”');
    expect(screen.getByTestId('practice-editor').props.value).toBe('let x = "mine"');
    fireEvent.press(screen.getByTestId('practice-language-python'));
    expect(screen.getByTestId('practice-editor').props.value).toBe('let x = "mine"');

    fireEvent.press(screen.getByTestId('practice-reset-btn'));
    expect(screen.getByTestId('practice-editor').props.value).toBe(DETAIL['two-sum'].starter_code.python);
  });

  it('in contest mode submits to the free contest endpoint and can return to the contest', async () => {
    api.post.mockResolvedValue({ data: { ...RUN_OK, free: true, credits_used: 0, points_awarded: 100, attempts_left: 2 } });
    const navigation = renderScreen({ problemId: 'two-sum', contestId: 'c1' });
    await openCodeTab();
    expect(screen.getByTestId('practice-contest-banner')).toBeTruthy();

    fireEvent.press(screen.getByTestId('practice-submit-btn'));
    await waitFor(() => expect(screen.getByTestId('practice-results')).toBeTruthy());
    expect(api.post).toHaveBeenCalledWith('/contest/c1/problems/two-sum/submit', {
      code: DETAIL['two-sum'].starter_code.python, language: 'python',
    });
    expect(screen.getByText(/contest submission · free/)).toBeTruthy();
    expect(syncWalletBalance).not.toHaveBeenCalled();

    // Run stays on the practice endpoint, exactly like the web editor.
    fireEvent.press(screen.getByTestId('practice-run-btn'));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/practice/problems/two-sum/run', expect.any(Object)));

    fireEvent.press(screen.getByTestId('practice-contest-back'));
    expect(navigation.setParams).toHaveBeenCalledWith({ problemId: null, contestId: null });
    expect(navigation.navigate).toHaveBeenCalledWith('Contest');
  });

  it('shows a recharge path instead of an error when a submit is out of credits', async () => {
    api.post.mockRejectedValue({ response: { status: 402, data: { detail: { message: 'Insufficient credits' } } } });
    const navigation = renderScreen({ problemId: 'two-sum' });
    await openCodeTab();

    fireEvent.press(screen.getByTestId('practice-submit-btn'));
    await waitFor(() => expect(screen.getByTestId('practice-credits-notice')).toBeTruthy());
    expect(screen.queryByTestId('practice-submit-error')).toBeNull();

    fireEvent.press(screen.getByTestId('practice-credits-notice-recharge'));
    expect(navigation.navigate).toHaveBeenCalledWith('Billing');
  });

  it('flattens a structured error from the grader', async () => {
    api.post.mockRejectedValue({ response: { status: 422, data: { detail: [{ msg: 'code too long' }] } } });
    renderScreen({ problemId: 'two-sum' });
    await openCodeTab();
    fireEvent.press(screen.getByTestId('practice-run-btn'));
    await waitFor(() => expect(screen.getByText('code too long')).toBeTruthy());
  });

  it('loads submissions lazily when the history tab opens', async () => {
    mockGets({
      '/practice/problems/two-sum/submissions': () => Promise.resolve({
        data: { items: [{ id: 's1', all_passed: true, passed_count: 3, total: 3, language: 'python', code: 'print(1)', created_at: '2026-01-01T00:00:00Z' }] },
      }),
    });
    renderScreen({ problemId: 'two-sum' });
    await waitFor(() => expect(screen.getByTestId('practice-statement')).toBeTruthy());
    expect(api.get).not.toHaveBeenCalledWith('/practice/problems/two-sum/submissions');

    fireEvent.press(screen.getByTestId('practice-tab-submissions'));
    await waitFor(() => expect(screen.getByTestId('practice-submission-s1')).toBeTruthy());
    fireEvent.press(screen.getByTestId('practice-submission-s1'));
    expect(screen.getByText('print(1)')).toBeTruthy();
  });

  it('grades a multiple-choice answer and reveals the result', async () => {
    api.post.mockResolvedValue({ data: { passed: false, correct_option_id: 'a' } });
    renderScreen({ problemId: 'osi' });
    await waitFor(() => expect(screen.getByTestId('practice-mcq')).toBeTruthy());

    fireEvent.press(screen.getByTestId('practice-mcq-option-b'));
    fireEvent.press(screen.getByTestId('practice-mcq-submit-btn'));
    await waitFor(() => expect(screen.getByTestId('practice-mcq-result')).toBeTruthy());
    expect(api.post).toHaveBeenCalledWith('/practice/problems/osi/submit-mcq', { selected_option_id: 'b' });
    expect(screen.getByText(/Not quite/)).toBeTruthy();
  });

  it('submits a design answer with its calculations and shows the rubric scores', async () => {
    api.post.mockResolvedValue({
      data: {
        criteria: [{ criterion: 'Eviction', score: 7, max_score: 10, feedback: 'Good LRU.' }],
        overall_feedback: 'Solid.', total_score: 7, max_total_score: 10, pct: 70, all_passed: true, credits_used: 15, balance: 85,
      },
    });
    renderScreen({ problemId: 'cache' });
    await waitFor(() => expect(screen.getByTestId('practice-design-statement')).toBeTruthy());

    fireEvent.changeText(screen.getByTestId('practice-calculation-textarea'), '2 * (3 + 4)');
    expect(screen.getByTestId('practice-calculation-live-result')).toBeTruthy();
    fireEvent.changeText(screen.getByTestId('practice-design-textarea'), 'Use an LRU with a hash map and a list.');
    fireEvent.press(screen.getByTestId('practice-design-submit-btn'));

    await waitFor(() => expect(screen.getByTestId('practice-design-result')).toBeTruthy());
    expect(api.post).toHaveBeenCalledWith('/practice/problems/cache/submit-design', {
      answer_text: 'Use an LRU with a hash map and a list.', calculation_text: '2 * (3 + 4)',
    });
    expect(screen.getByText('Good LRU.')).toBeTruthy();
    expect(syncWalletBalance).toHaveBeenCalledWith(85);
  });

  it('shows SQL sample tables, the result comparison and the editorial', async () => {
    mockGets({
      '/practice/problems/top-earners': () => Promise.resolve({
        data: {
          id: 'top-earners', title: 'Top Earners', difficulty: 'Medium', question_type: 'sql', description: 'Find them.',
          tables: [{ name: 'employees', columns: ['id', 'salary'], rows: [[1, 100], [2, null]] }], order_sensitive: true,
          starter_code: { sql: '-- write your query' }, languages: ['sql'], solution_writeup: 'Use ORDER BY.',
          video_links: [{ video_id: 'v1', url: 'https://example.test/v1', title: 'Walkthrough', channel: 'SQL Tube', thumbnail: '' }],
        },
      }),
    });
    api.post.mockResolvedValue({
      data: {
        results: [{ passed: false, columns: ['id'], actual_rows: [[2]], expected_rows: [[1]], order_sensitive: true }],
        passed_count: 0, total: 1, all_passed: false,
      },
    });
    renderScreen({ problemId: 'top-earners' });
    await waitFor(() => expect(screen.getByTestId('practice-sql-tables')).toBeTruthy());
    expect(screen.getByText('NULL')).toBeTruthy();

    fireEvent.press(screen.getByTestId('practice-tab-solution'));
    expect(screen.getByText('Use ORDER BY.')).toBeTruthy();
    expect(screen.getByText('Walkthrough')).toBeTruthy();

    fireEvent.press(screen.getByTestId('practice-tab-code'));
    expect(screen.queryByTestId('practice-language-select')).toBeNull();
    fireEvent.press(screen.getByTestId('practice-run-btn'));
    await waitFor(() => expect(screen.getByTestId('practice-sql-results')).toBeTruthy());
    expect(api.post).toHaveBeenCalledWith('/practice/problems/top-earners/run', { code: '-- write your query', language: 'sql' });
    expect(screen.getByText('Incorrect')).toBeTruthy();
    expect(screen.getByText('Expected result')).toBeTruthy();
  });

  it('attaches a diagram photo to a design answer that supports one', async () => {
    mockGets({
      '/practice/problems/cache': () => Promise.resolve({ data: { ...DETAIL.cache, supports_diagram: true, supports_calculation: false } }),
    });
    ImagePicker.launchImageLibraryAsync.mockResolvedValue({ canceled: false, assets: [{ uri: 'file:///d.jpg', base64: 'QUJD' }] });
    api.post.mockResolvedValue({ data: { criteria: [], total_score: 3, max_total_score: 10, pct: 30, all_passed: false, credits_used: 15 } });
    renderScreen({ problemId: 'cache' });
    await waitFor(() => expect(screen.getByTestId('practice-design-diagram')).toBeTruthy());

    fireEvent.press(screen.getByTestId('practice-design-diagram-pick'));
    await waitFor(() => expect(screen.getByTestId('practice-design-diagram-remove')).toBeTruthy());
    fireEvent.changeText(screen.getByTestId('practice-design-textarea'), 'Boxes and arrows.');
    fireEvent.press(screen.getByTestId('practice-design-submit-btn'));
    await waitFor(() => expect(screen.getByTestId('practice-design-result')).toBeTruthy());
    expect(api.post).toHaveBeenCalledWith('/practice/problems/cache/submit-design', {
      answer_text: 'Boxes and arrows.', diagram: { image_base64: 'QUJD' },
    });
  });

  it('goes back to the problem bank from an open problem', async () => {
    const navigation = renderScreen({ problemId: 'two-sum' });
    await waitFor(() => expect(screen.getByTestId('practice-statement')).toBeTruthy());
    fireEvent.press(screen.getByTestId('practice-back-btn'));
    await waitFor(() => expect(screen.getByTestId('practice-row-two-sum')).toBeTruthy());
    expect(navigation.setParams).toHaveBeenCalledWith({ problemId: null });
  });

  it('reports a problem that fails to load without crashing', async () => {
    mockGets({ '/practice/problems/two-sum': () => Promise.reject({ response: { status: 404, data: { detail: 'Problem not found' } } }) });
    renderScreen({ problemId: 'two-sum' });
    await waitFor(() => expect(screen.getByText('Problem not found')).toBeTruthy());
  });
});
