import { beforeEach, describe, expect, it } from 'vitest';
import {
  buildAppReturnUrl, consumeMobileMarker, isTrustedAuthorizeHost, markMobileSession, parseStartTarget,
} from './connectorOAuthMobile';

const CALLBACK = 'https://iema.ai/connectors/oauth-callback';
const hashFor = (to) => `#to=${encodeURIComponent(to)}`;

describe('connectorOAuthMobile', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    window.localStorage.clear();
  });

  it('consumes the mobile marker exactly once', () => {
    expect(consumeMobileMarker()).toBe(false);
    markMobileSession();
    expect(consumeMobileMarker()).toBe(true);
    expect(consumeMobileMarker()).toBe(false);
  });

  it('ignores a stale marker', () => {
    markMobileSession(Date.now() - 60 * 60 * 1000);
    expect(consumeMobileMarker()).toBe(false);
  });

  it('trusts known provider hosts and per-account subdomains only', () => {
    expect(isTrustedAuthorizeHost('github.com')).toBe(true);
    expect(isTrustedAuthorizeHost('acme.zendesk.com')).toBe(true);
    expect(isTrustedAuthorizeHost('.zendesk.com')).toBe(false);
    expect(isTrustedAuthorizeHost('github.com.evil.example')).toBe(false);
    expect(isTrustedAuthorizeHost('evilzendesk.com')).toBe(false);
  });

  it('accepts an authorize URL that redirects back to this page', () => {
    const to = `https://github.com/login/oauth/authorize?client_id=x&redirect_uri=${encodeURIComponent(CALLBACK)}&state=github%3A%3Aabc`;
    expect(parseStartTarget(hashFor(to), CALLBACK)).toEqual({ url: to, host: 'github.com', trusted: true });
  });

  it('accepts a Trello-style return_url carrying the connector tag', () => {
    const to = `https://trello.com/1/authorize?key=k&return_url=${encodeURIComponent(`${CALLBACK}?connector=trello`)}`;
    expect(parseStartTarget(hashFor(to), CALLBACK)?.trusted).toBe(true);
  });

  it('flags unknown hosts as untrusted so the page asks before leaving', () => {
    const to = `https://support.acme.example/oauth?redirect_uri=${encodeURIComponent(CALLBACK)}`;
    expect(parseStartTarget(hashFor(to), CALLBACK)).toMatchObject({ host: 'support.acme.example', trusted: false });
  });

  it('rejects targets that are not https or do not come back here', () => {
    expect(parseStartTarget('', CALLBACK)).toBeNull();
    expect(parseStartTarget(hashFor('not a url'), CALLBACK)).toBeNull();
    expect(parseStartTarget(hashFor('https://github.com/login/oauth/authorize?client_id=x'), CALLBACK)).toBeNull();
    expect(parseStartTarget(hashFor(`http://github.com/a?redirect_uri=${encodeURIComponent(CALLBACK)}`), CALLBACK)).toBeNull();
    expect(parseStartTarget(hashFor(`javascript:alert(1)//?redirect_uri=${encodeURIComponent(CALLBACK)}`), CALLBACK)).toBeNull();
    expect(parseStartTarget(hashFor('https://github.com/a?redirect_uri=https%3A%2F%2Fevil.example%2Fcb'), CALLBACK)).toBeNull();
  });

  it('builds the deep link for a code, an error and a fragment token', () => {
    expect(buildAppReturnUrl({ code: 'c 1', state: 'github::n' })).toBe('iemaai://connectors-oauth?code=c+1&state=github%3A%3An');
    expect(buildAppReturnUrl({ error: 'access_denied', state: 'github::n' })).toBe('iemaai://connectors-oauth?error=access_denied&state=github%3A%3An');
    expect(buildAppReturnUrl({ connector: 'trello', token: 't0k' })).toBe('iemaai://connectors-oauth?token=t0k&connector=trello');
    expect(buildAppReturnUrl({})).toContain('error=');
  });
});
