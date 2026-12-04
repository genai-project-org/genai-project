/**
 * ChatScreen Workspace behaviour: @-mention autocomplete and chips, `mentions` sent with the
 * stream request, the live orchestration timeline built from SSE events, saved timelines on
 * reopen, and that an ordinary (no-connector) chat still streams and commits normally.
 * The network layer (`api`, `postSSE`) is mocked; tests drive the SSE events by hand.
 */
import React from 'react';
import { Alert } from 'react-native';
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react-native';
import ChatScreen from '../ChatScreen';
import api from '../../api';
import { postSSE } from '../../services/sse';

jest.mock('../../api', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn() },
  API_BASE: 'https://api.test/api',
}));

jest.mock('../../services/sse', () => ({ postSSE: jest.fn() }));

const mockDispatch = jest.fn();
jest.mock('react-redux', () => ({
  useSelector: (fn) => fn({ auth: { access_token: 'tok-1' } }),
  useDispatch: () => mockDispatch,
}));

jest.mock('../../store/store', () => ({
  store: { getState: () => ({ auth: { access_token: 'tok-2' } }) },
}));

jest.mock('expo-image-picker', () => ({ launchImageLibraryAsync: jest.fn(), MediaTypeOptions: { Images: 'Images' } }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('react-native-markdown-display', () => {
  const { Text } = require('react-native');
  return { __esModule: true, default: ({ children }) => <Text>{children}</Text> };
});
jest.mock('../../components/ReportButton', () => () => null);
jest.mock('../../components/ConnectorLogo', () => () => null);

const CONNECTORS = [
  { id: 'github', display_name: 'GitHub', category: 'Developer', auth_type: 'oauth2', configured: true, connected: true, enabled: true, mcp_status: 'ready' },
  { id: 'google_calendar', display_name: 'Google Calendar', category: 'Productivity', auth_type: 'oauth2', configured: true, connected: false, mcp_status: 'ready' },
];

const STEP = {
  type: 'step', id: 's1', index: 1, status: 'running', connector_id: 'github', connector_name: 'GitHub', tool: 'list_issues',
  title: 'GitHub: List issues', args: { repo: 'acme/app' }, args_readable: [{ label: 'Repo', value: 'acme/app' }],
  summary: null, raw: null, error: null, friendly_error: null, duration_ms: null, retryable: false,
};

function mockApi({ conversation } = {}) {
  api.get.mockImplementation((path) => {
    if (path === '/chat/models') return Promise.resolve({ data: { items: [{ id: 'iema', name: 'IEMA Auto', default: true }] } });
    if (path === '/mcp/connectors') return Promise.resolve({ data: CONNECTORS });
    if (path.startsWith('/chat/conversations/')) return Promise.resolve({ data: conversation });
    if (path === '/wallet/') return Promise.resolve({ data: { total: 10 } });
    return Promise.reject(new Error(`unexpected path ${path}`));
  });
}

/** Makes postSSE hang until the test finishes it; returns handles to feed events. */
function captureStream() {
  const stream = {};
  postSSE.mockImplementation((opts) => new Promise((resolve, reject) => {
    stream.opts = opts;
    stream.emit = (e) => act(() => { opts.onEvent(e); });
    stream.finish = () => act(async () => { resolve(); });
    stream.fail = (err) => act(async () => { reject(err); });
  }));
  return stream;
}

function makeNavigation() {
  return { navigate: jest.fn(), goBack: jest.fn(), addListener: jest.fn(() => jest.fn()) };
}

async function renderChat(params) {
  const navigation = makeNavigation();
  render(<ChatScreen navigation={navigation} route={{ params }} />);
  await waitFor(() => expect(api.get).toHaveBeenCalledWith('/mcp/connectors'));
  await act(async () => {});
  return navigation;
}

function type(text) {
  fireEvent.changeText(screen.getByTestId('chat-input'), text);
  fireEvent(screen.getByTestId('chat-input'), 'selectionChange', { nativeEvent: { selection: { start: text.length, end: text.length } } });
}

describe('ChatScreen workspace', () => {
  let alertSpy;

  beforeEach(() => {
    api.get.mockReset();
    api.post.mockReset();
    postSSE.mockReset();
    mockDispatch.mockReset();
    mockApi();
    alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  });

  afterEach(() => alertSpy.mockRestore());

  it('suggests connectors while typing "@", filters them and inserts the picked one as a chip', async () => {
    await renderChat();
    expect(screen.queryByTestId('mention-list')).toBeNull();

    type('check @');
    expect(screen.getByTestId('mention-option-github')).toBeTruthy();
    expect(screen.getByTestId('mention-option-google_calendar')).toBeTruthy();

    type('check @goo');
    expect(screen.queryByTestId('mention-option-github')).toBeNull();

    fireEvent.press(screen.getByTestId('mention-option-google_calendar'));
    expect(screen.getByTestId('chat-input').props.value).toBe('check @GoogleCalendar ');
    expect(screen.queryByTestId('mention-list')).toBeNull();
    expect(screen.getByTestId('mention-chip-google_calendar')).toHaveTextContent('@Google Calendar · not connected');
  });

  it('removes a mention when its chip is dismissed', async () => {
    await renderChat();
    type('@GitHub open issues');
    fireEvent.press(screen.getByLabelText('Remove GitHub'));
    expect(screen.getByTestId('chat-input').props.value).toBe('open issues');
    expect(screen.queryByTestId('mention-chips')).toBeNull();
  });

  it('sends the mentioned connector ids to the stream endpoint', async () => {
    const stream = captureStream();
    await renderChat();
    type('@GitHub list my issues');
    fireEvent.press(screen.getByTestId('chat-send'));

    expect(stream.opts.url).toBe('https://api.test/api/chat/stream');
    expect(stream.opts.token).toBe('tok-1');
    expect(stream.opts.body).toEqual({
      content: '@GitHub list my issues', conversation_id: null, attachments: [], model: undefined, mentions: ['github'],
    });
    await stream.finish();
  });

  it('renders the live timeline from plan and step events, then keeps it on the reply', async () => {
    const stream = captureStream();
    await renderChat();
    type('@GitHub list my issues');
    fireEvent.press(screen.getByTestId('chat-send'));

    expect(screen.getByTestId('chat-status')).toHaveTextContent('Thinking...');
    stream.emit({ type: 'conversation', conversation_id: 'c1', user_message_id: 'u1' });
    stream.emit({ type: 'meta', provider: 'anthropic', model: 'model-x' });
    stream.emit({ type: 'plan', text: '1. Look up issues', items: ['Look up issues'] });
    stream.emit({ type: 'tool_status', message: 'Using GitHub...' });
    stream.emit(STEP);

    expect(screen.getByText('Working on it…')).toBeTruthy();
    expect(screen.getByText('Look up issues')).toBeTruthy();
    expect(screen.getByText('Running')).toBeTruthy();
    expect(screen.getByTestId('chat-status')).toHaveTextContent('Using GitHub...');

    // The same step id arrives again with its result: updated in place, not duplicated.
    stream.emit({ ...STEP, status: 'done', summary: 'Found 3 open issues', raw: '[...]', duration_ms: 420 });
    expect(screen.getAllByTestId('workspace-step')).toHaveLength(1);
    expect(screen.getByText('Found 3 open issues')).toBeTruthy();

    stream.emit({ type: 'delta', content: 'You have ' });
    stream.emit({ type: 'delta', content: '3 open issues.' });
    expect(screen.getByText('You have 3 open issues.')).toBeTruthy();

    stream.emit({ type: 'saved', assistant_message_id: 'a1', credits_used: 1, balance: 41 });
    await stream.finish();

    expect(mockDispatch).toHaveBeenCalledWith(expect.objectContaining({ payload: 41 }));
    expect(screen.getByText('Workspace run')).toBeTruthy();
    expect(screen.getByText('1 of 1 step done')).toBeTruthy();
    expect(screen.getByText('You have 3 open issues.')).toBeTruthy();
    expect(screen.getByTestId('chat-send')).toBeTruthy();
  });

  it('opens the Connectors screen from a step that needs a connection', async () => {
    const stream = captureStream();
    const navigation = await renderChat();
    type('@GoogleCalendar what is on tomorrow');
    fireEvent.press(screen.getByTestId('chat-send'));
    expect(stream.opts.body.mentions).toEqual(['google_calendar']);

    stream.emit({
      ...STEP, status: 'needs_connect', connector_id: 'google_calendar', connector_name: 'Google Calendar', tool: 'connect',
      title: 'Connect Google Calendar', args: {}, args_readable: [], friendly_error: "Google Calendar isn't connected yet — connect it to run this.",
    });
    stream.emit({ type: 'delta', content: 'Connect Google Calendar first.' });
    await stream.finish();

    fireEvent.press(screen.getByTestId('workspace-step-connect'));
    expect(navigation.navigate).toHaveBeenCalledWith('Connectors', { connect: 'google_calendar' });
  });

  it('keeps the steps visible when the run ends without a final answer', async () => {
    const stream = captureStream();
    await renderChat();
    type('@GitHub do it');
    fireEvent.press(screen.getByTestId('chat-send'));
    stream.emit({ ...STEP, status: 'failed', friendly_error: 'GitHub timed out.', retryable: true });
    stream.emit({ type: 'error', message: 'Upstream model error' });
    await stream.finish();

    expect(screen.getByText('GitHub timed out.')).toBeTruthy();
    expect(screen.getByText('Upstream model error')).toBeTruthy();
    expect(screen.getByTestId('workspace-step-retry')).toBeTruthy();
  });

  it('streams an ordinary chat with no connectors involved', async () => {
    const stream = captureStream();
    await renderChat();
    type('hello there');
    fireEvent.press(screen.getByTestId('chat-send'));
    expect(stream.opts.body.mentions).toEqual([]);
    expect(screen.getByText('hello there')).toBeTruthy();
    expect(screen.getByTestId('chat-stop')).toBeTruthy();

    stream.emit({ type: 'meta', provider: 'openai', model: 'model-y' });
    stream.emit({ type: 'delta', content: 'Hi!' });
    stream.emit({ type: 'saved', assistant_message_id: 'a9', balance: 9 });
    await stream.finish();

    expect(screen.getByText('Hi!')).toBeTruthy();
    expect(screen.getByText('model-y')).toBeTruthy();
    expect(screen.queryByTestId('workspace-timeline')).toBeNull();
    expect(alertSpy).not.toHaveBeenCalled();
  });

  it('reports a failed request and lets the user send again', async () => {
    const stream = captureStream();
    await renderChat();
    type('hello');
    fireEvent.press(screen.getByTestId('chat-send'));
    await stream.fail(Object.assign(new Error('Conversation not found'), { status: 404 }));

    expect(alertSpy).toHaveBeenCalledWith('Chat error', 'Conversation not found');
    expect(screen.getByTestId('chat-send')).toBeTruthy();
  });

  it('refreshes an expired token once and retries the stream', async () => {
    postSSE
      .mockRejectedValueOnce(Object.assign(new Error('Unauthorized'), { status: 401 }))
      .mockResolvedValueOnce();
    await renderChat();
    type('hello');
    await act(async () => { fireEvent.press(screen.getByTestId('chat-send')); });

    await waitFor(() => expect(postSSE).toHaveBeenCalledTimes(2));
    expect(api.get).toHaveBeenCalledWith('/wallet/');
    expect(postSSE.mock.calls[1][0].token).toBe('tok-2');
    expect(alertSpy).not.toHaveBeenCalled();
  });

  it('keeps the partial reply when generation is stopped', async () => {
    const stream = captureStream();
    await renderChat();
    type('write a poem');
    fireEvent.press(screen.getByTestId('chat-send'));
    stream.emit({ type: 'delta', content: 'Roses are' });

    fireEvent.press(screen.getByTestId('chat-stop'));
    expect(stream.opts.signal.aborted).toBe(true);
    await stream.fail(Object.assign(new Error('Stopped'), { aborted: true }));

    expect(screen.getByText('Roses are')).toBeTruthy();
    expect(alertSpy).not.toHaveBeenCalled();
  });

  it('re-renders saved timelines when a conversation is reopened', async () => {
    mockApi({
      conversation: {
        conversation: { id: 'c1' },
        messages: [
          { id: 'u1', role: 'user', content: '@GitHub list my issues' },
          {
            id: 'a1', role: 'assistant', content: 'You have 3 open issues.', model: 'model-x',
            plan: { text: '', items: ['Look up issues'] },
            steps: [{ ...STEP, type: undefined, status: 'done', summary: 'Found 3 open issues', raw: '[...]' }],
          },
          { id: 'a2', role: 'assistant', content: 'Plain reply', plan: null, steps: [] },
        ],
      },
    });
    await renderChat({ conversationId: 'c1', title: 'Issues' });

    await waitFor(() => expect(screen.getByText('You have 3 open issues.')).toBeTruthy());
    expect(screen.getAllByTestId('workspace-timeline')).toHaveLength(1);
    expect(screen.getByText('Look up issues')).toBeTruthy();
    expect(screen.getByText('Found 3 open issues')).toBeTruthy();
    expect(screen.getByText('Plain reply')).toBeTruthy();
  });

  it('tolerates a conversation payload without messages', async () => {
    mockApi({ conversation: { conversation: { id: 'c1' } } });
    await renderChat({ conversationId: 'c1' });
    expect(screen.getByTestId('chat-input')).toBeTruthy();
  });
});
