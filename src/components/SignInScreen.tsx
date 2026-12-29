import { PixelStage } from './PixelStage.tsx';
import { Loader2 } from 'lucide-react';

interface SignInScreenProps {
  onSignIn: () => void;
  isSigningIn: boolean;
  error: string | null;
}

export function SignInScreen({ onSignIn, isSigningIn, error }: SignInScreenProps) {
  return (
    <div className="min-h-screen bg-[#12151b] text-[#e8ecf2] flex flex-col">
      <header className="border-b border-[#222835] bg-[#12151b]">
        <div className="mx-auto flex h-16 max-w-[1200px] items-center justify-between px-6">
          <span className="font-display text-lg font-semibold tracking-tight text-[#f4f7fb]">
            Semaphore Quest
          </span>
          <span className="text-xs text-[#8e99ad]">
            Operating Systems Validation
          </span>
        </div>
      </header>

      <main className="mx-auto grid flex-1 w-full max-w-[1160px] grid-cols-1 items-center gap-10 px-6 py-12 lg:grid-cols-12">
        <div className="space-y-6 lg:col-span-5">
          <div className="space-y-3">
            <h1 className="font-display text-4xl font-semibold tracking-tight text-[#f4f7fb] text-balance leading-tight">
              Submit your semaphore code. Watch it run.
            </h1>
            <p className="text-sm leading-relaxed text-[#9aa5b8]">
              Sign in with your Google account to solve Dining Philosophers, Sleeping Barber, and Readers-Writers in Python or C. Your code is analyzed automatically, simulated deterministically, and saved to the course gradebook.
            </p>
          </div>

          <div className="space-y-3 pt-1">
            <button
              type="button"
              onClick={onSignIn}
              disabled={isSigningIn}
              className="inline-flex w-full sm:w-auto items-center justify-center gap-2.5 rounded-md bg-[#e5a93b] px-6 py-3 text-sm font-semibold text-[#18130a] hover:bg-[#f0b951] disabled:opacity-60 transition-colors cursor-pointer"
            >
              {isSigningIn ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <svg className="h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="currentColor"
                    d="M21.35 11.1h-9.18v2.73h5.51c-.24 1.28-.96 2.36-2.04 3.09v2.56h3.3c1.93-1.78 3.04-4.4 3.04-7.5 0-.62-.06-1.2-.17-1.78z"
                  />
                  <path
                    fill="currentColor"
                    d="M12.17 22c2.75 0 5.06-.91 6.75-2.46l-3.3-2.56c-.91.61-2.08.97-3.45.97-2.65 0-4.9-1.79-5.7-4.2H3.06v2.64A10.17 10.17 0 0 0 12.17 22z"
                  />
                  <path
                    fill="currentColor"
                    d="M6.47 13.75a6.1 6.1 0 0 1 0-3.9V7.21H3.06a10.17 10.17 0 0 0 0 9.18l3.41-2.64z"
                  />
                  <path
                    fill="currentColor"
                    d="M12.17 5.65c1.5 0 2.84.51 3.9 1.52l2.92-2.92C17.22 2.61 14.91 1.6 12.17 1.6A10.17 10.17 0 0 0 3.06 7.21l3.41 2.64c.8-2.41 3.05-4.2 5.7-4.2z"
                  />
                </svg>
              )}
              {isSigningIn ? 'Signing in…' : 'Sign in with Google'}
            </button>

            {error && (
              <p className="text-xs text-[#ff9b9b]">{error}</p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 border-t border-[#222835] pt-4 text-xs text-[#7e899c]">
            <span>Dining Philosophers</span>
            <span aria-hidden="true">·</span>
            <span>Sleeping Barber</span>
            <span aria-hidden="true">·</span>
            <span>Readers-Writers</span>
          </div>
        </div>

        <div className="lg:col-span-7">
          <PixelStage
            problem="dining_philosophers"
            snapshot={null}
            activeEvent={null}
            isPlaying={false}
          />
        </div>
      </main>
    </div>
  );
}
