/**
 * CounselingScreen: history panel (load / restore / clear), copy, edit-and-
 * re-ask, flag, and error handling (402 stays quiet, FastAPI detail is
 * flattened). `api` is mocked — no real network calls.
 */
import React from 'react';
import { Alert } from 'react-native';
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react-native';
import * as Clipboard from 'expo-clipboard';
import CounselingScreen from '../CounselingScreen';
import api from '../../api';

jest.mock('../../api', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn(), delete: jest.fn() },
}));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('react-native-markdown-display', () => {
  const mockReact = require('react');
  const { Text: MockText } = require('react-native');
  return { __esModule: true, default: ({ children }) => mockReact.createElement(MockText, null, children) };
});

const nav = () => ({ navigate: jest.fn(), toggleDrawer: jest.fn() });
const historyItems = [
  { id: 'h1', mode: 'academic', question: 'How do I plan for GATE?', answer: 'Start with the syllabus.', created_at: '2026-02-01T00:00:00+00:00', flagged: true },
  { id: 'h2', mode: 'career', question: 'Should I switch jobs?', answer: 'It depends.', created_at: null, flagged: false },
];
const reply = (over = {}) => ({ data: {
  id: 'new1', response: 'Here is some advice.', mode: 'career', source: 'llm', score: null,
  credits_used: 3, balance: 97, disclaimer: 'Career suggestions are general.', ...over,
} });

function ask(text) {
  fireEvent.changeText(screen.getByTestId('counseling-input'), text);
  fireEvent.press(screen.getByTestId('counseling-send-btn'));
}

