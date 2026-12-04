/**
 * ConnectorsScreen: loading / error / empty states, search and filters, and every path the
 * row switch can take (OAuth, account domain, API key, pause/resume, disconnect, coming soon).
 * `api` and the OAuth browser flow are mocked: no network, no browser.
 */
import React from 'react';
import { Alert } from 'react-native';
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react-native';
import ConnectorsScreen from '../ConnectorsScreen';
import api from '../../api';
import { connectWithOAuth } from '../../services/connectorOAuth';

jest.mock('../../api', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn(), patch: jest.fn(), delete: jest.fn() },
}));

jest.mock('../../services/connectorOAuth', () => ({ connectWithOAuth: jest.fn() }));

// The real logo downloads an SVG; rows only need a placeholder here.
jest.mock('../../components/ConnectorLogo', () => () => null);

const CONNECTORS = [
  { id: 'github', display_name: 'GitHub', category: 'Developer', auth_type: 'oauth2', configured: true, connected: true, enabled: true, external_label: 'octocat', mcp_status: 'ready' },
  { id: 'slack', display_name: 'Slack', category: 'Communication', auth_type: 'oauth2', configured: true, connected: false, mcp_status: 'ready' },
  { id: 'zendesk', display_name: 'Zendesk', category: 'Support', auth_type: 'oauth2', configured: true, connected: false, requires_domain: true, domain_label: 'Zendesk subdomain', domain_placeholder: 'yourcompany.zendesk.com', mcp_status: 'ready' },
  { id: 'twilio', display_name: 'Twilio', category: 'Communication', auth_type: 'api_key', configured: true, connected: false, credential_fields: ['account_sid', 'api_key_secret'], notes: 'Use a restricted key.', mcp_status: 'ready' },
  { id: 'notion', display_name: 'Notion', category: 'Productivity', auth_type: 'oauth2', configured: true, connected: true, enabled: false, mcp_status: 'ready' },
  { id: 'gitlab', display_name: 'GitLab', category: 'Developer', auth_type: 'oauth2', configured: false, connected: false, mcp_status: 'planned' },
];

function makeNavigation() {
  return { navigate: jest.fn(), toggleDrawer: jest.fn(), setParams: jest.fn(), addListener: jest.fn(() => jest.fn()) };
}

async function renderLoaded(props = {}) {
  const navigation = makeNavigation();
  render(<ConnectorsScreen navigation={navigation} route={{ params: undefined }} {...props} />);
  await waitFor(() => expect(screen.queryByTestId('connectors-loading')).toBeNull());
  return navigation;
}

