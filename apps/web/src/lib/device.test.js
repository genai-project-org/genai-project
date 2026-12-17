import { describe, expect, test } from 'vitest';
import { detectDevice, isExemptPath } from './device';

// Builds the two things detectDevice reads: a navigator-like object and a
// matchMedia stub that answers only the two queries it asks.
function env({ ua, platform = '', maxTouchPoints = 0, uaMobile, coarse = false, noHover = false } = {}) {
  const nav = { userAgent: ua, platform, maxTouchPoints, userAgentData: uaMobile === undefined ? undefined : { mobile: uaMobile } };
  const matchMedia = (q) => ({
    matches: (q.includes('pointer: coarse') && coarse) || (q.includes('hover: none') && noHover),
  });
  return [nav, matchMedia];
}

const UA = {
  androidChrome: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/126.0 Mobile Safari/537.36',
  // "Desktop site" on Android Chrome: no Android, no Mobile in the UA.
  androidDesktopMode: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/126.0 Safari/537.36',
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Version/17.5 Mobile/15E148 Safari/604.1',
  // iPadOS Safari defaults to a Mac UA, so it looks like a desktop.
  ipadDesktop: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.5 Safari/605.1.15',
  windows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0 Safari/537.36',
  mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.5 Safari/605.1.15',
};

describe('detectDevice', () => {
  test('Android phone is blocked and routed to the Play Store', () => {
    expect(detectDevice(...env({ ua: UA.androidChrome, maxTouchPoints: 5, coarse: true, noHover: true })))
      .toEqual({ blocked: true, os: 'android' });
  });

  test('Android in "desktop site" mode is still blocked, and still Android', () => {
    expect(detectDevice(...env({ ua: UA.androidDesktopMode, platform: 'Linux armv81', maxTouchPoints: 5, coarse: true, noHover: true })))
      .toEqual({ blocked: true, os: 'android' });
  });

  test('iPhone is blocked and routed to the App Store', () => {
    expect(detectDevice(...env({ ua: UA.iphone, platform: 'iPhone', maxTouchPoints: 5, coarse: true, noHover: true })))
      .toEqual({ blocked: true, os: 'ios' });
  });

  test('iPad in desktop mode (Mac UA + touch points) is blocked as iOS', () => {
    expect(detectDevice(...env({ ua: UA.ipadDesktop, platform: 'MacIntel', maxTouchPoints: 5, coarse: true, noHover: true })))
      .toEqual({ blocked: true, os: 'ios' });
  });

  test('a real Mac (no touch points) is allowed', () => {
    expect(detectDevice(...env({ ua: UA.mac, platform: 'MacIntel', maxTouchPoints: 0 })).blocked).toBe(false);
  });

  test('a Windows desktop is allowed', () => {
    expect(detectDevice(...env({ ua: UA.windows, platform: 'Win32' })).blocked).toBe(false);
  });

  test('a touch-screen laptop whose main pointer is a mouse is allowed', () => {
    expect(detectDevice(...env({ ua: UA.windows, platform: 'Win32', maxTouchPoints: 10, coarse: false, noHover: false })).blocked).toBe(false);
  });

  test('a touch-first device that is neither Android nor Apple is blocked and gets both links', () => {
    expect(detectDevice(...env({ ua: UA.windows, platform: 'Win32', maxTouchPoints: 10, coarse: true, noHover: true })))
      .toEqual({ blocked: true, os: 'other' });
  });

  test('userAgentData.mobile alone is enough to block', () => {
    expect(detectDevice(...env({ ua: UA.windows, uaMobile: true })).blocked).toBe(true);
  });

  test('missing navigator or matchMedia does not throw and does not block', () => {
    expect(detectDevice(undefined, undefined)).toEqual({ blocked: false, os: 'other' });
  });
});

describe('isExemptPath', () => {
  test.each([
    '/auth/callback',
    '/mobile-oauth',
    '/connectors/oauth-callback',
    '/payment-success',
    '/privacy',
    '/reset-password',
  ])('%s stays reachable on a phone', (p) => {
    expect(isExemptPath(p)).toBe(true);
  });

  test.each(['/', '/login', '/register', '/forgot-password', '/chat', '/connectors', '/privacy-policy-x', '/payment-success-evil'])(
    '%s is not exempt',
    (p) => {
      expect(isExemptPath(p)).toBe(false);
    },
  );

  test('a trailing slash or sub-path of an exempt route is exempt', () => {
    expect(isExemptPath('/privacy/')).toBe(true);
    expect(isExemptPath('/auth/callback/google')).toBe(true);
  });
});

describe('shared chat links on phones', () => {
  test('/s/<token> is reachable from a phone, so shared chats open there', () => {
    expect(isExemptPath('/s/abcdefghijklmnop')).toBe(true);
    expect(isExemptPath('/s/abcdefghijklmnop/')).toBe(true);
    expect(isExemptPath('/s')).toBe(true);
    expect(isExemptPath('/chat')).toBe(false);
    expect(isExemptPath('/settings')).toBe(false);
  });
});
