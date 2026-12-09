import { Link } from 'react-router-dom';
import { Sparkles, Wrench } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { WORKSPACE_PAUSED_MESSAGE, WORKSPACE_PAUSED_TITLE } from '@/config/features';

export default function WorkspacePaused() {
  return (
    <div className="flex h-full min-h-[70vh] items-center justify-center px-6" data-testid="workspace-paused">
      <div className="max-w-md text-center">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-primary/10 text-primary">
          <Wrench className="h-6 w-6" />
        </div>
        <h1 className="mt-6 font-display text-2xl font-medium">{WORKSPACE_PAUSED_TITLE}</h1>
        <p className="mt-3 text-muted-foreground">{WORKSPACE_PAUSED_MESSAGE}</p>
        <p className="mt-2 text-sm text-muted-foreground">
          Your conversations, connected apps and credits are safe. Everything else on IEMA.ai is working as usual.
        </p>
        <Button asChild className="mt-6">
          <Link to="/studio"><Sparkles className="mr-2 h-4 w-4" /> Open AI Studio</Link>
        </Button>
      </div>
    </div>
  );
}
