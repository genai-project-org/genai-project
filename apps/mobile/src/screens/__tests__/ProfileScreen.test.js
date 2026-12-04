/**
 * ProfileScreen: identity badges, read-only email, connected accounts and the
 * email verification flow. `api` is mocked — no real network calls.
 */
import React from 'react';
import { Alert } from 'react-native';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import { render, screen, waitFor, fireEvent } from '@testing-library/react-native';
import ProfileScreen from '../ProfileScreen';
import authReducer from '../../store/slices/authSlice';
import api from '../../api';

jest.mock('../../api', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn(), patch: jest.fn() },
}));
jest.mock('../../authStorage', () => ({ persistAuth: jest.fn(), loadAuth: jest.fn() }));

const baseUser = {
  id: 'u1', email: 'asha@example.com', name: 'Asha', role: 'user', provider: 'google',
  email_verified: false, theme: 'dark', created_at: '2026-01-01T00:00:00Z', plan: 'free', ai_provider: 'iema',
};

function renderScreen(user = baseUser) {
  const store = configureStore({
    reducer: { auth: authReducer },
    preloadedState: { auth: { user, access_token: 't', refresh_token: 'r', hydrated: true } },
  });
  render(
    <Provider store={store}>
      <ProfileScreen navigation={{ navigate: jest.fn(), toggleDrawer: jest.fn() }} />
    </Provider>
  );
  return store;
}

describe('ProfileScreen', () => {
  let alertSpy;
  beforeEach(() => {
    Object.values(api).forEach((fn) => fn.mockReset && fn.mockReset());
    alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    api.get.mockResolvedValue({ data: { linked: [] } });
  });
  afterEach(() => alertSpy.mockRestore());

  it('shows role and sign-in provider badges and a read-only email field', async () => {
    renderScreen();
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/auth/me/linked'));

    expect(screen.getByText('user')).toBeTruthy();
    expect(screen.getByText('via google')).toBeTruthy();
    expect(screen.queryByText('verified')).toBeNull();
    const email = screen.getByTestId('profile-email');
    expect(email.props.value).toBe('asha@example.com');
    expect(email.props.editable).toBe(false);
  });

  it('marks linked providers as connected and survives a malformed linked payload', async () => {
    api.get.mockResolvedValue({ data: { linked: [{ provider: 'github' }, null, {}] } });
    renderScreen();

    await waitFor(() => expect(screen.getByTestId('linked-github').props.children).toBe('Connected'));
    // Sign-in provider counts as connected even when the list omits it.
    expect(screen.getByTestId('linked-google').props.children).toBe('Connected');
    expect(screen.getByTestId('linked-microsoft').props.children).toBe('Not connected');
  });

  it('verifies the email with a 6-digit code and refreshes the stored user', async () => {
    api.post.mockResolvedValue({ data: { ok: true, sent: true } });
    api.get.mockImplementation((path) => Promise.resolve(
      path === '/auth/me' ? { data: { ...baseUser, email_verified: true } } : { data: { linked: [] } }
    ));
    const store = renderScreen();

    fireEvent.press(screen.getByTestId('verify-send'));
    await waitFor(() => expect(screen.getByTestId('verify-code')).toBeTruthy());
    expect(api.post).toHaveBeenCalledWith('/auth/send-verify-email');

    // Non-digits are stripped and the value is capped at six characters.
    fireEvent.changeText(screen.getByTestId('verify-code'), '12a34 5678');
    expect(screen.getByTestId('verify-code').props.value).toBe('123456');

    fireEvent.press(screen.getByTestId('verify-submit'));
    await waitFor(() => expect(store.getState().auth.user.email_verified).toBe(true));
    expect(api.post).toHaveBeenCalledWith('/auth/verify-email', { code: '123456' });
    await waitFor(() => expect(screen.queryByTestId('verify-send')).toBeNull());
    expect(screen.getByText('verified')).toBeTruthy();
  });

  it('flattens a FastAPI validation error array instead of rendering an object', async () => {
    api.post.mockImplementation((path) => (path === '/auth/send-verify-email'
      ? Promise.resolve({ data: { ok: true, sent: true } })
      : Promise.reject({ response: { status: 422, data: { detail: [{ loc: ['body', 'code'], msg: 'Field required', type: 'missing' }] } } })));
    renderScreen();

    fireEvent.press(screen.getByTestId('verify-send'));
    await waitFor(() => expect(screen.getByTestId('verify-code')).toBeTruthy());
    fireEvent.changeText(screen.getByTestId('verify-code'), '000000');
    fireEvent.press(screen.getByTestId('verify-submit'));

    await waitFor(() => expect(alertSpy).toHaveBeenCalledWith('Invalid code', 'Field required'));
  });

  it('refreshes the user when the server says the email is already verified', async () => {
    api.post.mockResolvedValue({ data: { ok: true, already_verified: true } });
    api.get.mockImplementation((path) => Promise.resolve(
      path === '/auth/me' ? { data: { ...baseUser, email_verified: true } } : { data: { linked: [] } }
    ));
    const store = renderScreen();

    fireEvent.press(screen.getByTestId('verify-send'));
    await waitFor(() => expect(store.getState().auth.user.email_verified).toBe(true));
    expect(screen.queryByTestId('verify-code')).toBeNull();
  });

  it('saves a trimmed name and refuses an empty one', async () => {
    api.patch.mockResolvedValue({ data: { ...baseUser, name: 'Asha R' } });
    const store = renderScreen();

    fireEvent.changeText(screen.getByTestId('profile-name'), '   ');
    fireEvent.press(screen.getByTestId('profile-save'));
    expect(api.patch).not.toHaveBeenCalled();

    fireEvent.changeText(screen.getByTestId('profile-name'), '  Asha R ');
    fireEvent.press(screen.getByTestId('profile-save'));
    await waitFor(() => expect(store.getState().auth.user.name).toBe('Asha R'));
    expect(api.patch).toHaveBeenCalledWith('/auth/me', { name: 'Asha R' });
  });
});
