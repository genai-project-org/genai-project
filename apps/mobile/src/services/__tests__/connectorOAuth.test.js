/**
 * Unit tests for src/services/connectorOAuth.js: connector OAuth from the app
 * through the web callback bridge. `api` and expo-web-browser are mocked.
 */
import * as WebBrowser from 'expo-web-browser';
import api from '../../api';
import {
  CONNECTOR_REDIRECT_URI,
  CONNECTOR_RETURN_URL,
  connectWithOAuth,
  parseOAuthReturn,
} from '../connectorOAuth';

jest.mock('../../api', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }));
jest.mock('expo-web-browser', () => ({ openAuthSessionAsync: jest.fn() }));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { extra: {} } } }));

const AUTHORIZE = 'https://github.com/login/oauth/authorize?client_id=abc&state=github%3A%3Axyz';

describe('services/connectorOAuth', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    api.get.mockResolvedValue({ data: { authorize_url: AUTHORIZE } });
    api.post.mockResolvedValue({ data: { ok: true } });
  });

  it('uses the one redirect URI the providers have registered and returns on the app scheme', () => {
    expect(CONNECTOR_REDIRECT_URI).toBe('https://iema.ai/connectors/oauth-callback');
    expect(CONNECTOR_RETURN_URL).toBe('iemaai://connectors/oauth-callback');
  });

  it('runs the full flow: authorize URL, auth session, code exchange', async () => {
    WebBrowser.openAuthSessionAsync.mockResolvedValue({
      type: 'success',
      url: 'iemaai://connectors/oauth-callback?code=c0de&state=github%3A%3Axyz',
    });

    const result = await connectWithOAuth('github');

    expect(api.get).toHaveBeenCalledWith('/mcp/connect/github', { params: { redirect_uri: CONNECTOR_REDIRECT_URI } });
    expect(WebBrowser.openAuthSessionAsync).toHaveBeenCalledWith(AUTHORIZE, CONNECTOR_RETURN_URL);
    expect(api.post).toHaveBeenCalledWith('/mcp/callback/github', {
      code: 'c0de',
      state: 'github::xyz',
      redirect_uri: CONNECTOR_REDIRECT_URI,
    });
    expect(result).toEqual({ ok: true, error: null });
  });

  it('accepts the payload in the URL fragment (seen on iOS)', async () => {
    WebBrowser.openAuthSessionAsync.mockResolvedValue({
      type: 'success',
      url: 'iemaai://connectors/oauth-callback#code=c0de&state=github%3A%3Axyz',
    });

    expect(await connectWithOAuth('github')).toEqual({ ok: true, error: null });
    expect(api.post).toHaveBeenCalledWith('/mcp/callback/github', expect.objectContaining({ code: 'c0de' }));
  });

  it('passes a tenant domain through when given', async () => {
    WebBrowser.openAuthSessionAsync.mockResolvedValue({ type: 'cancel' });

    await connectWithOAuth('zendesk', { domain: 'acme' });

    expect(api.get).toHaveBeenCalledWith('/mcp/connect/zendesk', {
      params: { redirect_uri: CONNECTOR_REDIRECT_URI, domain: 'acme' },
    });
  });

  it('reports cancelled, without calling the backend, when the browser is closed', async () => {
    WebBrowser.openAuthSessionAsync.mockResolvedValue({ type: 'cancel' });

    const result = await connectWithOAuth('github');

    expect(result).toEqual({ ok: false, error: 'Connection was cancelled.', cancelled: true });
    expect(api.post).not.toHaveBeenCalled();
  });

  it('surfaces a provider error (access denied)', async () => {
    WebBrowser.openAuthSessionAsync.mockResolvedValue({
      type: 'success',
      url: 'iemaai://connectors/oauth-callback?error=access_denied&error_description=The+user+denied+access',
    });

    const result = await connectWithOAuth('github');

    expect(result).toEqual({ ok: false, error: 'The user denied access' });
    expect(api.post).not.toHaveBeenCalled();
  });

  it('refuses a code whose state belongs to another connector', async () => {
    WebBrowser.openAuthSessionAsync.mockResolvedValue({
      type: 'success',
      url: 'iemaai://connectors/oauth-callback?code=c0de&state=slack%3A%3Axyz',
    });

    const result = await connectWithOAuth('github');

    expect(result.ok).toBe(false);
    expect(api.post).not.toHaveBeenCalled();
  });

  it('stores a Trello-style fragment token without a code exchange', async () => {
    WebBrowser.openAuthSessionAsync.mockResolvedValue({
      type: 'success',
      url: 'iemaai://connectors/oauth-callback?connector=trello#token=tok123',
    });

    const result = await connectWithOAuth('trello');

    expect(api.post).toHaveBeenCalledWith('/mcp/connections/trello/redirect-token', { token: 'tok123' });
    expect(result).toEqual({ ok: true, error: null });
  });

  it('never rejects: backend failures come back as { ok: false, error }', async () => {
    api.get.mockRejectedValueOnce({ response: { status: 400, data: { detail: 'GitHub is not configured on this server' } } });
    expect(await connectWithOAuth('github')).toEqual({ ok: false, error: 'GitHub is not configured on this server' });
    expect(WebBrowser.openAuthSessionAsync).not.toHaveBeenCalled();

    api.get.mockResolvedValueOnce({ data: { authorize_url: 'javascript:alert(1)' } });
    expect((await connectWithOAuth('github')).ok).toBe(false);

    WebBrowser.openAuthSessionAsync.mockResolvedValue({
      type: 'success',
      url: 'iemaai://connectors/oauth-callback?code=c0de&state=github%3A%3Axyz',
    });
    api.post.mockRejectedValueOnce({ response: { status: 400, data: { detail: 'Invalid or expired OAuth state' } } });
    expect(await connectWithOAuth('github')).toEqual({ ok: false, error: 'Invalid or expired OAuth state' });

    expect(await connectWithOAuth('')).toEqual({ ok: false, error: 'Unknown connector' });
  });

  it('parseOAuthReturn tolerates junk', () => {
    expect(parseOAuthReturn(undefined)).toEqual({ code: null, state: null, token: null, connector: null, error: null });
    expect(parseOAuthReturn('iemaai://connectors/oauth-callback')).toEqual({ code: null, state: null, token: null, connector: null, error: null });
  });
});
