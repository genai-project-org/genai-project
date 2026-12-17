// Phone/tablet detection for the "use the mobile app" gate.
//
// "Request desktop site" in a mobile browser only rewrites the user agent and the
// page width; the hardware is unchanged. So the user agent alone is not enough:
//   - Android desktop mode reports "X11; Linux x86_64" with no "Android"/"Mobile".
//   - iPadOS Safari reports a Macintosh user agent by default.
// What survives both is that the main input is a finger: `pointer: coarse` with
// no hover, backed by touch points. A touch-screen laptop still has a mouse or
// trackpad as its main pointer (`pointer: fine`), so it is not caught.
//
// This is a product rule, not a security control: anyone can spoof it.

export function detectDevice(nav = globalThis.navigator, matchMedia = globalThis.matchMedia?.bind(globalThis)) {
  if (!nav) return { blocked: false, os: 'other' };

  const ua = nav.userAgent || '';
  const touchPoints = nav.maxTouchPoints || 0;
  const query = (q) => {
    try { return Boolean(matchMedia?.(q)?.matches); } catch { return false; }
  };

  const android = /Android/i.test(ua);
  const iosUa = /iPhone|iPad|iPod/i.test(ua);
  const ipadDesktopMode = (/Macintosh/i.test(ua) || nav.platform === 'MacIntel') && touchPoints > 1;
  const uaSaysMobile = nav.userAgentData?.mobile === true;
  const touchFirst = touchPoints > 0 && query('(pointer: coarse)') && query('(hover: none)');

  const blocked = android || iosUa || ipadDesktopMode || uaSaysMobile || touchFirst;
  if (!blocked) return { blocked: false, os: 'other' };

  if (iosUa || ipadDesktopMode) return { blocked, os: 'ios' };
  if (android) return { blocked, os: 'android' };
  // Android in desktop mode shows up as Linux with a touch screen as the main input.
  if (touchFirst && /Linux|X11/i.test(ua) && !/Windows|Macintosh/i.test(ua)) return { blocked, os: 'android' };
  return { blocked, os: 'other' };
}

// Pages the mobile app itself opens in the phone's browser, or that people reach
// from an email or a store listing. They must keep working on a phone.
const EXEMPT_PATHS = [
  '/auth/callback',            // social login returns here, then hands back to the app
  '/mobile-oauth',             // bridge back into the app after OAuth
  '/connectors/oauth-callback', // connecting GitHub, Slack, ... from the app
  '/payment-success',          // Razorpay checkout opened from the app
  '/privacy',                  // linked from the store listings
  '/reset-password',           // opened from a reset email
  '/s',                       // a shared chat link someone sent you
];

export function isExemptPath(pathname = '') {
  const path = pathname.replace(/\/+$/, '') || '/';
  return EXEMPT_PATHS.some((p) => path === p || path.startsWith(`${p}/`));
}
