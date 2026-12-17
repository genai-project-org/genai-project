// Behaviour tests for the AI Workspace chat page: Stop, live-text reset, Regenerate,
// date-grouped history and the cleaner empty state. The axios client and `fetch` (the SSE
// stream) are faked; assertions go through what the user sees.
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { renderWithProviders } from '@/test/test-utils';
import { CHAT } from '@/constants/testIds';

vi.mock('@/lib/api', () => ({
  API_BASE: 'http://api.test/api',
  default: { get: vi.fn(), post: vi.fn(), delete: vi.fn(), patch: vi.fn() },
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

import api from '@/lib/api';
import Chat from './Chat';

const AUTH = { auth: { access_token: 'tok', refresh_token: 'r', user: { id: 'u' } } };
const MODELS = [{ id: 'claude-sonnet-5', name: 'Claude Sonnet 5', label: 'Smart', default: true, locked: false }];

function mockApi({ conversations = [], detail } = {}) {
  api.get.mockImplementation((url) => {
    if (url === '/chat/conversations') return Promise.resolve({ data: { items: conversations } });
    if (url === '/chat/models') return Promise.resolve({ data: { items: MODELS } });
    if (url === '/chat/flagged') return Promise.resolve({ data: { items: [] } });
    if (url === '/mcp/connectors') return Promise.resolve({ data: [] });
    if (detail && url.startsWith('/chat/conversations/')) return Promise.resolve({ data: detail });
    return Promise.resolve({ data: {} });
  });
  api.delete.mockResolvedValue({ data: {} });
}

// A fetch whose SSE body the test controls event by event, and which errors like a real
// fetch when its AbortSignal fires.
function fakeStream() {
  const enc = new TextEncoder();
  const calls = [];
  const streams = [];
  global.fetch = vi.fn((url, init) => {
    let controller;
    const body = new ReadableStream({ start(c) { controller = c; } });
    init.signal?.addEventListener('abort', () => {
      try { controller.error(new DOMException('Aborted', 'AbortError')); } catch { /* already closed */ }
    });
    calls.push({ url, init, body: JSON.parse(init.body) });
    streams.push({
      push: (obj) => controller.enqueue(enc.encode(`data: ${JSON.stringify(obj)}\n\n`)),
      close: () => { try { controller.close(); } catch { /* already closed */ } },
    });
    return Promise.resolve({ ok: true, body });
  });
  return { calls, streams };
}

const send = async (text) => {
  fireEvent.change(await screen.findByTestId(CHAT.input), { target: { value: text } });
  fireEvent.click(screen.getByTestId(CHAT.sendBtn));
};

beforeEach(() => {
  vi.clearAllMocks();
  mockApi();
});

describe('Stop', () => {
  test('replaces Send while a reply is streaming; stopping aborts the request and keeps the partial answer', async () => {
    const { calls, streams } = fakeStream();
    renderWithProviders(<Chat />, { preloadedState: AUTH, route: '/chat' });
    await send('write a poem');
    await waitFor(() => expect(streams).toHaveLength(1));

    await act(async () => {
      streams[0].push({ type: 'conversation', conversation_id: 'c1', user_message_id: 'u1' });
      streams[0].push({ type: 'meta', provider: 'anthropic', model: 'claude-sonnet-5' });
      streams[0].push({ type: 'delta', content: 'Roses are red' });
    });

    expect(await screen.findByText('Roses are red')).toBeInTheDocument(); // live text is on screen
    const stop = await screen.findByRole('button', { name: /stop generating/i });
    expect(screen.queryByTestId(CHAT.sendBtn)).not.toBeInTheDocument();

    fireEvent.click(stop);
    expect(calls[0].init.signal.aborted).toBe(true);

    // The live text is swapped for the saved message, so wait for that (the "Stopped" label).
    expect(await screen.findByText(/^stopped$/i)).toBeInTheDocument();
    expect(screen.getByText('Roses are red')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /stop generating/i })).not.toBeInTheDocument();
    expect(screen.getByTestId(CHAT.sendBtn)).toBeInTheDocument();
  });

  test('stopping before any text arrives leaves no empty reply behind', async () => {
    const { streams } = fakeStream();
    renderWithProviders(<Chat />, { preloadedState: AUTH, route: '/chat' });
    await send('hello');
    await waitFor(() => expect(streams).toHaveLength(1));
    fireEvent.click(await screen.findByRole('button', { name: /stop generating/i }));
    await waitFor(() => expect(screen.getByTestId(CHAT.sendBtn)).toBeInTheDocument());
    expect(screen.getAllByTestId(CHAT.message)).toHaveLength(1); // just the user's message
  });
});

describe('streamed text', () => {
  test('a "reset" event clears the live text (a plan that moves into the timeline)', async () => {
    const { streams } = fakeStream();
    renderWithProviders(<Chat />, { preloadedState: AUTH, route: '/chat' });
    await send('do things');
    await waitFor(() => expect(streams).toHaveLength(1));
    await act(async () => {
      streams[0].push({ type: 'delta', content: '1. First I will look it up' });
    });
    expect(await screen.findByText(/First I will look it up/)).toBeInTheDocument();
    await act(async () => {
      streams[0].push({ type: 'reset' });
    });
    await waitFor(() => expect(screen.queryByText(/First I will look it up/)).not.toBeInTheDocument());
  });

  test('the picked model is sent with the message', async () => {
    const { calls } = fakeStream();
    renderWithProviders(<Chat />, { preloadedState: AUTH, route: '/chat' });
    await screen.findByDisplayValue(/Claude Sonnet 5/i);
    await send('hi');
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].body.model).toBe('claude-sonnet-5');
  });
});

