import { Smartphone } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { APP_STORE_URL, PLAY_STORE_URL } from '@/config/stores';

// Shown instead of the web app on phones and tablets. `os` picks which store to offer:
// 'android' -> Google Play, 'ios' -> App Store, anything else -> both.
export default function InstallApp({ os = 'other' }) {
  const showPlay = os === 'android' || os === 'other';
  const showApple = os === 'ios' || os === 'other';

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-6" data-testid="install-app">
      <div className="max-w-sm text-center">
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-primary/10 text-primary">
          <Smartphone className="h-8 w-8" />
        </div>
        <h1 className="mt-6 font-display text-2xl font-medium">Get the IEMA.ai app</h1>
        <p className="mt-3 text-muted-foreground">
          IEMA.ai on phones and tablets is available in our mobile app. Install it to continue.
        </p>
        <div className="mt-8 flex flex-col gap-3">
          {showPlay && (
            <Button asChild size="lg">
              <a href={PLAY_STORE_URL} target="_blank" rel="noopener noreferrer">Get it on Google Play</a>
            </Button>
          )}
          {showApple && (
            <Button asChild size="lg">
              <a href={APP_STORE_URL} target="_blank" rel="noopener noreferrer">Download on the App Store</a>
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
