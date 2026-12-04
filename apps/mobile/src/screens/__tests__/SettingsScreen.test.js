/**
 * SettingsScreen: AI provider preference (active marker, save, rollback on
 * failure) and the mobile account-deletion guard. `api` is mocked.
 */
import React from 'react';
import { Alert } from 'react-native';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react-native';
import SettingsScreen from '../SettingsScreen';
import authReducer from '../../store/slices/authSlice';
import api from '../../api';

jest.mock('../../api', () => ({
  __esModule: true,
  API_BASE: 'https://example.test/api',
  default: { get: jest.fn(), post: jest.fn(), patch: jest.fn(), delete: jest.fn() },
}));
jest.mock('../../authStorage', () => ({ persistAuth: jest.fn(), loadAuth: jest.fn() }));

const baseUser = { id: 'u1', email: 'asha@example.com', name: 'Asha', role: 'user', provider: 'email', email_verified: true, ai_provider: 'iema' };

function renderScreen() {
  const store = configureStore({
    reducer: { auth: authReducer },
    preloadedState: { auth: { user: baseUser, access_token: 't', refresh_token: 'r', hydrated: true } },
  });
  render(
    <Provider store={store}>
      <SettingsScreen navigation={{ navigate: jest.fn(), toggleDrawer: jest.fn() }} />
    </Provider>
  );
  return store;
}

describe('SettingsScreen', () => {
  let alertSpy;
  beforeEach(() => {
    Object.values(api).forEach((fn) => fn.mockReset && fn.mockReset());
    alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  });
  afterEach(() => alertSpy.mockRestore());

  it('marks the current provider as active', () => {
    renderScreen();
    expect(screen.getByTestId('provider-active-iema')).toBeTruthy();
    expect(screen.queryByTestId('provider-active-claude')).toBeNull();
  });

  it('saves a new provider and confirms it', async () => {
    api.patch.mockResolvedValue({ data: { ...baseUser, ai_provider: 'openai' } });
    const store = renderScreen();

    fireEvent.press(screen.getByTestId('provider-openai'));

    await waitFor(() => expect(screen.getByTestId('provider-active-openai')).toBeTruthy());
    expect(api.patch).toHaveBeenCalledWith('/auth/me', { ai_provider: 'openai' });
    expect(store.getState().auth.user.ai_provider).toBe('openai');
    expect(screen.getByTestId('provider-note').props.children).toBe('AI preference saved');
  });

  it('rolls the selection back and shows the server reason when saving fails', async () => {
    api.patch.mockRejectedValue({ response: { status: 400, data: { detail: 'ai_provider must be one of: iema, claude, openai' } } });
    const store = renderScreen();

    fireEvent.press(screen.getByTestId('provider-claude'));

    await waitFor(() => expect(screen.getByTestId('provider-note')).toBeTruthy());
    expect(screen.getByTestId('provider-note').props.children).toBe('ai_provider must be one of: iema, claude, openai');
    expect(screen.getByTestId('provider-active-iema')).toBeTruthy();
    expect(store.getState().auth.user.ai_provider).toBe('iema');
  });

  it('stays quiet on a 402 because the global interceptor already prompts', async () => {
    api.patch.mockRejectedValue({ response: { status: 402, data: { detail: 'Insufficient credits' } } });
    renderScreen();

    fireEvent.press(screen.getByTestId('provider-claude'));

    await waitFor(() => expect(screen.getByTestId('provider-active-iema')).toBeTruthy());
    expect(screen.queryByTestId('provider-note')).toBeNull();
    expect(alertSpy).not.toHaveBeenCalled();
  });

  it('does not delete the account unless DELETE is typed', async () => {
    api.delete.mockResolvedValue({ data: { ok: true } });
    const store = renderScreen();

    fireEvent.press(screen.getByTestId('delete-account'));
    expect(api.delete).not.toHaveBeenCalled();

    fireEvent.changeText(screen.getByTestId('delete-confirm'), 'DELETE');
    fireEvent.press(screen.getByTestId('delete-account'));
    const buttons = alertSpy.mock.calls[alertSpy.mock.calls.length - 1][2];
    await act(async () => { await buttons.find((b) => b.style === 'destructive').onPress(); });

    expect(api.delete).toHaveBeenCalledWith('/auth/me');
    await waitFor(() => expect(store.getState().auth.user).toBeNull());
  });
});
