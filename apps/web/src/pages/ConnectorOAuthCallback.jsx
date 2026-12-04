import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Loader2, Plug } from 'lucide-react';
import { buildAppReturnUrl, consumeMobileMarker, markMobileSession, parseStartTarget } from '@/lib/connectorOAuthMobile';

/**
 * Popup-window OAuth callback for connecting a third-party service
 * (apps/web/src/pages/Connectors.jsx) — modeled on AuthCallback.jsx's shape,
 * but this one never navigates the main app: it just hands the result back
 * to the window that opened it via postMessage, then closes itself.
 *
 * Two shapes land here:
 * - Standard OAuth2 (`?code=&state=`): `state` is prefixed `${connectorId}::...`
 *   (see services/mcp/oauth_service.py's build_authorize_url), so the opener
 *   can tell which connector this belongs to without a second round trip.
 * - Trello-style redirect_token (`?connector=trello#token=...`): no code/state
 *   round trip at all — the per-user token is already final, just sitting in
 *   the URL fragment (see oauth_service.py's build_redirect_token_url).
 *
 * The mobile app reuses this page (it is the only redirect URI the providers
 * know): it opens `?mobile_start=1#to=<authorize url>` in its auth browser, and
 * the result comes back here with no opener, so it is forwarded to the app via
 * the `iemaai://` deep link instead. See lib/connectorOAuthMobile.js.
 */
export default function ConnectorOAuthCallback() {
  const [params] = useSearchParams();
  const sentRef = useRef(false);
  const [closed, setClosed] = useState(false);
  const [mobile, setMobile] = useState(null); // { phase: 'confirm' | 'return' | 'invalid', url?, host? }

  useEffect(() => {
    if (sentRef.current) return;
    sentRef.current = true;

    const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const fragmentToken = hashParams.get('token');

    // Mobile start leg: mark this browser session, then go on to the provider.
    if (params.get('mobile_start')) {
      const target = parseStartTarget(window.location.hash, window.location.origin + window.location.pathname);
      if (!target) { setMobile({ phase: 'invalid' }); return; }
      markMobileSession();
      if (target.trusted) window.location.replace(target.url);
      else setMobile({ phase: 'confirm', ...target });
      return;
    }

    // Mobile return leg: no opener to post to, and a start leg ran in this session.
    if (!window.opener && consumeMobileMarker()) {
      const url = buildAppReturnUrl({
        code: params.get('code'),
        state: params.get('state'),
        error: params.get('error_description') || params.get('error'),
        connector: params.get('connector'),
        token: fragmentToken,
      });
      setMobile({ phase: 'return', url });
      window.location.replace(url);
      return;
    }

    if (fragmentToken) {
      const connectorId = params.get('connector');
      window.opener?.postMessage({ source: 'mcp-oauth-token', connectorId, token: fragmentToken }, window.location.origin);
    } else {
      const code = params.get('code');
      const state = params.get('state');
      const error = params.get('error') || params.get('error_description');
      window.opener?.postMessage({ source: 'mcp-oauth', code, state, error }, window.location.origin);
    }

    const t = setTimeout(() => {
      window.close();
      setClosed(true);
    }, 400);
    return () => clearTimeout(t);
  }, []);

  let body;
  if (mobile?.phase === 'confirm') {
    body = (
      <>
        <p className="text-sm text-muted-foreground max-w-xs text-center mb-4">
          You are about to sign in at <span className="font-medium text-foreground break-all">{mobile.host}</span> to connect it.
        </p>
        <a href={mobile.url} rel="noreferrer" className="rounded-md bg-primary px-4 py-2 text-sm text-primary-foreground" data-testid="mobile-oauth-continue">
          Continue
        </a>
      </>
    );
  } else if (mobile?.phase === 'return') {
    body = (
      <>
        <Loader2 className="h-6 w-6 animate-spin text-primary mb-2" />
        <p className="text-muted-foreground text-sm mb-4">Returning to the app…</p>
        <a href={mobile.url} className="text-sm text-primary underline underline-offset-4" data-testid="mobile-oauth-return">
          Tap here if nothing happens
        </a>
      </>
    );
  } else if (mobile?.phase === 'invalid') {
    body = <p className="text-muted-foreground text-sm">This connect link is not valid. Please start again from the app.</p>;
  } else if (!closed) {
    body = (
      <>
        <Loader2 className="h-6 w-6 animate-spin text-primary mb-2" />
        <p className="text-muted-foreground text-sm">Connecting…</p>
      </>
    );
  } else {
    body = <p className="text-muted-foreground text-sm">You can close this window.</p>;
  }

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-background p-6">
      <div className="h-14 w-14 rounded-2xl bg-primary/10 border border-primary/30 flex items-center justify-center mb-6">
        <Plug className="h-6 w-6 text-primary" />
      </div>
      {body}
    </div>
  );
}
