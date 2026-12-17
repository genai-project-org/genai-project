import { useEffect, useState } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import { toast } from 'sonner';
import api from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';

const DEFAULT_MAX = 1500;

// "Custom instructions": standing preferences the assistant follows in every chat. The button shows
// a dot while some are saved; the text itself is edited in a dialog and saved to the account.
export default function CustomInstructionsDialog() {
  const [saved, setSaved] = useState('');
  const [max, setMax] = useState(DEFAULT_MAX);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let live = true;
    api.get('/chat/instructions')
      .then(({ data }) => {
        if (!live) return;
        setSaved(data?.text || '');
        if (data?.max_chars) setMax(data.max_chars);
      })
      .catch(() => { /* chat works without them; the box just opens empty */ });
    return () => { live = false; };
  }, []);

  const onOpenChange = (next) => {
    if (next) setDraft(saved);   // every open starts from what is saved, so abandoned edits don't linger
    setOpen(next);
  };

  const save = async () => {
    setSaving(true);
    try {
      const { data } = await api.put('/chat/instructions', { text: draft.trim() });
      setSaved(data?.text ?? draft.trim());
      toast.success(draft.trim() ? 'Custom instructions saved' : 'Custom instructions turned off');
      setOpen(false);
    } catch (err) {
      toast.error(err.response?.data?.detail || "Couldn't save your instructions");
    } finally {
      setSaving(false);
    }
  };

  const active = saved.trim().length > 0;
  const unchanged = draft.trim() === saved.trim();

  return (
    <>
      <button
        type="button"
        data-active={active ? 'true' : 'false'}
        onClick={() => onOpenChange(true)}
        className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm text-muted-foreground hover:bg-accent/60 hover:text-foreground"
      >
        <SlidersHorizontal className="h-3.5 w-3.5 flex-shrink-0" />
        <span className="flex-1 truncate text-left">Custom instructions</span>
        <span
          title={active ? 'On' : 'Off'}
          className={cn('h-1.5 w-1.5 rounded-full', active ? 'bg-primary' : 'bg-transparent')}
        />
      </button>

      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Custom instructions</DialogTitle>
            <DialogDescription>
              Tell the assistant how you like it to reply. It follows this in every chat, unless what you ask for in a message says otherwise.
            </DialogDescription>
          </DialogHeader>
          <Textarea
            aria-label="Custom instructions"
            value={draft}
            maxLength={max}
            rows={8}
            placeholder={'For example: "I\'m a backend developer. Keep answers short, show code first, and use British English."'}
            onChange={(e) => setDraft(e.target.value)}
          />
          <div className="-mt-2 text-right text-xs text-muted-foreground">
            {draft.length.toLocaleString('en-US')} / {max.toLocaleString('en-US')}
          </div>
          <DialogFooter className="gap-2 sm:justify-between">
            <Button type="button" variant="ghost" onClick={() => setDraft('')} disabled={!draft}>Clear</Button>
            <Button type="button" onClick={save} disabled={saving || unchanged}>Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
