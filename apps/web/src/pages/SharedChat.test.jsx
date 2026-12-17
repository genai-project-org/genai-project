import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { renderWithProviders } from '@/test/test-utils';

vi.mock('@/lib/api', () => ({ API_BASE: 'http://api.test/api', default: { get: vi.fn() } }));

import SharedChat from './SharedChat';

const DATA = {
  title: 'Planning a trip',
  shared_at: '2026-01-01T10:30:00+00:00',
  messages: [
    { role: 'user', content: 'Plan **Goa** for me', created_at: 'x', attachments: [{ name: 'budget.xlsx', kind: 'document' }] },
    { role: 'assistant', content: 'Day 1: beaches.\n\n```js\nconsole.log(1)\n```', created_at: 'y', attachments: [] },
  ],
};

const show = (path = '/s/tok_abcdefghijklmnop') => renderWithProviders(
  <Routes><Route path="/s/:token" element={<SharedChat />} /></Routes>, { route: path },
);
const reply = (status, body) => { global.fetch = vi.fn(() => Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(body) })); };

beforeEach(() => reply(200, DATA));
afterEach(() => { document.head.querySelectorAll('meta[name="robots"]').forEach((m) => m.remove()); });

describe('SharedChat (public page)', () => {
  test('shows the title and both sides of the conversation, with markdown rendered', async () => {
    show();
    expect(await screen.findByRole('heading', { name: 'Planning a trip' })).toBeInTheDocument();
    expect(screen.getByText('Goa').tagName).toBe('STRONG');
    expect(screen.getByText('Day 1: beaches.')).toBeInTheDocument();
    expect(document.querySelector('pre code').textContent).toContain('console.log(1)');   // highlighted into spans
  });

  test('asks the public endpoint, with no login header', async () => {
    show();
    await screen.findByRole('heading', { name: 'Planning a trip' });
    const [url, init] = global.fetch.mock.calls[0];
    expect(url).toBe('http://api.test/api/shared/tok_abcdefghijklmnop');
    expect(JSON.stringify(init || {})).not.toMatch(/authorization/i);
  });

  test('attachments appear as names only', async () => {
    show();
    expect(await screen.findByText('budget.xlsx')).toBeInTheDocument();
  });

  test('it says the chat is a read-only copy and invites people to try the app', async () => {
    show();
    await screen.findByRole('heading', { name: 'Planning a trip' });
    expect(screen.getByText(/shared conversation/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /try iema\.ai/i })).toHaveAttribute('href', '/');
  });

  test('search engines are told to stay away while it is open', async () => {
    const { unmount } = show();
    await screen.findByRole('heading', { name: 'Planning a trip' });
    expect(document.head.querySelector('meta[name="robots"]')).toHaveAttribute('content', 'noindex, nofollow');
    unmount();
    expect(document.head.querySelector('meta[name="robots"]')).toBeNull();
  });

  test('a link that was stopped or never existed says so plainly', async () => {
    reply(404, { detail: "This link isn't available" });
    show();
    expect(await screen.findByText(/isn.t available/i)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Planning a trip' })).not.toBeInTheDocument();
  });

  test('a network failure shows a retry-able message instead of a blank page', async () => {
    global.fetch = vi.fn(() => Promise.reject(new Error('offline')));
    show();
    expect(await screen.findByText(/couldn.t load/i)).toBeInTheDocument();
  });

  test('shows a loading state first', async () => {
    global.fetch = vi.fn(() => new Promise(() => {}));
    show();
    expect(screen.getByText(/loading/i)).toBeInTheDocument();
    await waitFor(() => expect(global.fetch).toHaveBeenCalled());
  });
});
