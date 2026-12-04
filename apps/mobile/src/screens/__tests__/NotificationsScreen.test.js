/**
 * NotificationsScreen: loading / empty / error states, timestamps, and the
 * mark-read, mark-all and delete actions. `api` is mocked.
 */
import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react-native';
import NotificationsScreen, { formatWhen } from '../NotificationsScreen';
import api from '../../api';

jest.mock('../../api', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn(), delete: jest.fn() },
}));

const nav = () => ({ navigate: jest.fn(), toggleDrawer: jest.fn() });
const items = [
  { id: 'n1', title: 'Credits added', body: '500 credits', read: false, created_at: '2026-03-04T10:15:00+00:00' },
  { id: 'n2', title: 'Welcome', body: '', read: true, created_at: 'not-a-date' },
];

describe('NotificationsScreen', () => {
  beforeEach(() => {
    Object.values(api).forEach((fn) => fn.mockReset && fn.mockReset());
    api.post.mockResolvedValue({ data: { ok: true } });
    api.delete.mockResolvedValue({ data: { ok: true } });
  });

  it('shows a loader first, then the empty state', async () => {
    let resolve;
    api.get.mockReturnValue(new Promise((r) => { resolve = r; }));
    render(<NotificationsScreen navigation={nav()} />);
    expect(screen.getByTestId('notif-loading')).toBeTruthy();

    resolve({ data: { items: [], unread_count: 0 } });
    await waitFor(() => expect(screen.getByText('No notifications yet')).toBeTruthy());
  });

  it('renders items with a timestamp and tolerates a bad date', async () => {
    api.get.mockResolvedValue({ data: { items, unread_count: 1 } });
    render(<NotificationsScreen navigation={nav()} />);

    await waitFor(() => expect(screen.getByText('Credits added')).toBeTruthy());
    expect(formatWhen(items[0].created_at)).not.toBe('');
    expect(screen.getByText(formatWhen(items[0].created_at))).toBeTruthy();
    expect(formatWhen('not-a-date')).toBe('');
    expect(formatWhen(undefined)).toBe('');
    expect(screen.getByText('Welcome')).toBeTruthy();
  });

  it('does not crash when the payload is not the expected shape', async () => {
    api.get.mockResolvedValue({ data: { items: 'oops' } });
    render(<NotificationsScreen navigation={nav()} />);
    await waitFor(() => expect(screen.getByText('No notifications yet')).toBeTruthy());
  });

  it('shows an error with retry when loading fails', async () => {
    api.get.mockRejectedValueOnce({ response: { status: 500, data: { detail: { message: 'db down' } } } });
    render(<NotificationsScreen navigation={nav()} />);

    await waitFor(() => expect(screen.getByText('db down')).toBeTruthy());
    api.get.mockResolvedValue({ data: { items } });
    fireEvent.press(screen.getByTestId('notif-retry'));
    await waitFor(() => expect(screen.getByText('Credits added')).toBeTruthy());
  });

  it('marks one unread notification as read when tapped, and never re-marks a read one', async () => {
    api.get.mockResolvedValue({ data: { items } });
    render(<NotificationsScreen navigation={nav()} />);
    await waitFor(() => expect(screen.getByText('Credits added')).toBeTruthy());

    fireEvent.press(screen.getByTestId('notif-n2'));
    expect(api.post).not.toHaveBeenCalled();

    fireEvent.press(screen.getByTestId('notif-n1'));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/notifications/n1/read'));
  });

  it('marks all as read from the header and hides the action once nothing is unread', async () => {
    api.get.mockResolvedValueOnce({ data: { items } });
    api.get.mockResolvedValue({ data: { items: items.map((n) => ({ ...n, read: true })) } });
    render(<NotificationsScreen navigation={nav()} />);
    await waitFor(() => expect(screen.getByTestId('notif-mark-all')).toBeTruthy());

    fireEvent.press(screen.getByTestId('notif-mark-all'));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/notifications/mark-all-read'));
    await waitFor(() => expect(screen.queryByTestId('notif-mark-all')).toBeNull());
  });

  it('deletes a notification and reports a failed delete without crashing', async () => {
    api.get.mockResolvedValue({ data: { items } });
    api.delete.mockRejectedValue({ response: { status: 500, data: { detail: 'nope' } } });
    render(<NotificationsScreen navigation={nav()} />);
    await waitFor(() => expect(screen.getByText('Credits added')).toBeTruthy());

    fireEvent.press(screen.getByTestId('notif-delete-n1'));
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/notifications/n1'));
    await waitFor(() => expect(screen.getByTestId('notif-action-error').props.children).toBe('nope'));
    // The reload restores the item the server still has.
    await waitFor(() => expect(screen.getByText('Credits added')).toBeTruthy());
  });
});
