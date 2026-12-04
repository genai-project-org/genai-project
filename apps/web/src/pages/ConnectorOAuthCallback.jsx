import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Loader2, Plug } from 'lucide-react';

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
 * Mobile app: providers only have this one URL registered and refuse custom
 * schemes, so the app (apps/mobile/src/services/connectorOAuth.js) opens the
 * provider in an auth session and lands here WITHOUT an opener. In that case
 * the same query string / fragment is forwarded to the app's deep link
 * (`iemaai://connectors/oauth-callback`), which closes the auth session and
 * lets the app finish the exchange. The popup flow above is unchanged.
 */
const MOBILE_RETURN_URL = 'iemaai://connectors/oauth-callback';

export default function ConnectorOAuthCallback() {
  const [params] = useSearchParams();
  const sentRef = useRef(false);
  const [closed, setClosed] = useState(false);
  const [appLink, setAppLink] = useState(null);

  useEffect(() => {
    if (sentRef.current) return;
    sentRef.current = true;

    const ua = navigator.userAgent || '';
    // iPadOS reports a desktop Safari UA, hence the touch-point check.
    const onPhoneOrTablet = /Android|iPhone|iPad|iPod/i.test(ua)
      || (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1);
    if (!window.opener && onPhoneOrTablet) {
      // Not a popup of the web app: hand the result back to the mobile app.
      const link = `${MOBILE_RETURN_URL}${window.location.search}${window.location.hash}`;
      // A real link is rendered too: some in-app browsers block a scripted
      // jump to a custom scheme, but a tap always works.
      setAppLink(link);
      window.location.replace(link);
      return undefined;
    }

    const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const fragmentToken = hashParams.get('token');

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

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-background">
      <div className="h-14 w-14 rounded-2xl bg-primary/10 border border-primary/30 flex items-center justify-center mb-6">
        <Plug className="h-6 w-6 text-primary" />
      </div>
      {appLink ? (
        <>
          <p className="text-muted-foreground text-sm mb-4">Returning to the IEMA.ai app…</p>
          <a href={appLink} className="text-primary text-sm underline" data-testid="connector-oauth-return-to-app">
            Tap here if the app does not open
          </a>
        </>
      ) : !closed ? (
        <>
          <Loader2 className="h-6 w-6 animate-spin text-primary mb-2" />
          <p className="text-muted-foreground text-sm">Connecting…</p>
        </>
      ) : (
        <p className="text-muted-foreground text-sm">You can close this window.</p>
      )}
    </div>
  );
}
