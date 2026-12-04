/**
 * BuilderScreen: projects, templates, share link, refine and the GitHub push
 * with a connected account (no personal access token). `api`, the connector
 * OAuth helper, the browser and the clipboard are mocked.
 */
import React from 'react';
import { Alert } from 'react-native';
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react-native';
import * as WebBrowser from 'expo-web-browser';
import * as Clipboard from 'expo-clipboard';
import BuilderScreen, { repoSlug, getApiError } from '../BuilderScreen';
import api from '../../api';
import { connectWithOAuth } from '../../services/connectorOAuth';

jest.mock('../../api', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn(), delete: jest.fn() },
}));
jest.mock('../../services/connectorOAuth', () => ({ connectWithOAuth: jest.fn() }));
jest.mock('expo-web-browser', () => ({ openBrowserAsync: jest.fn(() => Promise.resolve({ type: 'cancel' })) }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(() => Promise.resolve(true)) }));
jest.mock('@react-navigation/native', () => ({ useFocusEffect: jest.fn() }));
jest.mock('../../components/ReportButton', () => () => null);

const STATIC = {
  id: 'p1', name: 'Plant Shop!', description: 'Landing page', kind: 'static', file_count: 1,
  files: [{ path: 'index.html', content: '<h1>Hi</h1>' }],
};
const REACT = { id: 'p2', name: 'Kanban', description: 'Board', kind: 'react', file_count: 2, files: [{ path: 'App.jsx', content: 'export default 1' }] };

let github;
function mockApi({ projects = [STATIC, REACT], templates = [{ slug: 'portfolio', name: 'Portfolio', description: 'A personal site' }] } = {}) {
  api.get.mockImplementation((path) => {
    if (path === '/builder/projects') return Promise.resolve({ data: { items: projects } });
    if (path === '/builder/templates') return Promise.resolve({ data: { items: templates } });
    if (path === '/builder/projects/p1') return Promise.resolve({ data: STATIC });
    if (path === '/builder/projects/p2') return Promise.resolve({ data: REACT });
    if (path === '/builder/github/status') return Promise.resolve({ data: github });
    return Promise.reject(new Error(`unexpected GET ${path}`));
  });
}

function renderBuilder() {
  const navigation = { navigate: jest.fn(), toggleDrawer: jest.fn() };
  render(<BuilderScreen navigation={navigation} />);
  return navigation;
}

async function openProject(id) {
  await waitFor(() => expect(screen.getByTestId(`builder-mobile-project-${id}`)).toBeTruthy());
  await act(async () => { fireEvent.press(screen.getByTestId(`builder-mobile-project-${id}`)); });
  await waitFor(() => expect(screen.getByTestId('builder-project-screen')).toBeTruthy());
}

beforeEach(() => {
  jest.clearAllMocks();
  github = { connected: false };
  mockApi();
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});

afterEach(() => Alert.alert.mockRestore());

