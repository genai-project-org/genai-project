import { useState } from 'react';
import { Check, Copy, Link2 } from 'lucide-react';
import { toast } from 'sonner';
import api from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';

const fail = (err, fallback) => toast.error(err.response?.data?.detail || fallback);

// "Share": makes a read-only public link to a copy of the chat as it is now. The link can be updated
// (same address, newer messages) or switched off at any time.
export default function ShareChatDialog({ conversationId }) {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState(null);   // null = still checking, else { shared, path, shared_at }
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  const onOpenChange = async (next) => {
    setOpen(next);
    if (!next) return;
    setState(null);
    setCopied(false);
    try {
      const { data } = await api.get(`/chat/conversations/${conversationId}/share`);
      setState(data);
    } catch (err) {
      setOpen(false);
      fail(err, "Couldn't check this chat's sharing");
    }
  };

  const make = async (updating) => {
    setBusy(true);
    try {
      const { data } = await api.post(`/chat/conversations/${conversationId}/share`);
      setState(data);
      if (updating) toast.success('Link updated with your latest messages');
    } catch (err) {
      fail(err, "Couldn't create the link");
    } finally { setBusy(false); }
  };

  const stop = async () => {
    setBusy(true);
    try {
      await api.delete(`/chat/conversations/${conversationId}/share`);
      setState({ shared: false });
      toast.success('Sharing stopped. The old link no longer works.');
    } catch (err) {
      fail(err, "Couldn't stop sharing");
    } finally { setBusy(false); }
  };

  const link = state?.shared ? `${window.location.origin}${state.path}` : '';
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      toast.success('Link copied');
    } catch {
      toast.error("Couldn't copy automatically. Select the link and copy it.");
    }
  };

  return (
    <>
      <Button type="button" variant="ghost" size="sm" disabled={!conversationId} onClick={() => onOpenChange(true)} className="gap-1.5 text-muted-foreground">
        <Link2 className="h-3.5 w-3.5" /> Share
      </Button>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Share this chat</DialogTitle>
            <DialogDescription>
              Anyone with the link can read this chat as it is now. They can't reply to it or see your other chats.
              Files you attached aren't shared, only their names.
            </DialogDescription>
          </DialogHeader>

          {state === null && <div className="py-4 text-sm text-muted-foreground">Checking…</div>}

          {state && !state.shared && (
            <Button type="button" onClick={() => make(false)} disabled={busy}>Create link</Button>
          )}

          {state?.shared && (
            <div className="space-y-3">
              <div className="flex gap-2">
                <Input readOnly value={link} aria-label="Share link" onFocus={(e) => e.target.select()} />
                <Button type="button" variant="secondary" onClick={copy} className="gap-1.5 flex-shrink-0">
                  {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />} Copy link
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                Shows messages up to {new Date(state.shared_at).toLocaleString()}. Newer messages stay private until you update the link.
              </p>
              <div className="flex justify-between gap-2">
                <Button type="button" variant="ghost" onClick={stop} disabled={busy} className="text-destructive hover:text-destructive">Stop sharing</Button>
                <Button type="button" onClick={() => make(true)} disabled={busy}>Update link</Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
