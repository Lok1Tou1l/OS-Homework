import { FormEvent, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { PixelStage } from './PixelStage.tsx';

interface SignInScreenProps {
  onLogin: (email: string, password: string) => Promise<void>;
  onRegister: (email: string, displayName: string, password: string) => Promise<void>;
  isSubmitting: boolean;
  error: string | null;
  onClearError: () => void;
}

type AuthMode = 'login' | 'register';

export function SignInScreen({
  onLogin,
  onRegister,
  isSubmitting,
  error,
  onClearError,
}: SignInScreenProps) {
  const [mode, setMode] = useState<AuthMode>('login');
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  const switchMode = (next: AuthMode) => {
    setMode(next);
    setLocalError(null);
    onClearError();
    setPassword('');
    setConfirmPassword('');
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    onClearError();

    if (mode === 'register') {
      if (!email.trim() || !displayName.trim()) {
        setLocalError('Please enter your name and email address.');
        return;
      }
      if (password.length < 8) {
        setLocalError('Password must be at least 8 characters.');
        return;
      }
      if (password !== confirmPassword) {
        setLocalError('Passwords do not match.');
        return;
      }
      await onRegister(email.trim(), displayName.trim(), password);
      return;
    }

    if (!email.trim() || !password) {
      setLocalError('Please enter your email and password.');
      return;
    }
    await onLogin(email.trim(), password);
  };

  const activeError = localError || error;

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

      <main className="mx-auto grid flex-1 w-full max-w-[1160px] grid-cols-1 items-center gap-10 px-6 py-10 lg:grid-cols-12">
        <div className="space-y-6 lg:col-span-5">
          <div className="space-y-2.5">
            <h1 className="font-display text-3xl font-semibold tracking-tight text-[#f4f7fb] text-balance leading-tight sm:text-4xl">
              Submit your semaphore code. Watch it run.
            </h1>
            <p className="text-sm leading-relaxed text-[#9aa5b8]">
              Sign in with your email and password to solve Dining Philosophers, Sleeping Barber, and Readers-Writers in Python or C.
            </p>
          </div>

          <div className="rounded-lg border border-[#2a3140] bg-[#171b24] p-5 space-y-4">
            <div className="flex items-center gap-1 rounded-md bg-[#11151d] p-0.5 text-xs">
              <button
                type="button"
                onClick={() => switchMode('login')}
                className={`flex-1 rounded py-1.5 font-medium transition-colors cursor-pointer ${
                  mode === 'login' ? 'bg-[#262e3e] text-[#f4f7fb]' : 'text-[#8c97aa] hover:text-[#dbe2ee]'
                }`}
              >
                Sign in
              </button>
              <button
                type="button"
                onClick={() => switchMode('register')}
                className={`flex-1 rounded py-1.5 font-medium transition-colors cursor-pointer ${
                  mode === 'register' ? 'bg-[#262e3e] text-[#f4f7fb]' : 'text-[#8c97aa] hover:text-[#dbe2ee]'
                }`}
              >
                Create account
              </button>
            </div>

            <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
              {mode === 'register' && (
                <label className="block space-y-1">
                  <span className="text-xs text-[#a8b2c4]">Full name</span>
                  <input
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Your name"
                    autoComplete="name"
                    maxLength={120}
                    required
                    className="w-full rounded-md border border-[#2d3545] bg-[#12161f] px-3 py-2 text-xs text-[#e8ecf2] outline-none placeholder:text-[#5d677a] focus:border-[#e5a93b]"
                  />
                </label>
              )}

              <label className="block space-y-1">
                <span className="text-xs text-[#a8b2c4]">Email</span>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@university.edu"
                  autoComplete="email"
                  maxLength={254}
                  required
                  className="w-full rounded-md border border-[#2d3545] bg-[#12161f] px-3 py-2 text-xs text-[#e8ecf2] outline-none placeholder:text-[#5d677a] focus:border-[#e5a93b]"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs text-[#a8b2c4]">Password</span>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={mode === 'login' ? 'Enter your password' : 'At least 8 characters'}
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  maxLength={128}
                  required
                  className="w-full rounded-md border border-[#2d3545] bg-[#12161f] px-3 py-2 text-xs text-[#e8ecf2] outline-none placeholder:text-[#5d677a] focus:border-[#e5a93b]"
                />
              </label>

              {mode === 'register' && (
                <label className="block space-y-1">
                  <span className="text-xs text-[#a8b2c4]">Confirm password</span>
                  <input
                    type="password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter password"
                    autoComplete="new-password"
                    maxLength={128}
                    required
                    className="w-full rounded-md border border-[#2d3545] bg-[#12161f] px-3 py-2 text-xs text-[#e8ecf2] outline-none placeholder:text-[#5d677a] focus:border-[#e5a93b]"
                  />
                </label>
              )}

              {activeError && (
                <p className="text-xs text-[#ff9b9b]">{activeError}</p>
              )}

              <button
                type="submit"
                disabled={isSubmitting}
                className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-[#e5a93b] px-4 py-2.5 text-xs font-semibold text-[#18130a] hover:bg-[#f0b951] disabled:opacity-60 transition-colors cursor-pointer"
              >
                {isSubmitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {mode === 'login' ? 'Sign in' : 'Create account'}
              </button>
            </form>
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