describe('BuilderScreen: list', () => {
  it('lists projects with their kind, and templates', async () => {
    renderBuilder();

    await waitFor(() => expect(screen.getByText('Plant Shop!')).toBeTruthy());
    expect(screen.getByText('Static page · 1 file(s)')).toBeTruthy();
    expect(screen.getByText('React app · 2 file(s)')).toBeTruthy();
    expect(screen.getByText('Start from a template')).toBeTruthy();
    expect(screen.getByText('Portfolio')).toBeTruthy();
  });

  it('shows an empty state, and an error state with retry', async () => {
    mockApi({ projects: [], templates: [] });
    renderBuilder();
    await waitFor(() => expect(screen.getByText(/No projects yet/)).toBeTruthy());
    expect(screen.queryByText('Start from a template')).toBeNull();
    screen.unmount();

    api.get.mockRejectedValue({ response: { status: 500, data: { detail: 'Server exploded' } } });
    renderBuilder();
    await waitFor(() => expect(screen.getByTestId('builder-mobile-error')).toBeTruthy());
    expect(screen.getByText('Server exploded')).toBeTruthy();

    mockApi();
    await act(async () => { fireEvent.press(screen.getByText('Try again')); });
    await waitFor(() => expect(screen.getByText('Plant Shop!')).toBeTruthy());
  });

  it('does not crash on unexpected list payloads', async () => {
    mockApi({ projects: [null, { name: 'no id' }, { id: 'p9' }], templates: 'nope' });
    renderBuilder();

    await waitFor(() => expect(screen.getByText('Untitled project')).toBeTruthy());
  });

  it('clones a template (free) and opens the new project', async () => {
    api.post.mockResolvedValue({ data: { project: { ...STATIC, id: 'p3', name: 'Portfolio' } } });
    renderBuilder();
    await waitFor(() => expect(screen.getByTestId('builder-mobile-template-use-portfolio')).toBeTruthy());

    await act(async () => { fireEvent.press(screen.getByTestId('builder-mobile-template-use-portfolio')); });

    expect(api.post).toHaveBeenCalledWith('/builder/templates/portfolio/use');
    await waitFor(() => expect(screen.getByTestId('builder-project-screen')).toBeTruthy());
  });

  it('creates a project of the chosen kind', async () => {
    api.post.mockResolvedValue({ data: { project: { ...REACT, id: 'p4' } } });
    renderBuilder();
    await waitFor(() => expect(screen.getByTestId('builder-mobile-new-btn')).toBeTruthy());

    fireEvent.press(screen.getByTestId('builder-mobile-new-btn'));
    fireEvent.press(screen.getByTestId('builder-mobile-kind-react'));
    fireEvent.changeText(screen.getByTestId('builder-mobile-create-prompt'), 'A kanban board with columns');
    await act(async () => { fireEvent.press(screen.getByTestId('builder-mobile-create-submit')); });

    expect(api.post).toHaveBeenCalledWith('/builder/projects', { prompt: 'A kanban board with columns', kind: 'react' }, expect.any(Object));
    await waitFor(() => expect(screen.getByTestId('builder-project-screen')).toBeTruthy());
  });

  it('asks before deleting a project', async () => {
    api.delete.mockResolvedValue({ data: { ok: true } });
    renderBuilder();
    await waitFor(() => expect(screen.getByTestId('builder-mobile-delete-p1')).toBeTruthy());

    fireEvent.press(screen.getByTestId('builder-mobile-delete-p1'));
    expect(api.delete).not.toHaveBeenCalled();
    const buttons = Alert.alert.mock.calls[0][2];
    await act(async () => { await buttons.find((b) => b.text === 'Delete').onPress(); });

    expect(api.delete).toHaveBeenCalledWith('/builder/projects/p1');
    expect(screen.queryByText('Plant Shop!')).toBeNull();
  });
});