describe('Regenerate', () => {
  const detail = {
    messages: [
      { id: 'u1', role: 'user', content: 'What is 2+2?', attachments: [] },
      { id: 'a1', role: 'assistant', content: 'Four.', model: 'claude-sonnet-5' },
    ],
  };

  test('re-asks the same question: drops the old reply on the server, then streams a new one', async () => {
    mockApi({ conversations: [{ id: 'c1', title: 'Math', updated_at: new Date().toISOString() }], detail });
    const { calls } = fakeStream();
    renderWithProviders(<Chat />, { preloadedState: AUTH, route: '/chat' });
    fireEvent.click(await screen.findByText('Math'));
    expect(await screen.findByText('Four.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /regenerate/i }));
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/chat/conversations/c1/messages/u1'));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].body.content).toBe('What is 2+2?');
    expect(calls[0].body.conversation_id).toBe('c1');
  });

  test('only the latest reply offers Regenerate', async () => {
    mockApi({
      conversations: [{ id: 'c1', title: 'Math', updated_at: new Date().toISOString() }],
      detail: {
        messages: [
          { id: 'u1', role: 'user', content: 'one', attachments: [] },
          { id: 'a1', role: 'assistant', content: 'first reply' },
          { id: 'u2', role: 'user', content: 'two', attachments: [] },
          { id: 'a2', role: 'assistant', content: 'second reply' },
        ],
      },
    });
    fakeStream();
    renderWithProviders(<Chat />, { preloadedState: AUTH, route: '/chat' });
    fireEvent.click(await screen.findByText('Math'));
    await screen.findByText('second reply');
    expect(screen.getAllByRole('button', { name: /regenerate/i })).toHaveLength(1);
  });
});

describe('history sidebar', () => {
  test('groups chats by recency under date headings', async () => {
    const now = new Date();
    const old = new Date(now.getFullYear() - 1, 0, 5).toISOString();
    mockApi({
      conversations: [
        { id: 'c1', title: 'Fresh chat', updated_at: now.toISOString() },
        { id: 'c2', title: 'Ancient chat', updated_at: old },
        { id: 'c3', title: 'Starred chat', updated_at: old, pinned: true },
      ],
    });
    renderWithProviders(<Chat />, { preloadedState: AUTH, route: '/chat' });
    await screen.findByText('Fresh chat');
    const headings = screen.getAllByTestId('chat-group-label').map((n) => n.textContent);
    expect(headings).toEqual(['Pinned', 'Today', 'Older']);
  });
});

describe('renaming chats', () => {
  const chat = (over = {}) => ({ id: 'c1', title: 'Math homework', updated_at: new Date().toISOString(), ...over });
  const open = async () => {
    mockApi({ conversations: [chat()] });
    api.patch.mockResolvedValue({ data: { ok: true } });
    renderWithProviders(<Chat />, { preloadedState: AUTH, route: '/chat' });
    fireEvent.click(await screen.findByRole('button', { name: 'Rename chat' }));
    return screen.findByTestId('chat-rename-input');
  };

  test('the pencil turns the title into a box that starts with the current name', async () => {
    const box = await open();
    expect(box).toHaveValue('Math homework');
    expect(box).toHaveFocus();
  });

  test('Enter saves the new name through the API and shows it in the list', async () => {
    const box = await open();
    fireEvent.change(box, { target: { value: '  Algebra notes  ' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/chat/conversations/c1', { title: 'Algebra notes' }));
    expect(await screen.findByText('Algebra notes')).toBeInTheDocument();
    expect(screen.queryByTestId('chat-rename-input')).not.toBeInTheDocument();
  });

  test('Escape cancels without calling the API', async () => {
    const box = await open();
    fireEvent.change(box, { target: { value: 'Something else' } });
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(api.patch).not.toHaveBeenCalled();
    expect(await screen.findByText('Math homework')).toBeInTheDocument();
  });

  test.each([['blank', '   '], ['unchanged', 'Math homework']])('a %s name is not sent', async (_label, value) => {
    const box = await open();
    fireEvent.change(box, { target: { value } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(api.patch).not.toHaveBeenCalled();
    expect(await screen.findByText('Math homework')).toBeInTheDocument();
  });

  test('clicking away saves, like Enter', async () => {
    const box = await open();
    fireEvent.change(box, { target: { value: 'Geometry' } });
    fireEvent.blur(box);
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/chat/conversations/c1', { title: 'Geometry' }));
  });

  test('if saving fails the old name comes back and you are told why', async () => {
    const { toast } = await import('sonner');
    const box = await open();
    api.patch.mockRejectedValue({ response: { data: { detail: 'Not found' } } });
    fireEvent.change(box, { target: { value: 'Geometry' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Not found'));
    expect(await screen.findByText('Math homework')).toBeInTheDocument();
  });

  test('double-clicking the title also starts renaming', async () => {
    mockApi({ conversations: [chat()] });
    renderWithProviders(<Chat />, { preloadedState: AUTH, route: '/chat' });
    fireEvent.doubleClick(await screen.findByText('Math homework'));
    expect(await screen.findByTestId('chat-rename-input')).toBeInTheDocument();
  });
});

describe('sharing from the chat page', () => {
  const detail = {
    messages: [
      { id: 'u1', role: 'user', content: 'What is 2+2?', attachments: [] },
      { id: 'a1', role: 'assistant', content: 'Four.', model: 'claude-sonnet-5' },
    ],
  };

  test('a brand-new chat has nothing to share, so there is no Share button', async () => {
    mockApi();
    renderWithProviders(<Chat />, { preloadedState: AUTH, route: '/chat' });
    await screen.findByTestId(CHAT.input);
    expect(screen.queryByRole('button', { name: /^share$/i })).not.toBeInTheDocument();
  });

  test('an open chat with messages shows Share, which asks about that chat', async () => {
    mockApi({ conversations: [{ id: 'c1', title: 'Math', updated_at: new Date().toISOString() }], detail });
    renderWithProviders(<Chat />, { preloadedState: AUTH, route: '/chat' });
    fireEvent.click(await screen.findByText('Math'));
    await screen.findByText('Four.');
    fireEvent.click(screen.getByRole('button', { name: /^share$/i }));
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/chat/conversations/c1/share'));
  });
});

describe('empty state', () => {
  test('starts clean, and starter prompts appear only after choosing a category', async () => {
    renderWithProviders(<Chat />, { preloadedState: AUTH, route: '/chat' });
    const empty = await screen.findByTestId(CHAT.emptyState);
    expect(within(empty).getByText(/how can i help you today/i)).toBeInTheDocument();
    expect(within(empty).queryByText('Tweet')).not.toBeInTheDocument();

    fireEvent.click(within(empty).getByRole('button', { name: /^Social$/ }));
    expect(within(empty).getByText('Tweet')).toBeInTheDocument();

    fireEvent.click(within(empty).getByRole('button', { name: /^Social$/ }));
    expect(within(empty).queryByText('Tweet')).not.toBeInTheDocument();
  });
});

describe('Questions with options', () => {
  const Q = { questions: [{ question: 'Which channel?', options: ['#general', '#dev'], multi_select: false }] };

  test('a question from the assistant shows as a card; Send answer posts the pick as the next message', async () => {
    const { calls, streams } = fakeStream();
    renderWithProviders(<Chat />, { preloadedState: AUTH, route: '/chat' });
    await send('post hello to slack');
    await waitFor(() => expect(streams).toHaveLength(1));

    await act(async () => {
      streams[0].push({ type: 'conversation', conversation_id: 'c1', user_message_id: 'u1' });
      streams[0].push({ type: 'question', id: 'q1', ...Q });
      streams[0].push({ type: 'delta', content: 'Two channels match.' });
      streams[0].push({ type: 'done', content: 'Two channels match.' });
      streams[0].close();
    });

    expect(await screen.findByText('Which channel?')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /send answer/i })).toBeDisabled();

    fireEvent.click(screen.getByRole('radio', { name: '#dev' }));
    fireEvent.click(screen.getByRole('button', { name: /send answer/i }));

    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1].body.content).toBe('Which channel?: #dev');
    expect(calls[1].body.conversation_id).toBe('c1');
    // The user's answer shows up as their message.
    expect(await screen.findByText('Which channel?: #dev')).toBeInTheDocument();
  });

  test('once answered, the card is locked and shows the choice', async () => {
    const { streams } = fakeStream();
    renderWithProviders(<Chat />, { preloadedState: AUTH, route: '/chat' });
    await send('post hello');
    await waitFor(() => expect(streams).toHaveLength(1));
    await act(async () => {
      streams[0].push({ type: 'conversation', conversation_id: 'c1', user_message_id: 'u1' });
      streams[0].push({ type: 'question', id: 'q1', ...Q });
      streams[0].push({ type: 'delta', content: 'Which one?' });
      streams[0].close();
    });
    fireEvent.click(await screen.findByRole('radio', { name: '#general' }));
    fireEvent.click(screen.getByRole('button', { name: /send answer/i }));
    await waitFor(() => expect(streams).toHaveLength(2));

    expect(screen.getByRole('radio', { name: '#general' })).toBeDisabled();
    expect(screen.getByRole('radio', { name: '#general' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.queryByRole('button', { name: /send answer/i })).not.toBeInTheDocument();
  });

  test('reopening a saved conversation re-renders the card, answered or not', async () => {
    mockApi({
      conversations: [{ id: 'c9', title: 'Slack post', updated_at: new Date().toISOString() }],
      detail: {
        conversation: { id: 'c9', title: 'Slack post' },
        messages: [
          { id: 'm1', role: 'user', content: 'post hello' },
          { id: 'm2', role: 'assistant', content: 'Two channels match.', question: Q },
          { id: 'm3', role: 'user', content: 'Which channel?: #dev' },
          { id: 'm4', role: 'assistant', content: 'Posted.', question: { questions: [{ question: 'Pin it?', options: ['Yes', 'No'] }] } },
        ],
      },
    });
    fakeStream();
    renderWithProviders(<Chat />, { preloadedState: AUTH, route: '/chat' });
    fireEvent.click(await screen.findByText('Slack post'));

    const old = await screen.findByRole('radio', { name: '#dev' });
    expect(old).toBeDisabled();                       // answered earlier
    expect(old).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('radio', { name: 'Yes' })).toBeEnabled();   // the latest is still open
  });
});

describe('Thumbs feedback', () => {
  const detail = (extra = {}) => ({
    conversation: { id: 'c9', title: 'Rated chat' },
    messages: [
      { id: 'm1', role: 'user', content: 'hello' },
      { id: 'm2', role: 'assistant', content: 'Hi there', ...extra },
    ],
  });
  const open = async (extra) => {
    mockApi({ conversations: [{ id: 'c9', title: 'Rated chat', updated_at: new Date().toISOString() }], detail: detail(extra) });
    fakeStream();
    renderWithProviders(<Chat />, { preloadedState: AUTH, route: '/chat' });
    fireEvent.click(await screen.findByText('Rated chat'));
    await screen.findByText('Hi there');
  };
  const up = () => screen.getByRole('button', { name: /good response/i });
  const down = () => screen.getByRole('button', { name: /bad response/i });

  test('a thumb posts the rating and shows as pressed; the other thumb stays off', async () => {
    await open();
    api.post.mockResolvedValue({ data: { feedback: 'up' } });
    fireEvent.click(up());
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/chat/messages/m2/feedback', { value: 'up' }));
    expect(up()).toHaveAttribute('aria-pressed', 'true');
    expect(down()).toHaveAttribute('aria-pressed', 'false');
  });

  test('clicking the same thumb again clears the rating; the other thumb switches it', async () => {
    await open({ feedback: 'up' });
    expect(up()).toHaveAttribute('aria-pressed', 'true');

    api.post.mockResolvedValue({ data: { feedback: null } });
    fireEvent.click(up());
    await waitFor(() => expect(api.post).toHaveBeenLastCalledWith('/chat/messages/m2/feedback', { value: null }));
    expect(up()).toHaveAttribute('aria-pressed', 'false');

    api.post.mockResolvedValue({ data: { feedback: 'down' } });
    fireEvent.click(down());
    await waitFor(() => expect(api.post).toHaveBeenLastCalledWith('/chat/messages/m2/feedback', { value: 'down' }));
    expect(down()).toHaveAttribute('aria-pressed', 'true');
  });

  test('if saving fails the rating goes back and the user is told', async () => {
    const { toast } = await import('sonner');
    await open({ feedback: 'up' });
    api.post.mockRejectedValue({ response: { data: { detail: 'nope' } } });
    fireEvent.click(down());
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(up()).toHaveAttribute('aria-pressed', 'true');
    expect(down()).toHaveAttribute('aria-pressed', 'false');
  });

  test('a reply that has just streamed can be rated once the server reports its id', async () => {
    const { streams } = fakeStream();
    renderWithProviders(<Chat />, { preloadedState: AUTH, route: '/chat' });
    await send('hi');
    await waitFor(() => expect(streams).toHaveLength(1));
    await act(async () => {
      streams[0].push({ type: 'conversation', conversation_id: 'c1', user_message_id: 'u1' });
      streams[0].push({ type: 'delta', content: 'Fresh reply' });
      streams[0].push({ type: 'saved', assistant_message_id: 'a77', balance: 10 });
      streams[0].close();
    });
    await screen.findByText('Fresh reply');
    api.post.mockResolvedValue({ data: { feedback: 'up' } });
    fireEvent.click(up());
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/chat/messages/a77/feedback', { value: 'up' }));
  });

  test('your own messages and a reply with no saved id have no thumbs', async () => {
    const { streams } = fakeStream();
    renderWithProviders(<Chat />, { preloadedState: AUTH, route: '/chat' });
    await send('hi');
    await waitFor(() => expect(streams).toHaveLength(1));
    await act(async () => {
      streams[0].push({ type: 'delta', content: 'No id yet' });
      streams[0].close();
    });
    await screen.findByText('No id yet');
    expect(screen.queryByRole('button', { name: /good response/i })).not.toBeInTheDocument();
  });
});

describe('Document attachments', () => {
  const pick = async (file) => {
    fireEvent.change(await screen.findByTestId('chat-file-input'), { target: { files: [file] } });
  };
  const DOC = { doc_id: 'd1', kind: 'document', filename: 'notes.txt', content_type: 'text/plain', chars: 29, truncated: false };

  test('a text or PDF file is uploaded as a document and shows as a chip; sending carries its id, not its text', async () => {
    const { calls } = fakeStream();
    api.post.mockResolvedValue({ data: DOC });
    renderWithProviders(<Chat />, { preloadedState: AUTH, route: '/chat' });
    await pick(new File(['hello'], 'notes.txt', { type: 'text/plain' }));

    expect(await screen.findByText('notes.txt')).toBeInTheDocument();
    expect(api.post).toHaveBeenCalledWith('/uploads/document', expect.any(FormData), expect.anything());

    await send('summarise this');
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].body.attachments).toEqual([
      { kind: 'document', doc_id: 'd1', filename: 'notes.txt', content_type: 'text/plain' },
    ]);
  });

  test('Word, PowerPoint and Excel files are offered in the picker and go to the document endpoint', async () => {
    api.post.mockResolvedValue({ data: { ...DOC, filename: 'plan.docx', content_type: 'application/octet-stream' } });
    renderWithProviders(<Chat />, { preloadedState: AUTH, route: '/chat' });
    const input = await screen.findByTestId('chat-file-input');
    for (const ext of ['.docx', '.pptx', '.xlsx']) expect(input.accept).toContain(ext);
    await pick(new File(['x'], 'plan.docx', { type: '' }));
    await screen.findByText('plan.docx');
    expect(api.post).toHaveBeenCalledWith('/uploads/document', expect.any(FormData), expect.anything());
  });

  test('images still go to the image endpoint', async () => {
    api.post.mockResolvedValue({ data: { url: 'http://img/1.png', content_type: 'image/png', filename: 'a.png', key: 'k' } });
    renderWithProviders(<Chat />, { preloadedState: AUTH, route: '/chat' });
    await pick(new File(['x'], 'a.png', { type: 'image/png' }));
    await screen.findByText('a.png');
    expect(api.post).toHaveBeenCalledWith('/uploads/image', expect.any(FormData), expect.anything());
  });

  test('a scanned file says its text was read from pictures, and that detail is not sent with the message', async () => {
    api.post.mockResolvedValue({ data: { ...DOC, filename: 'scan.pdf', content_type: 'application/pdf', ocr_pictures: 2 } });
    renderWithProviders(<Chat />, { preloadedState: AUTH, route: '/chat' });
    await pick(new File(['x'], 'scan.pdf', { type: 'application/pdf' }));
    await screen.findByText(/read from 2 scanned pages or pictures/i);
    fireEvent.change(await screen.findByTestId(CHAT.input), { target: { value: 'Summarise it' } });
    fireEvent.click(screen.getByTestId(CHAT.sendBtn));
    await waitFor(() => expect(global.fetch).toHaveBeenCalled());
    const body = JSON.parse(global.fetch.mock.calls[0][1].body);
    expect(body.attachments[0]).toEqual({ kind: 'document', doc_id: 'd1', filename: 'scan.pdf', content_type: 'application/pdf' });
  });

  test('a message is not sent while a file is still uploading, so the file is never left behind', async () => {
    const { toast } = await import('sonner');
    let finish;
    api.post.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    renderWithProviders(<Chat />, { preloadedState: AUTH, route: '/chat' });
    await pick(new File(['x'], 'a.png', { type: 'image/png' }));
    fireEvent.change(await screen.findByTestId(CHAT.input), { target: { value: 'Read this image' } });
    expect(screen.getByTestId(CHAT.sendBtn)).toBeDisabled();
    fireEvent.keyDown(screen.getByTestId(CHAT.input), { key: 'Enter' });
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/finish uploading/i)));
    expect(global.fetch).not.toHaveBeenCalled();
    expect(screen.getByTestId(CHAT.input)).toHaveValue('Read this image');   // what you typed is kept

    finish({ data: { url: 'http://img/1.png', content_type: 'image/png', filename: 'a.png', key: 'k' } });
    await screen.findByText('a.png');
    await waitFor(() => expect(screen.getByTestId(CHAT.sendBtn)).toBeEnabled());
  });

  test('the server explains why a file was refused, and nothing is attached', async () => {
    const { toast } = await import('sonner');
    api.post.mockRejectedValue({ response: { data: { detail: 'Unsupported file type.' } } });
    renderWithProviders(<Chat />, { preloadedState: AUTH, route: '/chat' });
    await pick(new File(['x'], 'tool.exe', { type: 'application/x-msdownload' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Unsupported file type.'));
    expect(screen.queryByText('tool.exe')).not.toBeInTheDocument();
  });

  test('a file over 8MB is refused before uploading', async () => {
    const { toast } = await import('sonner');
    renderWithProviders(<Chat />, { preloadedState: AUTH, route: '/chat' });
    const big = new File(['x'], 'huge.pdf', { type: 'application/pdf' });
    Object.defineProperty(big, 'size', { value: 9 * 1024 * 1024 });
    await pick(big);
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/8MB/)));
    expect(api.post).not.toHaveBeenCalled();
  });

  test('a document can be removed before sending', async () => {
    api.post.mockResolvedValue({ data: DOC });
    renderWithProviders(<Chat />, { preloadedState: AUTH, route: '/chat' });
    await pick(new File(['hello'], 'notes.txt', { type: 'text/plain' }));
    await screen.findByText('notes.txt');
    fireEvent.click(screen.getByRole('button', { name: /remove notes\.txt/i }));
    expect(screen.queryByText('notes.txt')).not.toBeInTheDocument();
  });

  test('a saved message with a document shows a file chip, not a broken image', async () => {
    mockApi({
      conversations: [{ id: 'c9', title: 'Docs chat', updated_at: new Date().toISOString() }],
      detail: {
        conversation: { id: 'c9', title: 'Docs chat' },
        messages: [
          { id: 'm1', role: 'user', content: 'what is the code?', attachments: [DOC] },
          { id: 'm2', role: 'assistant', content: 'PINEAPPLE' },
        ],
      },
    });
    fakeStream();
    renderWithProviders(<Chat />, { preloadedState: AUTH, route: '/chat' });
    fireEvent.click(await screen.findByText('Docs chat'));
    expect(await screen.findByText('notes.txt')).toBeInTheDocument();
    expect(document.querySelector('img[alt="notes.txt"]')).toBeNull();
  });
});

describe('Attachment preview card', () => {
  const pick = async (file) => fireEvent.change(await screen.findByTestId('chat-file-input'), { target: { files: [file] } });
  const DOC = {
    doc_id: 'd1', kind: 'document', filename: 'notes.txt', content_type: 'text/plain',
    chars: 1234, truncated: false, preview: 'Project Orion status notes\nBudget: 4.2 lakh',
  };

  test('shows the file type, size and the first lines before you send', async () => {
    api.post.mockResolvedValue({ data: DOC });
    renderWithProviders(<Chat />, { preloadedState: AUTH, route: '/chat' });
    await pick(new File(['x'], 'notes.txt', { type: 'text/plain' }));
    const card = await screen.findByTestId('attachment-preview');
    expect(within(card).getByText('notes.txt')).toBeInTheDocument();
    expect(within(card).getByText(/TXT/)).toBeInTheDocument();
    expect(within(card).getByText(/1,234 characters/)).toBeInTheDocument();
    expect(within(card).getByText(/Project Orion status notes/)).toBeInTheDocument();
  });

  test('says when only the start of a long file will be used', async () => {
    api.post.mockResolvedValue({ data: { ...DOC, chars: 40000, truncated: true } });
    renderWithProviders(<Chat />, { preloadedState: AUTH, route: '/chat' });
    await pick(new File(['x'], 'big.txt', { type: 'text/plain' }));
    expect(await screen.findByText(/only the first part/i)).toBeInTheDocument();
  });

  test('the card can be expanded and collapsed', async () => {
    api.post.mockResolvedValue({ data: DOC });
    renderWithProviders(<Chat />, { preloadedState: AUTH, route: '/chat' });
    await pick(new File(['x'], 'notes.txt', { type: 'text/plain' }));
    const toggle = await screen.findByRole('button', { name: /show more/i });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggle);
    expect(screen.getByRole('button', { name: /show less/i })).toHaveAttribute('aria-expanded', 'true');
  });

  test('a PDF is labelled PDF', async () => {
    api.post.mockResolvedValue({ data: { ...DOC, filename: 'invoice.pdf', content_type: 'application/pdf' } });
    renderWithProviders(<Chat />, { preloadedState: AUTH, route: '/chat' });
    await pick(new File(['x'], 'invoice.pdf', { type: 'application/pdf' }));
    expect(within(await screen.findByTestId('attachment-preview')).getByText(/PDF/)).toBeInTheDocument();
  });

  test('the preview text is not sent to the server with the message', async () => {
    const { calls } = fakeStream();
    api.post.mockResolvedValue({ data: DOC });
    renderWithProviders(<Chat />, { preloadedState: AUTH, route: '/chat' });
    await pick(new File(['x'], 'notes.txt', { type: 'text/plain' }));
    await screen.findByTestId('attachment-preview');
    await send('summarise');
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].body.attachments[0]).toEqual({ kind: 'document', doc_id: 'd1', filename: 'notes.txt', content_type: 'text/plain' });
  });

  test('an image attachment shows a small thumbnail', async () => {
    api.post.mockResolvedValue({ data: { url: 'http://img/a.png', content_type: 'image/png', filename: 'a.png', key: 'k' } });
    renderWithProviders(<Chat />, { preloadedState: AUTH, route: '/chat' });
    await pick(new File(['x'], 'a.png', { type: 'image/png' }));
    const card = await screen.findByTestId('attachment-preview');
    expect(within(card).getByRole('img', { name: 'a.png' })).toHaveAttribute('src', 'http://img/a.png');
  });
});
