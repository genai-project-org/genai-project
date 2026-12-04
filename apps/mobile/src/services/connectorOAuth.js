// Connector OAuth from the mobile app, with no backend change.
//
// Constraints: every provider has exactly one redirect URI registered, the web page
// `https://iema.ai/connectors/oauth-callback`, and the backend generates `state` itself, so the
// app cannot tag the round trip (the social-login trick of a `mobile:` state prefix is not
// available) and cannot use a custom-scheme redirect URI.
//
// Flow (same bridge idea as /mobile-oauth for social login, see SocialAuthButtons.js):
//   1. GET /mcp/connect/{id}?redirect_uri=<web callback> returns the provider authorize URL.
//   2. The app opens the WEB CALLBACK PAGE ITSELF in an auth session, as a "start leg":
//        <web callback>?mobile_start=1#to=<authorize url>
//      That page marks the browser session as "opened by the app" and forwards to the provider.
//   3. The provider redirects to the web callback with ?code=&state= (or #token= for
//      Trello-style connectors). The page sees its marker and no window.opener, and bounces
//      the result to `iemaai://connectors-oauth?...`, which closes the auth session and is
//      returned to us by openAuthSessionAsync.
//   4. The app finishes with its own session: POST /mcp/callback/{id} (or /redirect-token).
//
// The auth browser is never logged in to IEMA.ai and never sees the user's tokens. The web
// popup flow is untouched: it never runs a start leg, so the marker is never set.
// If the browser is closed without a result we simply report "cancelled"; the caller reloads
// GET /mcp/connectors so the list always reflects the server's truth.
import * as WebBrowser from 'expo-web-browser';
import Constants from 'expo-constants';
import api from '../api';

export const APP_RETURN_URL = 'iemaai://connectors-oauth';

/** The only redirect URI registered at the providers. Overridable for staging builds. */
export const CONNECTOR_REDIRECT_URI =
  Constants.expoConfig?.extra?.connectorRedirectUri || 'https://iema.ai/connectors/oauth-callback';

/** Query and fragment params of a URL, merged (iOS has been seen moving the payload after `#`). */
export function parseUrlParams(url) {
  const [, queryPart = '', fragPart = ''] = String(url || '').match(/^[^?#]*(?:\?([^#]*))?(?:#(.*))?$/) || [];
  return Object.fromEntries([...new URLSearchParams(queryPart), ...new URLSearchParams(fragPart)]);
}

/**
 * The redirect URI the backend actually put in the authorize URL (it may pin its own via
 * CONNECTOR_REDIRECT_URI), without any query. The start leg must run on that same origin.
 */
export function callbackPageOf(authorizeUrl, fallback = CONNECTOR_REDIRECT_URI) {
  const p = parseUrlParams(authorizeUrl);
  const back = String(p.redirect_uri || p.return_url || '').split(/[?#]/)[0];
  return /^https:\/\//.test(back) ? back : fallback.split(/[?#]/)[0];
}

export function buildStartUrl(authorizeUrl) {
  return `${callbackPageOf(authorizeUrl)}?mobile_start=1#to=${encodeURIComponent(authorizeUrl)}`;
}

/**
 * What came back through the deep link:
 *   { kind: 'code', connectorId, code, state } | { kind: 'token', connectorId, token }
 *   | { kind: 'error', message }
 */
export function parseReturnUrl(url, expectedConnectorId) {
  const p = parseUrlParams(url);
  if (p.token) return { kind: 'token', connectorId: p.connector || expectedConnectorId, token: p.token };
  if (p.error) return { kind: 'error', message: String(p.error).replace(/[_+]/g, ' ') };
  if (!p.code || !p.state) return { kind: 'error', message: 'The provider did not return an authorization code.' };
  const connectorId = String(p.state).split('::')[0];
  if (expectedConnectorId && connectorId !== expectedConnectorId) {
    return { kind: 'error', message: 'That response belongs to a different connect request. Please try again.' };
  }
  return { kind: 'code', connectorId, code: p.code, state: p.state };
}

/**
 * Run the whole connect flow for an OAuth (or redirect_token) connector.
 * Resolves to { status: 'connected' } or { status: 'cancelled' }; throws with a readable
 * `message` (and the axios `response` when the API rejected it) on failure.
 */
export async function connectWithOAuth(connector, domain) {
  const base = CONNECTOR_REDIRECT_URI;
  // Trello-style connectors have no exact-match registration, so they get a ?connector= tag.
  const redirect_uri = connector.auth_type === 'redirect_token' ? `${base}?connector=${connector.id}` : base;
  const { data } = await api.get(`/mcp/connect/${connector.id}`, { params: { redirect_uri, domain } });
  const authorizeUrl = data?.authorize_url;
  if (typeof authorizeUrl !== 'string' || !/^https:\/\//.test(authorizeUrl)) {
    throw new Error('Could not start the connection. Please try again.');
  }

  // Ephemeral (iOS): a private session, so nothing from an earlier attempt leaks into this one.
  const res = await WebBrowser.openAuthSessionAsync(buildStartUrl(authorizeUrl), APP_RETURN_URL, {
    preferEphemeralSession: true,
  });
  if (res?.type !== 'success' || !res.url) return { status: 'cancelled' };

  const out = parseReturnUrl(res.url, connector.id);
  if (out.kind === 'error') throw new Error(out.message);
  if (out.kind === 'token') {
    await api.post(`/mcp/connections/${connector.id}/redirect-token`, { token: out.token });
  } else {
    await api.post(`/mcp/callback/${connector.id}`, { code: out.code, state: out.state, redirect_uri: base });
  }
  return { status: 'connected' };
}