describe('BuilderScreen: share and refine', () => {
  it('creates a share link for a static project; it can be copied and opened', async () => {
    api.post.mockResolvedValue({ data: { share_url: 'https://cdn.example.com/builder/abc.html?sig=1' } });
    renderBuilder();
    await openProject('p1');

    await act(async () => { fireEvent.press(screen.getByTestId('builder-mobile-share-link-btn')); });

    expect(api.post).toHaveBeenCalledWith('/builder/projects/p1/share', {});
    await waitFor(() => expect(screen.getByTestId('builder-mobile-share-url')).toBeTruthy());
    expect(screen.getByText('https://cdn.example.com/builder/abc.html')).toBeTruthy();
    expect(WebBrowser.openBrowserAsync).not.toHaveBeenCalled();

    await act(async () => { fireEvent.press(screen.getByTestId('builder-mobile-share-copy')); });
    expect(Clipboard.setStringAsync).toHaveBeenCalledWith('https://cdn.example.com/builder/abc.html?sig=1');

    await act(async () => { fireEvent.press(screen.getByTestId('builder-mobile-share-btn')); });
    expect(WebBrowser.openBrowserAsync).toHaveBeenCalledWith('https://cdn.example.com/builder/abc.html?sig=1', expect.any(Object));
  });

  it('explains that React projects are shared from the web app instead of sending a broken request', async () => {
    renderBuilder();
    await openProject('p2');

    expect(screen.getByTestId('builder-mobile-share-unavailable')).toBeTruthy();
    expect(screen.queryByTestId('builder-mobile-share-btn')).toBeNull();
    expect(api.post).not.toHaveBeenCalled();
  });

  it('refines the project and shows the new files', async () => {
    api.post.mockResolvedValue({ data: { files: [{ path: 'index.html', content: '<h1>Dark</h1>' }, { path: 'style.css', content: 'body{}' }] } });
    renderBuilder();
    await openProject('p1');

    fireEvent.changeText(screen.getByTestId('builder-mobile-refine-input'), 'Add dark mode');
    await act(async () => { fireEvent.press(screen.getByTestId('builder-mobile-refine-btn')); });

    expect(api.post).toHaveBeenCalledWith('/builder/projects/p1/refine', { instruction: 'Add dark mode' });
    await waitFor(() => expect(screen.getByText('style.css')).toBeTruthy());
    expect(screen.getByTestId('builder-mobile-refine-input').props.value).toBe('');
  });
});

