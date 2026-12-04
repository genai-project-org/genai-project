// Mobile-app leg of the connector OAuth flow (see pages/ConnectorOAuthCallback.jsx).
//
// Providers only have `<web origin>/connectors/oauth-callback` registered as a redirect URI and
// the backend generates `state`, so the mobile app cannot tag the round trip itself. Instead it
// opens this same page first, in its in-app auth browser, as a "start leg":
//
//   /connectors/oauth-callback?mobile_start=1#to=<authorize url>
//
// The start leg leaves a marker in this tab's storage and forwards to the provider. When the
// provider redirects back here, the marker (plus the absence of `window.opener`) tells the page
// it is inside the app's auth browser, so it hands `code`/`state` to the app through the
// `iemaai://` deep link instead of postMessage-ing a web opener. The app then finishes the
// exchange with its own session. The web popup flow never sets the marker and is unchanged.

export const APP_SCHEME = 'iemaai';
export const APP_RETURN_URL = `${APP_SCHEME}://connectors-oauth`;

const MARKER_KEY = 'mcp_oauth_mobile';
const MARKER_TTL_MS = 15 * 60 * 1000;

function stores() {
  const out = [];
  try { out.push(window.sessionStorage); } catch { /* storage blocked */ }
  try { out.push(window.localStorage); } catch { /* storage blocked */ }
  return out;
}

/** Remember that this browser session belongs to the mobile app's connect flow. */
export function markMobileSession(now = Date.now()) {
  for (const s of stores()) {
    try { s.setItem(MARKER_KEY, String(now)); } catch { /* quota / private mode */ }
  }
}

/** True once (the marker is cleared) if a start leg ran here recently. */
export function consumeMobileMarker(now = Date.now()) {
  let fresh = false;
  for (const s of stores()) {
    try {
      const at = Number(s.getItem(MARKER_KEY));
      if (at && now - at >= 0 && now - at < MARKER_TTL_MS) fresh = true;
      s.removeItem(MARKER_KEY);
    } catch { /* ignore */ }
  }
  return fresh;
}

// Authorize hosts of the connectors in apps/api/services/mcp/registry.py. The start leg
// forwards to these straight away; any other https host needs the user to tap Continue, so
// this page can never be used as a silent open redirect.
const TRUSTED_HOSTS = new Set([
  'accounts.google.com', 'github.com', 'slack.com', 'api.notion.com', 'login.microsoftonline.com',
  'discord.com', 'zoom.us', 'auth.atlassian.com', 'www.dropbox.com', 'account.box.com',
  'app.asana.com', 'linear.app', 'trello.com', 'app.clickup.com', 'auth.monday.com',
  'launchpad.37signals.com', 'airtable.com', 'gitlab.com', 'bitbucket.org', 'sentry.io',
  'app.hubspot.com', 'login.salesforce.com', 'app.intercom.com', 'app.eu.intercom.com',
  'app.au.intercom.com', 'login.mailchimp.com', 'account-d.docusign.com', 'account.docusign.com',
  'connect.stripe.com', 'appcenter.intuit.com', 'x.com', 'twitter.com', 'www.linkedin.com',
  'www.reddit.com',
]);
const TRUSTED_SUFFIXES = ['.zendesk.com', '.myshopify.com'];

export function isTrustedAuthorizeHost(host) {
  const h = String(host || '').toLowerCase();
  return TRUSTED_HOSTS.has(h) || TRUSTED_SUFFIXES.some((s) => h.endsWith(s) && h.length > s.length);
}

/**
 * Validate the start leg's `#to=<authorize url>`. Returns `{ url, host, trusted }`, or null when
 * the target is not an https authorize URL that redirects back to `callbackUrl` (this page).
 */
export function parseStartTarget(hash, callbackUrl) {
  const raw = new URLSearchParams(String(hash || '').replace(/^#/, '')).get('to');
  if (!raw) return null;
  let url;
  try { url = new URL(raw); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password) return null;
  const back = url.searchParams.get('redirect_uri') || url.searchParams.get('return_url') || '';
  if (back.split(/[?#]/)[0] !== callbackUrl) return null;
  return { url: url.toString(), host: url.hostname, trusted: isTrustedAuthorizeHost(url.hostname) };
}

/** The deep link that hands the provider's answer back to the app. */
export function buildAppReturnUrl({ code, state, error, connector, token }) {
  const q = new URLSearchParams();
  if (token) {
    q.set('token', token);
    if (connector) q.set('connector', connector);
  } else if (error) {
    q.set('error', error);
    if (state) q.set('state', state);
  } else {
    if (code) q.set('code', code);
    if (state) q.set('state', state);
    if (!code) q.set('error', 'No authorization code was returned');
  }
  return `${APP_RETURN_URL}?${q.toString()}`;
}
