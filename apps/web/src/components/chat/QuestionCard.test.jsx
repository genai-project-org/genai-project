import { describe, expect, test, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import QuestionCard, { formatAnswers, parseAnswer } from './QuestionCard';

const ONE = [{ question: 'Which channel?', options: ['#general', '#dev', '#random'], multi_select: false }];
const MULTI = [{ question: 'Which labels?', options: ['bug', 'ui', 'api'], multi_select: true }];
const TWO = [
  { question: 'Which channel?', options: ['#general', '#dev'], multi_select: false },
  { question: 'Which day?', options: ['Mon', 'Tue'], multi_select: false },
];

const send = () => screen.getByRole('button', { name: /send answer/i });

describe('QuestionCard', () => {
  test('Send is disabled until the question is answered, then sends the pick as a message', () => {
    const onSubmit = vi.fn();
    render(<QuestionCard questions={ONE} onSubmit={onSubmit} />);
    expect(send()).toBeDisabled();

    fireEvent.click(screen.getByRole('radio', { name: '#dev' }));
    expect(screen.getByRole('radio', { name: '#dev' })).toHaveAttribute('aria-checked', 'true');
    expect(send()).toBeEnabled();

    fireEvent.click(send());
    expect(onSubmit).toHaveBeenCalledWith('Which channel?: #dev');
  });

  test('choosing another option moves the single selection', () => {
    render(<QuestionCard questions={ONE} onSubmit={vi.fn()} />);
    fireEvent.click(screen.getByRole('radio', { name: '#dev' }));
    fireEvent.click(screen.getByRole('radio', { name: '#random' }));
    expect(screen.getByRole('radio', { name: '#dev' })).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByRole('radio', { name: '#random' })).toHaveAttribute('aria-checked', 'true');
  });

  test('the user can type their own answer instead (trimmed)', () => {
    const onSubmit = vi.fn();
    render(<QuestionCard questions={ONE} onSubmit={onSubmit} />);
    fireEvent.change(screen.getByPlaceholderText(/something else/i), { target: { value: '  #announcements  ' } });
    expect(send()).toBeEnabled();
    fireEvent.click(send());
    expect(onSubmit).toHaveBeenCalledWith('Which channel?: #announcements');
  });

  test('picking an option replaces text typed earlier (single choice)', () => {
    const onSubmit = vi.fn();
    render(<QuestionCard questions={ONE} onSubmit={onSubmit} />);
    const other = screen.getByPlaceholderText(/something else/i);
    fireEvent.change(other, { target: { value: 'mine' } });
    fireEvent.click(screen.getByRole('radio', { name: '#general' }));
    expect(other).toHaveValue('');
    fireEvent.click(send());
    expect(onSubmit).toHaveBeenCalledWith('Which channel?: #general');
  });

  test('typing in the box clears a picked option (single choice)', () => {
    render(<QuestionCard questions={ONE} onSubmit={vi.fn()} />);
    fireEvent.click(screen.getByRole('radio', { name: '#dev' }));
    fireEvent.change(screen.getByPlaceholderText(/something else/i), { target: { value: 'mine' } });
    expect(screen.getByRole('radio', { name: '#dev' })).toHaveAttribute('aria-checked', 'false');
  });

  test('whitespace alone does not count as an answer', () => {
    render(<QuestionCard questions={ONE} onSubmit={vi.fn()} />);
    fireEvent.change(screen.getByPlaceholderText(/something else/i), { target: { value: '   ' } });
    expect(send()).toBeDisabled();
  });

  test('multi-select allows several picks and toggles them off', () => {
    const onSubmit = vi.fn();
    render(<QuestionCard questions={MULTI} onSubmit={onSubmit} />);
    fireEvent.click(screen.getByRole('checkbox', { name: 'bug' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'api' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'ui' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'ui' })); // toggled off again
    expect(screen.getByRole('checkbox', { name: 'ui' })).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(send());
    expect(onSubmit).toHaveBeenCalledWith('Which labels?: bug, api');
  });

  test('multi-select: typed text is added to the picks', () => {
    const onSubmit = vi.fn();
    render(<QuestionCard questions={MULTI} onSubmit={onSubmit} />);
    fireEvent.click(screen.getByRole('checkbox', { name: 'bug' }));
    fireEvent.change(screen.getByPlaceholderText(/something else/i), { target: { value: 'docs' } });
    fireEvent.click(send());
    expect(onSubmit).toHaveBeenCalledWith('Which labels?: bug, docs');
  });

  test('every question must be answered, and the answers go out one per line', () => {
    const onSubmit = vi.fn();
    render(<QuestionCard questions={TWO} onSubmit={onSubmit} />);
    const radios = (name) => screen.getAllByRole('radio', { name });
    fireEvent.click(radios('#general')[0]);
    expect(send()).toBeDisabled();
    fireEvent.click(radios('Tue')[0]);
    expect(send()).toBeEnabled();
    fireEvent.click(send());
    expect(onSubmit).toHaveBeenCalledWith('Which channel?: #general\nWhich day?: Tue');
  });

  test('an answered card is read-only and says so', () => {
    render(<QuestionCard questions={ONE} answered onSubmit={vi.fn()} />);
    expect(screen.getByText(/answered/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /send answer/i })).not.toBeInTheDocument();
    screen.getAllByRole('radio').forEach((r) => expect(r).toBeDisabled());
    expect(screen.getByPlaceholderText(/something else/i)).toBeDisabled();
  });

  test('Send stays disabled while a reply is already streaming', () => {
    render(<QuestionCard questions={ONE} disabled onSubmit={vi.fn()} />);
    fireEvent.click(screen.getByRole('radio', { name: '#dev' }));
    expect(send()).toBeDisabled();
  });

  test('sends once: the card locks after Send', () => {
    const onSubmit = vi.fn();
    render(<QuestionCard questions={ONE} onSubmit={onSubmit} />);
    fireEvent.click(screen.getByRole('radio', { name: '#dev' }));
    fireEvent.click(send());
    expect(screen.queryByRole('button', { name: /send answer/i })).not.toBeInTheDocument();
    expect(screen.getByRole('radio', { name: '#dev' })).toBeDisabled();
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  test('if sending fails (onSubmit resolves false) the card unlocks so the user can retry', async () => {
    const onSubmit = vi.fn().mockResolvedValue(false);
    render(<QuestionCard questions={ONE} onSubmit={onSubmit} />);
    fireEvent.click(screen.getByRole('radio', { name: '#dev' }));
    fireEvent.click(send());
    await waitFor(() => expect(send()).toBeEnabled());
    expect(screen.getByRole('radio', { name: '#dev' })).toBeEnabled();
  });

  test('a rejected send also unlocks the card', async () => {
    const onSubmit = vi.fn().mockRejectedValue(new Error('network'));
    render(<QuestionCard questions={ONE} onSubmit={onSubmit} />);
    fireEvent.click(screen.getByRole('radio', { name: '#dev' }));
    fireEvent.click(send());
    await waitFor(() => expect(send()).toBeEnabled());
  });
});

describe('parseAnswer', () => {
  test('is the inverse of formatAnswers for picks and typed answers', () => {
    const picks = [['#dev'], ['Tue']];
    const others = ['', ''];
    expect(parseAnswer(TWO, formatAnswers(TWO, picks, others))).toEqual({ picks, others });
    expect(parseAnswer(TWO, formatAnswers(TWO, [[], ['Mon']], ['#ops', '']))).toEqual({ picks: [[], ['Mon']], others: ['#ops', ''] });
  });

  test('multi-select with a typed extra', () => {
    const text = formatAnswers(MULTI, [['bug', 'api']], ['docs']);
    expect(parseAnswer(MULTI, text)).toEqual({ picks: [['bug', 'api']], others: ['docs'] });
  });

  test('an option that contains a comma is still recognised', () => {
    const qs = [{ question: 'Where?', options: ['Paris, France', 'Paris, Texas'], multi_select: true }];
    expect(parseAnswer(qs, 'Where?: Paris, Texas').picks).toEqual([['Paris, Texas']]);
    expect(parseAnswer(qs, 'Where?: Paris, France, Paris, Texas')).toEqual({ picks: [['Paris, France', 'Paris, Texas']], others: [''] });
  });

  test('text that matches nothing becomes the typed answer; a missing line gives empties', () => {
    expect(parseAnswer(ONE, 'Which channel?: #announcements')).toEqual({ picks: [[]], others: ['#announcements'] });
    expect(parseAnswer(ONE, 'something unrelated')).toEqual({ picks: [[]], others: [''] });
    expect(parseAnswer(ONE, undefined)).toEqual({ picks: [[]], others: [''] });
  });

  test('an answered card shows the recorded choice, locked', () => {
    render(<QuestionCard questions={ONE} answered answer={'Which channel?: #dev'} onSubmit={vi.fn()} />);
    expect(screen.getByRole('radio', { name: '#dev' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('radio', { name: '#general' })).toHaveAttribute('aria-checked', 'false');
  });

  test('an answered card shows a typed answer in the box', () => {
    render(<QuestionCard questions={ONE} answered answer={'Which channel?: #announcements'} onSubmit={vi.fn()} />);
    expect(screen.getByPlaceholderText(/something else/i)).toHaveValue('#announcements');
  });
});
