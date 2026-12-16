import { Children, isValidElement, useState } from 'react';
import { Check, Copy } from 'lucide-react';

// Source text of a (possibly syntax-highlighted) React subtree.
export function textOf(node) {
  if (node == null || node === false) return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (node.props) return textOf(node.props.children);
  return '';
}

function languageOf(children) {
  const code = Children.toArray(children).find(isValidElement);
  const match = /language-([\w+#-]+)/.exec(code?.props?.className || '');
  return match ? match[1] : null;
}

// Used as react-markdown's `pre` renderer: a code block with its language and a Copy button.
export default function CodeBlock({ children }) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(textOf(children));
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard can be denied (insecure origin, permissions); nothing useful to do.
    }
  };

  return (
    <div className="code-block my-3 overflow-hidden rounded-lg border border-border bg-[#0d1117]">
      <div className="flex items-center justify-between border-b border-border/60 px-3 py-1.5 text-xs text-muted-foreground">
        <span>{languageOf(children) || 'code'}</span>
        <button
          type="button"
          onClick={copy}
          aria-label="Copy code"
          className="flex items-center gap-1.5 hover:text-foreground"
        >
          {copied ? <><Check className="h-3 w-3" /> Copied</> : <><Copy className="h-3 w-3" /> Copy</>}
        </button>
      </div>
      <pre className="overflow-x-auto p-3 text-sm">{children}</pre>
    </div>
  );
}