describe('CounselingScreen', () => {
  let alertSpy;
  beforeEach(() => {
    Object.values(api).forEach((fn) => fn.mockReset && fn.mockReset());
    Clipboard.setStringAsync.mockReset();
    Clipboard.setStringAsync.mockResolvedValue(true);
    alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    api.get.mockResolvedValue({ data: { items: [] } });
    api.delete.mockResolvedValue({ data: { ok: true } });
  });
  afterEach(() => alertSpy.mockRestore());

  it('shows the hint and placeholder for the selected mode', async () => {
    render(<CounselingScreen navigation={nav()} />);
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/counseling/history'));

    expect(screen.getByTestId('counseling-mode-hint').props.children).toMatch(/career advice/i);
    fireEvent.press(screen.getByTestId('counseling-mode-psychology'));
    expect(screen.getByTestId('counseling-mode-hint').props.children).toMatch(/Not a licensed therapist/);
    expect(screen.getByTestId('counseling-input').props.placeholder).toMatch(/safe space/);
  });

  it('sends a question, shows the answer and adds it to history', async () => {
    api.post.mockResolvedValue(reply());
    render(<CounselingScreen navigation={nav()} />);

    ask('How do I negotiate salary?');

    await waitFor(() => expect(screen.getByText('Here is some advice.')).toBeTruthy());
    expect(api.post).toHaveBeenCalledWith('/counseling', { mode: 'career', message: 'How do I negotiate salary?' }, expect.any(Object));
    expect(screen.getByText('Career suggestions are general.')).toBeTruthy();
    expect(screen.getByTestId('counseling-history-count').props.children).toBe(1);
  });

  it('lists history, restores an item (switching mode) and tolerates bad rows', async () => {
    api.get.mockResolvedValue({ data: { items: [...historyItems, null, 'junk'] } });
    render(<CounselingScreen navigation={nav()} />);
    await waitFor(() => expect(screen.getByTestId('counseling-history-count').props.children).toBe(2));

    fireEvent.press(screen.getByTestId('counseling-history-toggle'));
    expect(screen.getByText('How do I plan for GATE?')).toBeTruthy();
    expect(screen.getByText('Should I switch jobs?')).toBeTruthy();

    fireEvent.press(screen.getByTestId('counseling-history-item-0'));
    await waitFor(() => expect(screen.getByText('Start with the syllabus.')).toBeTruthy());
    expect(screen.queryByTestId('counseling-history')).toBeNull();
    expect(screen.getByTestId('counseling-mode-hint').props.children).toMatch(/Study plans/);
    // The restored exchange keeps its flag state.
    expect(screen.getByText('Flagged')).toBeTruthy();
  });

  it('shows a retry when history fails to load, then the empty state', async () => {
    api.get.mockRejectedValueOnce({ response: { status: 500, data: { detail: 'history down' } } });
    render(<CounselingScreen navigation={nav()} />);
    fireEvent.press(screen.getByTestId('counseling-history-toggle'));
    await waitFor(() => expect(screen.getByText('history down')).toBeTruthy());

    api.get.mockResolvedValue({ data: { items: [] } });
    fireEvent.press(screen.getByTestId('counseling-history-retry'));
    await waitFor(() => expect(screen.getByText('No previous conversations yet.')).toBeTruthy());
  });

  it('clears history only after confirmation', async () => {
    api.get.mockResolvedValue({ data: { items: historyItems } });
    render(<CounselingScreen navigation={nav()} />);
    await waitFor(() => expect(screen.getByTestId('counseling-history-count')).toBeTruthy());
    fireEvent.press(screen.getByTestId('counseling-history-toggle'));

    fireEvent.press(screen.getByTestId('counseling-history-clear'));
    expect(api.delete).not.toHaveBeenCalled();
    const buttons = alertSpy.mock.calls[0][2];
    await act(async () => { await buttons.find((b) => b.style === 'destructive').onPress(); });

    expect(api.delete).toHaveBeenCalledWith('/counseling/history');
    await waitFor(() => expect(screen.getByText('No previous conversations yet.')).toBeTruthy());
  });

  it('copies a question to the clipboard', async () => {
    api.post.mockResolvedValue(reply());
    render(<CounselingScreen navigation={nav()} />);
    ask('How do I negotiate salary?');
    await waitFor(() => expect(screen.getByText('Here is some advice.')).toBeTruthy());

    fireEvent.press(screen.getByTestId('counseling-copy-0'));
    await waitFor(() => expect(screen.getByText('Copied')).toBeTruthy());
    expect(Clipboard.setStringAsync).toHaveBeenCalledWith('How do I negotiate salary?');
  });

  it('toggles the flag on an answered exchange', async () => {
    api.post.mockImplementation((path) => (path === '/counseling'
      ? Promise.resolve(reply())
      : Promise.resolve({ data: { flagged: true } })));
    render(<CounselingScreen navigation={nav()} />);
    ask('How do I negotiate salary?');
    await waitFor(() => expect(screen.getByText('Here is some advice.')).toBeTruthy());

    fireEvent.press(screen.getByTestId('counseling-flag-0'));
    await waitFor(() => expect(screen.getByText('Flagged')).toBeTruthy());
    expect(api.post).toHaveBeenCalledWith('/counseling/history/new1/flag');
  });

  it('refuses to flag an exchange that has no stored reply', async () => {
    api.post.mockRejectedValue({ response: { status: 500, data: { detail: 'Counsel failed: boom' } } });
    render(<CounselingScreen navigation={nav()} />);
    ask('How do I negotiate salary?');
    await waitFor(() => expect(screen.getByText('Counsel failed: boom')).toBeTruthy());
    api.post.mockClear();

    fireEvent.press(screen.getByTestId('counseling-flag-0'));
    expect(api.post).not.toHaveBeenCalled();
    expect(alertSpy).toHaveBeenCalledWith('Not yet', expect.any(String));
  });

  it('re-asks an edited question, replacing only that exchange and its stored entry', async () => {
    api.post
      .mockResolvedValueOnce(reply({ id: 'a1', response: 'First answer.' }))
      .mockResolvedValueOnce(reply({ id: 'a2', response: 'Second answer.' }))
      .mockResolvedValueOnce(reply({ id: 'a3', response: 'Edited answer.' }));
    render(<CounselingScreen navigation={nav()} />);
    ask('First question');
    await waitFor(() => expect(screen.getByText('First answer.')).toBeTruthy());
    ask('Second question');
    await waitFor(() => expect(screen.getByText('Second answer.')).toBeTruthy());

    fireEvent.press(screen.getByTestId('counseling-edit-0'));
    fireEvent.changeText(screen.getByTestId('counseling-edit-input'), 'First question, reworded');
    fireEvent.press(screen.getByTestId('counseling-edit-save'));

    await waitFor(() => expect(screen.getByText('Edited answer.')).toBeTruthy());
    expect(api.delete).toHaveBeenCalledWith('/counseling/history/a1');
    expect(api.post).toHaveBeenLastCalledWith('/counseling', { mode: 'career', message: 'First question, reworded' }, expect.any(Object));
    expect(screen.queryByText('First answer.')).toBeNull();
    expect(screen.getByText('Second answer.')).toBeTruthy();
    // a1 was replaced by a3; a2 untouched.
    expect(screen.getByTestId('counseling-history-count').props.children).toBe(2);
  });

  it('shows the flattened server reason on failure', async () => {
    api.post.mockRejectedValue({ response: { status: 422, data: { detail: [{ loc: ['body', 'message'], msg: 'String should have at least 3 characters' }] } } });
    render(<CounselingScreen navigation={nav()} />);
    ask('Help me please');

    await waitFor(() => expect(screen.getByText('String should have at least 3 characters')).toBeTruthy());
    expect(screen.getByTestId('counseling-send-btn')).toBeTruthy();
  });

  it('on a 402 leaves an inline hint, raises no alert and stops the spinner', async () => {
    api.post.mockRejectedValue({ response: { status: 402, data: { detail: { code: 'insufficient_credits' } } } });
    render(<CounselingScreen navigation={nav()} />);
    ask('Help me please');

    await waitFor(() => expect(screen.getByText(/out of credits/i)).toBeTruthy());
    expect(alertSpy).not.toHaveBeenCalled();
    expect(screen.getByTestId('counseling-send-btn')).toBeTruthy();
  });

  it('adds no message when the request is cancelled', async () => {
    api.post.mockRejectedValue({ code: 'ERR_CANCELED', name: 'CanceledError' });
    render(<CounselingScreen navigation={nav()} />);
    ask('Help me please');

    await waitFor(() => expect(api.post).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByTestId('counseling-send-btn')).toBeTruthy());
    expect(screen.getByText('Help me please')).toBeTruthy();
    expect(screen.queryByText(/failed|out of credits/i)).toBeNull();
  });
});