describe('ConnectorsScreen', () => {
  let alertSpy;

  beforeEach(() => {
    api.get.mockReset().mockResolvedValue({ data: CONNECTORS });
    api.post.mockReset();
    api.patch.mockReset();
    api.delete.mockReset();
    connectWithOAuth.mockReset();
    alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  });

  afterEach(() => alertSpy.mockRestore());

  it('shows a spinner until the list arrives', () => {
    api.get.mockReturnValue(new Promise(() => {}));
    render(<ConnectorsScreen navigation={makeNavigation()} route={{}} />);
    expect(screen.getByTestId('connectors-loading')).toBeTruthy();
  });

  it('shows an error with a retry when loading fails', async () => {
    api.get.mockRejectedValueOnce({ isAxiosError: true, message: 'Network Error' });
    render(<ConnectorsScreen navigation={makeNavigation()} route={{}} />);
    await waitFor(() => expect(screen.getByTestId('connectors-error')).toBeTruthy());

    fireEvent.press(screen.getByTestId('connectors-retry'));
    await waitFor(() => expect(screen.getByText('GitHub')).toBeTruthy());
  });

  it('does not crash on an unexpected payload', async () => {
    api.get.mockResolvedValue({ data: { detail: 'maintenance' } });
    await renderLoaded();
    expect(screen.getByText('No connectors are available yet.')).toBeTruthy();
  });

  it('lists connectors grouped by category with their status', async () => {
    await renderLoaded();
    expect(screen.getByText('Developer · 2')).toBeTruthy();
    expect(screen.getByTestId('connector-status-github')).toHaveTextContent('Connected · octocat');
    expect(screen.getByTestId('connector-status-slack')).toHaveTextContent('Not connected');
    expect(screen.getByTestId('connector-status-notion')).toHaveTextContent('Paused');
    expect(screen.getByTestId('connector-status-gitlab')).toHaveTextContent('Coming soon');
    expect(screen.getByTestId('connectors-count')).toHaveTextContent('1 connected · 6 total');
    expect(screen.getByTestId('connector-switch-github').props.value).toBe(true);
    expect(screen.getByTestId('connector-switch-slack').props.value).toBe(false);
  });

  it('disables the switch of a coming-soon connector', async () => {
    await renderLoaded();
    expect(screen.getByTestId('connector-switch-gitlab').props.disabled).toBe(true);
    expect(screen.getByTestId('connector-switch-slack').props.disabled).toBe(false);
  });

  it('filters by search, category chip and connected state, and can clear filters', async () => {
    await renderLoaded();

    fireEvent.changeText(screen.getByTestId('connectors-search'), 'git');
    expect(screen.queryByTestId('connector-row-slack')).toBeNull();
    expect(screen.getByTestId('connector-row-gitlab')).toBeTruthy();

    fireEvent.changeText(screen.getByTestId('connectors-search'), 'nothing-like-this');
    expect(screen.getByText('No connectors match.')).toBeTruthy();
    fireEvent.press(screen.getByTestId('connectors-clear-filters'));
    expect(screen.getByTestId('connector-row-slack')).toBeTruthy();

    fireEvent.press(screen.getByTestId('connectors-category-Support'));
    expect(screen.getByTestId('connector-row-zendesk')).toBeTruthy();
    expect(screen.queryByTestId('connector-row-github')).toBeNull();

    fireEvent.press(screen.getByTestId('connectors-category-All'));
    fireEvent.press(screen.getByTestId('connectors-filter-connected'));
    expect(screen.getByTestId('connector-row-notion')).toBeTruthy();
    expect(screen.queryByTestId('connector-row-slack')).toBeNull();
  });

  it('runs the OAuth flow when an OAuth connector is switched on, then reloads', async () => {
    connectWithOAuth.mockResolvedValue({ status: 'connected' });
    await renderLoaded();

    fireEvent(screen.getByTestId('connector-switch-slack'), 'valueChange', true);

    await waitFor(() => expect(screen.getByTestId('connectors-notice')).toHaveTextContent('Slack connected'));
    expect(connectWithOAuth).toHaveBeenCalledWith(expect.objectContaining({ id: 'slack' }), undefined);
    expect(api.get).toHaveBeenCalledTimes(2);
  });

  it('stays quiet when the browser is closed without finishing', async () => {
    connectWithOAuth.mockResolvedValue({ status: 'cancelled' });
    await renderLoaded();
    fireEvent(screen.getByTestId('connector-switch-slack'), 'valueChange', true);
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
    expect(screen.queryByTestId('connectors-notice')).toBeNull();
    expect(alertSpy).not.toHaveBeenCalled();
  });

  it('explains a failed connection', async () => {
    connectWithOAuth.mockRejectedValue({ response: { data: { detail: 'Slack authorization failed — try connecting again' } } });
    await renderLoaded();
    fireEvent(screen.getByTestId('connector-switch-slack'), 'valueChange', true);
    await waitFor(() => expect(alertSpy).toHaveBeenCalledWith('Connection failed', 'Slack authorization failed — try connecting again'));
  });

  it('asks for the account domain first for Zendesk-style connectors', async () => {
    connectWithOAuth.mockResolvedValue({ status: 'connected' });
    await renderLoaded();

    // Narrow the list first: the last section is outside the list's initial render window.
    fireEvent.press(screen.getByTestId('connectors-category-Support'));
    fireEvent(screen.getByTestId('connector-switch-zendesk'), 'valueChange', true);
    expect(connectWithOAuth).not.toHaveBeenCalled();
    expect(screen.getByText('Zendesk subdomain')).toBeTruthy();

    fireEvent.changeText(screen.getByTestId('connector-domain-input'), ' acme ');
    fireEvent.press(screen.getByTestId('connector-domain-submit'));

    await waitFor(() => expect(connectWithOAuth).toHaveBeenCalledWith(expect.objectContaining({ id: 'zendesk' }), 'acme'));
  });

  it('collects the credentials of an API-key connector and saves them', async () => {
    api.post.mockResolvedValue({ data: { connected: true } });
    await renderLoaded();

    fireEvent(screen.getByTestId('connector-switch-twilio'), 'valueChange', true);
    expect(screen.getByText('Use a restricted key.')).toBeTruthy();
    expect(screen.getByText('Account Sid')).toBeTruthy();
    expect(screen.getByTestId('connector-credential-account_sid').props.secureTextEntry).toBe(false);
    expect(screen.getByTestId('connector-credential-api_key_secret').props.secureTextEntry).toBe(true);

    // Incomplete form: nothing is sent.
    fireEvent.changeText(screen.getByTestId('connector-credential-account_sid'), 'AC123');
    fireEvent.press(screen.getByTestId('connector-credential-submit'));
    expect(api.post).not.toHaveBeenCalled();

    fireEvent.changeText(screen.getByTestId('connector-credential-api_key_secret'), 's3cret');
    fireEvent.press(screen.getByTestId('connector-credential-submit'));

    await waitFor(() => expect(api.post).toHaveBeenCalledWith(
      '/mcp/connections/twilio/api-key', { values: { account_sid: 'AC123', api_key_secret: 's3cret' } },
    ));
    await waitFor(() => expect(screen.getByTestId('connectors-notice')).toHaveTextContent('Twilio connected'));
  });

  it('keeps the API-key sheet open and shows the reason when saving fails', async () => {
    api.post.mockRejectedValue({ response: { data: { detail: 'Missing required value(s) for Twilio: api_key_secret' } } });
    await renderLoaded();
    fireEvent(screen.getByTestId('connector-switch-twilio'), 'valueChange', true);
    fireEvent.changeText(screen.getByTestId('connector-credential-account_sid'), 'AC123');
    fireEvent.changeText(screen.getByTestId('connector-credential-api_key_secret'), 'x');
    fireEvent.press(screen.getByTestId('connector-credential-submit'));
    await waitFor(() => expect(screen.getByTestId('connector-credential-error')).toHaveTextContent(/Missing required value/));
  });

  it('resumes a paused connector with the toggle endpoint', async () => {
    api.patch.mockResolvedValue({ data: { enabled: true } });
    await renderLoaded();
    fireEvent(screen.getByTestId('connector-switch-notion'), 'valueChange', true);
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/mcp/connections/notion/toggle', { enabled: true }));
    expect(screen.getByTestId('connector-status-notion')).toHaveTextContent('Connected');
  });

  it('rolls the switch back when the toggle fails', async () => {
    api.patch.mockRejectedValue({ response: { data: { detail: 'Not connected' } } });
    await renderLoaded();
    fireEvent(screen.getByTestId('connector-switch-notion'), 'valueChange', true);
    await waitFor(() => expect(alertSpy).toHaveBeenCalledWith('Could not update', 'Not connected'));
    expect(screen.getByTestId('connector-status-notion')).toHaveTextContent('Paused');
  });

  it('confirms before disconnecting, then deletes the connection', async () => {
    api.delete.mockResolvedValue({ data: { ok: true } });
    await renderLoaded();

    fireEvent(screen.getByTestId('connector-switch-github'), 'valueChange', false);
    expect(api.delete).not.toHaveBeenCalled();
    const [title, , buttons] = alertSpy.mock.calls[0];
    expect(title).toBe('Disconnect GitHub?');

    await act(async () => { buttons.find((b) => b.text === 'Disconnect').onPress(); });
    expect(api.delete).toHaveBeenCalledWith('/mcp/connections/github');
    await waitFor(() => expect(screen.getByTestId('connectors-notice')).toHaveTextContent('GitHub disconnected'));
  });

  it('starts connecting straight away when opened from a Workspace "Connect X" action', async () => {
    connectWithOAuth.mockResolvedValue({ status: 'connected' });
    const navigation = await renderLoaded({ route: { params: { connect: 'slack' } } });
    await waitFor(() => expect(connectWithOAuth).toHaveBeenCalledWith(expect.objectContaining({ id: 'slack' }), undefined));
    expect(navigation.setParams).toHaveBeenCalledWith({ connect: undefined });
    expect(screen.getByTestId('connectors-search').props.value).toBe('Slack');
  });

  it('only tells the user when the requested connector is already connected', async () => {
    await renderLoaded({ route: { params: { connect: 'github' } } });
    await waitFor(() => expect(screen.getByTestId('connectors-notice')).toHaveTextContent('GitHub is already connected'));
    expect(connectWithOAuth).not.toHaveBeenCalled();
  });

  it('links back to AI Workspace', async () => {
    const navigation = await renderLoaded();
    fireEvent.press(screen.getByTestId('connectors-open-workspace'));
    expect(navigation.navigate).toHaveBeenCalledWith('AI Workspace');
  });
});
