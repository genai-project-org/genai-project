import { beforeEach, describe, expect, test, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('@/lib/api', () => ({ default: { get: vi.fn(), put: vi.fn() } }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import api from '@/lib/api';
import { toast } from 'sonner';
import CustomInstructionsDialog from './CustomInstructionsDialog';

const saved = (text) => api.get.mockResolvedValue({ data: { text, max_chars: 1500 } });
const trigger = () => screen.getByRole('button', { name: /custom instructions/i });
const openIt = async () => {
  fireEvent.click(trigger());
  return screen.findByRole('textbox', { name: /custom instructions/i });
};

beforeEach(() => {
  vi.clearAllMocks();
  saved('');
  api.put.mockImplementation((_url, body) => Promise.resolve({ data: { text: body.text, max_chars: 1500 } }));
});

describe('CustomInstructionsDialog', () => {
  test('the button shows whether instructions are on', async () => {
    saved('Reply in short bullets.');
    render(<CustomInstructionsDialog />);
    await waitFor(() => expect(trigger()).toHaveAttribute('data-active', 'true'));
  });

  test('with none saved the button is not marked active', async () => {
    render(<CustomInstructionsDialog />);
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/chat/instructions'));
    expect(trigger()).toHaveAttribute('data-active', 'false');
  });

  test('opening shows the saved text and a character counter with the limit', async () => {
    saved('Be brief.');
    render(<CustomInstructionsDialog />);
    await waitFor(() => expect(trigger()).toHaveAttribute('data-active', 'true'));
    const box = await openIt();
    expect(box).toHaveValue('Be brief.');
    expect(box).toHaveAttribute('maxlength', '1500');
    expect(screen.getByText('9 / 1,500')).toBeInTheDocument();
  });

  test('Save sends the trimmed text, confirms, closes, and marks the button active', async () => {
    render(<CustomInstructionsDialog />);
    const box = await openIt();
    fireEvent.change(box, { target: { value: '  Answer in British English.  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/chat/instructions', { text: 'Answer in British English.' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByRole('textbox', { name: /custom instructions/i })).not.toBeInTheDocument());
    expect(trigger()).toHaveAttribute('data-active', 'true');
  });

  test('Save is off until something changes', async () => {
    saved('Be brief.');
    render(<CustomInstructionsDialog />);
    await waitFor(() => expect(trigger()).toHaveAttribute('data-active', 'true'));
    const box = await openIt();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    fireEvent.change(box, { target: { value: 'Be very brief.' } });
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
  });

  test('Clear empties the box, and saving that turns instructions off', async () => {
    saved('Be brief.');
    render(<CustomInstructionsDialog />);
    await waitFor(() => expect(trigger()).toHaveAttribute('data-active', 'true'));
    const box = await openIt();
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(box).toHaveValue('');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/chat/instructions', { text: '' }));
    await waitFor(() => expect(trigger()).toHaveAttribute('data-active', 'false'));
  });

  test('if saving fails you are told why and the box stays open with your text', async () => {
    api.put.mockRejectedValue({ response: { data: { detail: 'Too long' } } });
    render(<CustomInstructionsDialog />);
    const box = await openIt();
    fireEvent.change(box, { target: { value: 'Something' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Too long'));
    expect(screen.getByRole('textbox', { name: /custom instructions/i })).toHaveValue('Something');
  });

  test('closing without saving throws the edits away', async () => {
    saved('Be brief.');
    render(<CustomInstructionsDialog />);
    await waitFor(() => expect(trigger()).toHaveAttribute('data-active', 'true'));
    const box = await openIt();
    fireEvent.change(box, { target: { value: 'Changed my mind' } });
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('textbox', { name: /custom instructions/i })).not.toBeInTheDocument());
    expect(await openIt()).toHaveValue('Be brief.');
  });

  test('if the saved text cannot be loaded the page still works', async () => {
    api.get.mockRejectedValue(new Error('offline'));
    render(<CustomInstructionsDialog />);
    await waitFor(() => expect(api.get).toHaveBeenCalled());
    expect(trigger()).toHaveAttribute('data-active', 'false');
    expect(await openIt()).toHaveValue('');
  });
});
