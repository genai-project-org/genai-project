/**
 * OAuth for third-party connectors (GitHub, Slack, ...) from the mobile app.
 * Same connection the web Connectors page and the Builder's GitHub push use:
 * GET /api/mcp/connect/{id} then POST /api/mcp/callback/{id}. No backend change.
 *
 *   import { connectWithOAuth } from '../services/connectorOAuth';
 *   const { ok, error, cancelled } = await connectWithOAuth('github');
 *
 * HOW THE RETURN INTO THE APP WORKS
 * Providers only have ONE redirect URI registered:
 *   https://iema.ai/connectors/oauth-callback
 * and they refuse custom schemes, so the app cannot be the redirect target.
 * Same bridge pattern as social login (SocialAuthButtons.js / AuthCallback.jsx):
 *   1. We open the provider's authorize URL in an auth session
 *      (expo-web-browser openAuthSessionAsync) that returns on `iemaai://...`.
 *   2. The provider redirects to the web page above with ?code=&state=.
 *   3. That page (apps/web/src/pages/ConnectorOAuthCallback.jsx), when it was
 *      not opened as a popup by the web app, forwards the same query string /
 *      fragment to `iemaai://connectors/oauth-callback`, which closes the
 *      auth session and hands the URL to us.
 *   4. We POST the code to the backend, which stores the connection.
 * Step 3 needs the web page change that ships with this file to be deployed.
 * Until it is, the user lands on "You can close this window" and closing it
 * reports `cancelled`.
 */
import Constants from 'expo-constants';
import * as WebBrowser from 'expo-web-browser';
import api from '../api';

/** The only redirect URI the OAuth providers have registered. */
export const CONNECTOR_REDIRECT_URI =
  Constants?.expoConfig?.extra?.connectorRedirectUri || 'https://iema.ai/connectors/oauth-callback';

/** Deep link the web callback page forwards to (scheme from app.config.js). */
export const CONNECTOR_RETURN_URL = 'iemaai://connectors/oauth-callback';

function detailOf(err, fallback) {
  const detail = err?.response?.data?.detail;
  if (typeof detail === 'string' && detail.trim()) return detail;
  if (typeof err?.message === 'string' && err.message && !err.response) return err.message;
  return fallback;
}

/**
 * Reads `?query` and `#fragment` of the returning deep link. Both are merged:
 * Android hands the payload back after `?`, iOS has been seen using `#`, and
 * Trello-style connectors put the token in the fragment by design.
 */
export function parseOAuthReturn(url) {
  const [, queryPart = '', fragPart = ''] = String(url || '').match(/^[^?#]*(?:\?([^#]*))?(?:#(.*))?$/) || [];
  const params = Object.fromEntries([...new URLSearchParams(queryPart), ...new URLSearchParams(fragPart)]);
  return {
    code: params.code || null,
    state: params.state || null,
    token: params.token || null,
    connector: params.connector || null,
    error: params.error_description || params.error || null,
  };
}

/**
 * Connects `connectorId` for the signed-in user.
 *
 * @param {string} connectorId e.g. 'github'
 * @param {{ domain?: string }} [options] `domain` for connectors that need one (per-tenant OAuth hosts)
 * @returns {Promise<{ ok: boolean, error: string|null, cancelled?: boolean }>}
 * Never rejects. `cancelled` is true when the user closed the browser.
 */
export async function connectWithOAuth(connectorId, { domain } = {}) {
  if (!connectorId) return { ok: false, error: 'Unknown connector' };
  let authorizeUrl;
  try {
    const { data } = await api.get(`/mcp/connect/${encodeURIComponent(connectorId)}`, {
      params: { redirect_uri: CONNECTOR_REDIRECT_URI, ...(domain ? { domain } : {}) },
    });
    authorizeUrl = data?.authorize_url;
  } catch (err) {
    return { ok: false, error: detailOf(err, 'This connection is not available right now.') };
  }
  if (typeof authorizeUrl !== 'string' || !/^https:\/\//i.test(authorizeUrl)) {
    return { ok: false, error: 'This connection is not available right now.' };
  }

  let result;
  try {
    result = await WebBrowser.openAuthSessionAsync(authorizeUrl, CONNECTOR_RETURN_URL);
  } catch (err) {
    return { ok: false, error: detailOf(err, 'Could not open the sign-in page.') };
  }
  if (result?.type !== 'success' || !result.url) {
    return { ok: false, error: 'Connection was cancelled.', cancelled: true };
  }

  const { code, state, token, error } = parseOAuthReturn(result.url);
  if (error) return { ok: false, error: String(error) };

  try {
    if (token) {
      // Trello-style connectors: the final token comes back directly, no code exchange.
      await api.post(`/mcp/connections/${encodeURIComponent(connectorId)}/redirect-token`, { token });
      return { ok: true, error: null };
    }
    if (!code || !state) return { ok: false, error: 'The sign-in page did not return an authorization code.' };
    // The backend prefixes state with the connector id; refuse a code meant for another one.
    if (!state.startsWith(`${connectorId}::`)) {
      return { ok: false, error: 'The sign-in response did not match this connection. Please try again.' };
    }
    await api.post(`/mcp/callback/${encodeURIComponent(connectorId)}`, {
      code,
      state,
      redirect_uri: CONNECTOR_REDIRECT_URI,
    });
    return { ok: true, error: null };
  } catch (err) {
    return { ok: false, error: detailOf(err, 'The connection could not be completed. Please try again.') };
  }
}
