import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import ConnectorOAuthCallback from './ConnectorOAuthCallback';
import { markMobileSession } from '@/lib/connectorOAuthMobile';

const renderAt = (search) => render(
  <MemoryRouter initialEntries={[`/connectors/oauth-callback${search}`]}>
    <ConnectorOAuthCallback />
  </MemoryRouter>,
);

describe('ConnectorOAuthCallback', () => {
  let originalOpener;

  beforeEach(() => {
    originalOpener = window.opener;
    window.sessionStorage.clear();
    window.localStorage.clear();
  });

  afterEach(() => {
    window.opener = originalOpener;
  });

  it('posts the code back to the opener in the web popup flow', () => {
    const postMessage = vi.fn();
    window.opener = { postMessage };
    renderAt('?code=abc&state=github::n1');
    expect(postMessage).toHaveBeenCalledWith(
      { source: 'mcp-oauth', code: 'abc', state: 'github::n1', error: null },
      window.location.origin,
    );
    expect(screen.getByText('Connecting…')).toBeInTheDocument();
  });

  it('keeps using the opener even if a mobile marker is lying around', () => {
    const postMessage = vi.fn();
    window.opener = { postMessage };
    markMobileSession();
    renderAt('?code=abc&state=github::n1');
    expect(postMessage).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('mobile-oauth-return')).toBeNull();
  });

  it('does not treat a plain opener-less visit as the mobile app', () => {
    window.opener = null;
    renderAt('?code=abc&state=github::n1');
    expect(screen.queryByTestId('mobile-oauth-return')).toBeNull();
    expect(screen.getByText('Connecting…')).toBeInTheDocument();
  });

  it('hands the result to the app after a mobile start leg', () => {
    window.opener = null;
    markMobileSession();
    // jsdom cannot navigate to the deep link; it reports that through console.error.
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    renderAt('?code=abc&state=github::n1');
    quiet.mockRestore();
    expect(screen.getByTestId('mobile-oauth-return')).toHaveAttribute(
      'href', 'iemaai://connectors-oauth?code=abc&state=github%3A%3An1',
    );
  });

  it('refuses a start leg without a valid target', () => {
    window.opener = null;
    renderAt('?mobile_start=1');
    expect(screen.getByText(/not valid/i)).toBeInTheDocument();
  });
});