describe('BuilderScreen: GitHub push (connected account, no token)', () => {
  it('connects GitHub through OAuth, then shows the push form', async () => {
    connectWithOAuth.mockImplementation(async () => { github = { connected: true, login: 'octocat' }; return { status: 'connected' }; });
    renderBuilder();
    await openProject('p1');
    await waitFor(() => expect(screen.getByTestId('builder-mobile-github-connect')).toBeTruthy());
    expect(screen.queryByPlaceholderText(/token/i)).toBeNull();

    await act(async () => { fireEvent.press(screen.getByTestId('builder-mobile-github-connect')); });

    expect(connectWithOAuth).toHaveBeenCalledWith({ id: 'github', auth_type: 'oauth2' });
    await waitFor(() => expect(screen.getByTestId('builder-mobile-github-connected')).toHaveTextContent(/Connected as @octocat/));
    // Repo name is pre-filled from the project name.
    expect(screen.getByTestId('builder-mobile-github-repo').props.value).toBe('plant-shop');
  });

  it('shows the OAuth error and stays on Connect when the connection fails', async () => {
    connectWithOAuth.mockRejectedValue(new Error('The user denied access'));
    renderBuilder();
    await openProject('p1');
    await waitFor(() => expect(screen.getByTestId('builder-mobile-github-connect')).toBeTruthy());

    await act(async () => { fireEvent.press(screen.getByTestId('builder-mobile-github-connect')); });

    await waitFor(() => expect(screen.getByTestId('builder-mobile-github-error')).toHaveTextContent('The user denied access'));
    expect(screen.getByTestId('builder-mobile-github-connect')).toBeTruthy();
  });

  it('pushes with repo name, private flag and optional commit message; shows the commit', async () => {
    github = { connected: true, login: 'octocat' };
    api.post.mockResolvedValue({ data: {
      pushed: ['index.html'], errors: [], repo: 'octocat/plant-shop', created: true, unchanged: false,
      commit_message: 'Initial build: Plant Shop', repo_url: 'https://github.com/octocat/plant-shop',
    } });
    renderBuilder();
    await openProject('p1');
    await waitFor(() => expect(screen.getByTestId('builder-mobile-github-push')).toBeTruthy());

    fireEvent(screen.getByTestId('builder-mobile-github-private'), 'valueChange', false);
    await act(async () => { fireEvent.press(screen.getByTestId('builder-mobile-github-push')); });

    expect(api.post).toHaveBeenCalledWith('/builder/projects/p1/github/push', {
      repo: 'plant-shop', commit_message: null, private: false,
    });
    await waitFor(() => expect(screen.getByTestId('builder-mobile-github-result')).toBeTruthy());
    expect(screen.getByText('Repository created. Pushed 1 file in one commit.')).toBeTruthy();
    expect(screen.getByText('Commit: Initial build: Plant Shop')).toBeTruthy();
    expect(screen.getByText('https://github.com/octocat/plant-shop')).toBeTruthy();
  });

  it('shows "Already up to date" for an unchanged push, with a custom commit message sent through', async () => {
    github = { connected: true, login: 'octocat' };
    api.post.mockResolvedValue({ data: { pushed: [], errors: [], unchanged: true, commit_message: null, repo_url: 'https://github.com/octocat/x' } });
    renderBuilder();
    await openProject('p1');
    await waitFor(() => expect(screen.getByTestId('builder-mobile-github-push')).toBeTruthy());

    fireEvent.changeText(screen.getByTestId('builder-mobile-github-repo'), 'octocat/x');
    fireEvent.changeText(screen.getByTestId('builder-mobile-github-commit'), 'Tweak hero');
    await act(async () => { fireEvent.press(screen.getByTestId('builder-mobile-github-push')); });

    expect(api.post).toHaveBeenCalledWith('/builder/projects/p1/github/push', { repo: 'octocat/x', commit_message: 'Tweak hero', private: true });
    await waitFor(() => expect(screen.getByText('Already up to date. Nothing new to push.')).toBeTruthy());
  });

  it('survives a malformed push response and reports a failed push', async () => {
    github = { connected: true, login: 'octocat' };
    api.post.mockResolvedValueOnce({ data: null });
    renderBuilder();
    await openProject('p1');
    await waitFor(() => expect(screen.getByTestId('builder-mobile-github-push')).toBeTruthy());

    await act(async () => { fireEvent.press(screen.getByTestId('builder-mobile-github-push')); });
    await waitFor(() => expect(screen.getByTestId('builder-mobile-github-result')).toBeTruthy());

    api.post.mockRejectedValueOnce({ response: { status: 400, data: { detail: 'Could not create repository: 422' } } });
    await act(async () => { fireEvent.press(screen.getByTestId('builder-mobile-github-push')); });
    expect(Alert.alert).toHaveBeenCalledWith('Push failed', 'Could not create repository: 422');
  });

  it('disconnects after confirmation', async () => {
    github = { connected: true, login: 'octocat' };
    api.delete.mockResolvedValue({ data: { ok: true } });
    renderBuilder();
    await openProject('p1');
    await waitFor(() => expect(screen.getByTestId('builder-mobile-github-disconnect')).toBeTruthy());

    fireEvent.press(screen.getByTestId('builder-mobile-github-disconnect'));
    const buttons = Alert.alert.mock.calls[0][2];
    await act(async () => { await buttons.find((b) => b.text === 'Disconnect').onPress(); });

    expect(api.delete).toHaveBeenCalledWith('/builder/github/disconnect');
    await waitFor(() => expect(screen.getByTestId('builder-mobile-github-connect')).toBeTruthy());
  });
});

describe('BuilderScreen helpers', () => {
  it('repoSlug matches the web rule', () => {
    expect(repoSlug('Plant Shop!')).toBe('plant-shop');
    expect(repoSlug('  --Weird__Name--  ')).toBe('weird-name');
    expect(repoSlug('')).toBe('iema-project');
    expect(repoSlug(undefined)).toBe('iema-project');
  });

  it('getApiError reads string, object and validation-list details', () => {
    expect(getApiError({ response: { data: { detail: 'Nope' } } })).toBe('Nope');
    expect(getApiError({ response: { data: { detail: { message: 'Limit reached' } } } })).toBe('Limit reached');
    expect(getApiError({ response: { data: { detail: [{ msg: 'too short' }] } } })).toBe('too short');
    expect(getApiError(new Error('Network Error'))).toBe('Network Error');
    expect(getApiError({}, 'Fallback')).toBe('Fallback');
  });
});
