import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { FileText, Image as ImageIcon, Sparkles } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeHighlight from 'rehype-highlight';
import 'highlight.js/styles/github-dark.css';
import { API_BASE } from '@/lib/api';
import { cn } from '@/lib/utils';
import CodeBlock from '@/components/chat/CodeBlock';

// The public, read-only page behind a share link. No login: it asks the API with a plain request so
// none of the app's sign-in handling runs, and it tells search engines not to index it.
export default function SharedChat() {
  const { token } = useParams();
  const [state, setState] = useState({ status: 'loading' });

  useEffect(() => {
    const meta = document.createElement('meta');
    meta.name = 'robots';
    meta.content = 'noindex, nofollow';
    document.head.appendChild(meta);
    return () => meta.remove();
  }, []);

  useEffect(() => {
    let live = true;
    setState({ status: 'loading' });
    fetch(`${API_BASE}/shared/${encodeURIComponent(token)}`, { headers: { Accept: 'application/json' } })
      .then(async (res) => {
        if (!live) return;
        if (res.status === 404) return setState({ status: 'gone' });
        if (!res.ok) return setState({ status: 'error' });
        setState({ status: 'ok', chat: await res.json() });
      })
      .catch(() => live && setState({ status: 'error' }));
    return () => { live = false; };
  }, [token]);

  if (state.status === 'loading') {
    return <Shell><p className="py-24 text-center text-sm text-muted-foreground">Loading…</p></Shell>;
  }
  if (state.status === 'gone') {
    return (
      <Shell>
        <div className="py-24 text-center">
          <h1 className="text-lg font-semibold">This link isn't available</h1>
          <p className="mt-2 text-sm text-muted-foreground">The person who shared it may have stopped sharing, or the address is wrong.</p>
        </div>
      </Shell>
    );
  }
  if (state.status === 'error') {
    return <Shell><p className="py-24 text-center text-sm text-muted-foreground">We couldn't load this chat. Check your connection and refresh the page.</p></Shell>;
  }

  const { chat } = state;
  return (
    <Shell>
      <header className="mb-8 border-b border-border pb-4">
        <h1 className="text-xl font-semibold">{chat.title}</h1>
        <p className="mt-1 text-xs text-muted-foreground">
          A shared conversation, read-only · as of {new Date(chat.shared_at).toLocaleString()}
        </p>
      </header>
      <div className="space-y-6">
        {chat.messages.map((m, i) => (
          <div key={i} className={cn('flex', m.role === 'user' && 'justify-end')}>
            <div className={cn('max-w-[85%] rounded-2xl px-4 py-3', m.role === 'user' ? 'bg-primary/10 border border-primary/20' : 'w-full')}>
              {m.attachments?.length > 0 && (
                <div className="mb-2 flex flex-wrap gap-1.5">
                  {m.attachments.map((a, j) => (
                    <span key={j} className="inline-flex items-center gap-1 rounded-md border border-border bg-card px-2 py-1 text-xs text-muted-foreground">
                      {a.kind === 'document' ? <FileText className="h-3 w-3" /> : <ImageIcon className="h-3 w-3" />}
                      {a.name}
                    </span>
                  ))}
                </div>
              )}
              <div className="prose-chat">
                <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeHighlight]} components={{ pre: CodeBlock }}>
                  {m.content}
                </ReactMarkdown>
              </div>
            </div>
          </div>
        ))}
      </div>
      <footer className="mt-12 border-t border-border pt-6 text-center">
        <Link to="/" className="inline-flex items-center gap-2 text-sm font-medium text-primary hover:underline">
          <Sparkles className="h-4 w-4" /> Try IEMA.ai
        </Link>
      </footer>
    </Shell>
  );
}

function Shell({ children }) {
  return <div className="mx-auto min-h-screen max-w-3xl bg-background px-4 py-10 text-foreground">{children}</div>;
}
