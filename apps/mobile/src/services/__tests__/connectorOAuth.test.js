import * as WebBrowser from 'expo-web-browser';
import api from '../../api';
import {
  APP_RETURN_URL, buildStartUrl, callbackPageOf, connectWithOAuth, parseReturnUrl, parseUrlParams,
} from '../connectorOAuth';

jest.mock('../../api', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn() },
}));

jest.mock('expo-web-browser', () => ({ openAuthSessionAsync: jest.fn() }));

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { extra: {} } } }));

const CALLBACK = 'https://iema.ai/connectors/oauth-callback';
const AUTHORIZE = `https://github.com/login/oauth/authorize?client_id=x&redirect_uri=${encodeURIComponent(CALLBACK)}&state=github%3A%3Anonce`;

describe('url helpers', () => {
  it('merges query and fragment params', () => {
    expect(parseUrlParams('iemaai://connectors-oauth?code=a#state=b')).toEqual({ code: 'a', state: 'b' });
    expect(parseUrlParams(undefined)).toEqual({});
  });

  it('starts on the callback page the backend put in the authorize URL', () => {
    expect(callbackPageOf(AUTHORIZE)).toBe(CALLBACK);
    expect(callbackPageOf('https://trello.com/1/authorize?return_url=https%3A%2F%2Fstaging.iema.ai%2Fconnectors%2Foauth-callback%3Fconnector%3Dtrello'))
      .toBe('https://staging.iema.ai/connectors/oauth-callback');
    expect(callbackPageOf('https://example.com/authorize')).toBe(CALLBACK);
    expect(buildStartUrl(AUTHORIZE)).toBe(`${CALLBACK}?mobile_start=1#to=${encodeURIComponent(AUTHORIZE)}`);
  });

  it('reads a code, a token and an error out of the deep link', () => {
    expect(parseReturnUrl(`${APP_RETURN_URL}?code=c1&state=github%3A%3Anonce`, 'github'))
      .toEqual({ kind: 'code', connectorId: 'github', code: 'c1', state: 'github::nonce' });
    expect(parseReturnUrl(`${APP_RETURN_URL}#code=c1&state=github%3A%3Anonce`, 'github').kind).toBe('code');
    expect(parseReturnUrl(`${APP_RETURN_URL}?token=t0k&connector=trello`, 'trello'))
      .toEqual({ kind: 'token', connectorId: 'trello', token: 't0k' });
    expect(parseReturnUrl(`${APP_RETURN_URL}?error=access_denied`, 'github'))
      .toEqual({ kind: 'error', message: 'access denied' });
    expect(parseReturnUrl(`${APP_RETURN_URL}`, 'github').kind).toBe('error');
    expect(parseReturnUrl(`${APP_RETURN_URL}?code=c1&state=slack%3A%3An`, 'github').kind).toBe('error');
  });
});

describe('connectWithOAuth', () => {
  beforeEach(() => {
    api.get.mockReset();
    api.post.mockReset();
    WebBrowser.openAuthSessionAsync.mockReset();
  });

  it('opens the start leg and finishes the code exchange with the app session', async () => {
    api.get.mockResolvedValue({ data: { authorize_url: AUTHORIZE } });
    api.post.mockResolvedValue({ data: { connected: true } });
    WebBrowser.openAuthSessionAsync.mockResolvedValue({ type: 'success', url: `${APP_RETURN_URL}?code=c1&state=github%3A%3Anonce` });

    await expect(connectWithOAuth({ id: 'github', auth_type: 'oauth2' })).resolves.toEqual({ status: 'connected' });

    expect(api.get).toHaveBeenCalledWith('/mcp/connect/github', { params: { redirect_uri: CALLBACK, domain: undefined } });
    expect(WebBrowser.openAuthSessionAsync).toHaveBeenCalledWith(buildStartUrl(AUTHORIZE), APP_RETURN_URL, { preferEphemeralSession: true });
    expect(api.post).toHaveBeenCalledWith('/mcp/callback/github', { code: 'c1', state: 'github::nonce', redirect_uri: CALLBACK });
  });

  it('passes the account domain for Zendesk-style connectors', async () => {
    api.get.mockResolvedValue({ data: { authorize_url: AUTHORIZE } });
    WebBrowser.openAuthSessionAsync.mockResolvedValue({ type: 'cancel' });
    await connectWithOAuth({ id: 'zendesk', auth_type: 'oauth2', requires_domain: true }, 'acme');
    expect(api.get).toHaveBeenCalledWith('/mcp/connect/zendesk', { params: { redirect_uri: CALLBACK, domain: 'acme' } });
  });

  it('stores a Trello-style fragment token', async () => {
    api.get.mockResolvedValue({ data: { authorize_url: `https://trello.com/1/authorize?return_url=${encodeURIComponent(`${CALLBACK}?connector=trello`)}` } });
    api.post.mockResolvedValue({ data: { connected: true } });
    WebBrowser.openAuthSessionAsync.mockResolvedValue({ type: 'success', url: `${APP_RETURN_URL}?token=t0k&connector=trello` });

    await connectWithOAuth({ id: 'trello', auth_type: 'redirect_token' });

    expect(api.get).toHaveBeenCalledWith('/mcp/connect/trello', { params: { redirect_uri: `${CALLBACK}?connector=trello`, domain: undefined } });
    expect(api.post).toHaveBeenCalledWith('/mcp/connections/trello/redirect-token', { token: 't0k' });
  });

  it('reports a cancelled browser without calling the API again', async () => {
    api.get.mockResolvedValue({ data: { authorize_url: AUTHORIZE } });
    WebBrowser.openAuthSessionAsync.mockResolvedValue({ type: 'dismiss' });
    await expect(connectWithOAuth({ id: 'github' })).resolves.toEqual({ status: 'cancelled' });
    expect(api.post).not.toHaveBeenCalled();
  });

  it('throws a readable error when the provider refuses or the API answers oddly', async () => {
    api.get.mockResolvedValue({ data: { authorize_url: AUTHORIZE } });
    WebBrowser.openAuthSessionAsync.mockResolvedValue({ type: 'success', url: `${APP_RETURN_URL}?error=access_denied` });
    await expect(connectWithOAuth({ id: 'github' })).rejects.toThrow('access denied');

    api.get.mockResolvedValue({ data: {} });
    await expect(connectWithOAuth({ id: 'github' })).rejects.toThrow(/Could not start/);
  });
});
