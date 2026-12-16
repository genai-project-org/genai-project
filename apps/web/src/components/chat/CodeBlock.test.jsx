import { afterEach, describe, expect, test, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import ReactMarkdown from 'react-markdown';
import CodeBlock, { textOf } from './CodeBlock';

afterEach(() => vi.restoreAllMocks());

describe('textOf', () => {
  test('flattens nested highlighted markup back to the source text', () => {
    const node = ['const ', { props: { children: 'x' } }, ' = ', { props: { children: [{ props: { children: '1' } }, ';'] } }];
    expect(textOf(node)).toBe('const x = 1;');
  });
  test('handles strings, numbers and empty values', () => {
    expect(textOf('a')).toBe('a');
    expect(textOf(7)).toBe('7');
    expect(textOf(null)).toBe('');
    expect(textOf(undefined)).toBe('');
  });
});

describe('CodeBlock', () => {
  test('shows the language and copies the code, then confirms', async () => {
    const writeText = vi.fn().mockResolvedValue();
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });

    render(
      <CodeBlock>
        <code className="language-python">{'print("hi")\n'}</code>
      </CodeBlock>,
    );
    expect(screen.getByText('python')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /copy code/i }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('print("hi")\n'));
    expect(await screen.findByText(/copied/i)).toBeInTheDocument();
  });

  test('works as the <pre> renderer for markdown, and a failed copy does not throw', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: vi.fn().mockRejectedValue(new Error('denied')) },
      configurable: true,
    });
    render(<ReactMarkdown components={{ pre: CodeBlock }}>{'```js\nlet a = 1;\n```'}</ReactMarkdown>);
    expect(screen.getByText('js')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /copy code/i }));
    await waitFor(() => expect(screen.getByRole('button', { name: /copy code/i })).toBeInTheDocument());
  });

  test('a block with no language still renders with a copy button', () => {
    render(<CodeBlock><code>plain</code></CodeBlock>);
    expect(screen.getByRole('button', { name: /copy code/i })).toBeInTheDocument();
    expect(screen.getByText('plain')).toBeInTheDocument();
  });
});
