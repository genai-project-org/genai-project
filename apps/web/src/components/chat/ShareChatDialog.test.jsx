import { beforeEach, describe, expect, test, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('@/lib/api', () => ({ default: { get: vi.fn(), post: vi.fn(), delete: vi.fn() } }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import api from '@/lib/api';
import { toast } from 'sonner';
import ShareChatDialog from './ShareChatDialog';

const SHARED = { shared: true, token: 'tok_abcdefghijklmnop', path: '/s/tok_abcdefghijklmnop', shared_at: '2026-01-01T10:30:00+00:00' };
const LINK = `${window.location.origin}/s/tok_abcdefghijklmnop`;
const share = () => screen.getByRole('button', { name: /^share$/i });
const openIt = () => fireEvent.click(share());

beforeEach(() => {
  vi.clearAllMocks();
  api.get.mockResolvedValue({ data: { shared: false } });
  api.post.mockResolvedValue({ data: SHARED });
  api.delete.mockResolvedValue({ data: { shared: false } });
  Object.assign(navigator, { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } });
});

describe('ShareChatDialog', () => {
  test('Share is off when there is no open chat', () => {
    render(<ShareChatDialog conversationId={null} />);
    expect(share()).toBeDisabled();
  });

  test('opening checks the chat and explains what a link does before making one', async () => {
    render(<ShareChatDialog conversationId="c1" />);
    openIt();
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/chat/conversations/c1/share'));
    expect(await screen.findByRole('button', { name: /create link/i })).toBeInTheDocument();
    expect(screen.getByText(/anyone with the link can read/i)).toBeInTheDocument();
    expect(screen.getByText(/only their names/i)).toBeInTheDocument();
  });

  test('Create link makes the link and shows it with a Copy button', async () => {
    render(<ShareChatDialog conversationId="c1" />);
    openIt();
    fireEvent.click(await screen.findByRole('button', { name: /create link/i }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/chat/conversations/c1/share'));
    expect(await screen.findByDisplayValue(LINK)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /copy link/i }));
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith(LINK));
    expect(toast.success).toHaveBeenCalledWith('Link copied');
  });

  test('a chat that is already shared opens straight to its link', async () => {
    api.get.mockResolvedValue({ data: SHARED });
    render(<ShareChatDialog conversationId="c1" />);
    openIt();
    expect(await screen.findByDisplayValue(LINK)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /create link/i })).not.toBeInTheDocument();
  });

  test('Update link refreshes the snapshot and keeps the same address', async () => {
    api.get.mockResolvedValue({ data: SHARED });
    render(<ShareChatDialog conversationId="c1" />);
    openIt();
    await screen.findByDisplayValue(LINK);
    fireEvent.click(screen.getByRole('button', { name: /update link/i }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/chat/conversations/c1/share'));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Link updated with your latest messages'));
    expect(screen.getByDisplayValue(LINK)).toBeInTheDocument();
  });

  test('Stop sharing ends the link and goes back to the create state', async () => {
    api.get.mockResolvedValue({ data: SHARED });
    render(<ShareChatDialog conversationId="c1" />);
    openIt();
    await screen.findByDisplayValue(LINK);
    fireEvent.click(screen.getByRole('button', { name: /stop sharing/i }));
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/chat/conversations/c1/share'));
    expect(await screen.findByRole('button', { name: /create link/i })).toBeInTheDocument();
    expect(screen.queryByDisplayValue(LINK)).not.toBeInTheDocument();
  });

  test('a refusal is explained and nothing is shown as shared', async () => {
    api.post.mockRejectedValue({ response: { data: { detail: "There's nothing to share yet" } } });
    render(<ShareChatDialog conversationId="c1" />);
    openIt();
    fireEvent.click(await screen.findByRole('button', { name: /create link/i }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("There's nothing to share yet"));
    expect(screen.queryByDisplayValue(LINK)).not.toBeInTheDocument();
  });

  test('if the clipboard is blocked you are told, and the link stays selectable', async () => {
    api.get.mockResolvedValue({ data: SHARED });
    navigator.clipboard.writeText.mockRejectedValue(new Error('denied'));
    render(<ShareChatDialog conversationId="c1" />);
    openIt();
    await screen.findByDisplayValue(LINK);
    fireEvent.click(screen.getByRole('button', { name: /copy link/i }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/copy/i)));
  });

  test('each time it opens it asks again, so a link ended elsewhere is not shown', async () => {
    api.get.mockResolvedValueOnce({ data: SHARED }).mockResolvedValueOnce({ data: { shared: false } });
    render(<ShareChatDialog conversationId="c1" />);
    openIt();
    await screen.findByDisplayValue(LINK);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByDisplayValue(LINK)).not.toBeInTheDocument());
    openIt();
    expect(await screen.findByRole('button', { name: /create link/i })).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledTimes(2);
  });
});
