import { useEffect, useState } from 'react';
import { useLocation } from 'wouter';
import { Lock, Loader2, ShieldCheck, X } from 'lucide-react';
import { apiPasscodeLogin, extractApiError } from '@/lib/api';
import { setAdminSession } from '@/lib/admin-store';

/**
 * Footer ke bilkul niche-right kone me chhupa hua owner entry.
 *
 * Public visitors ko sirf ek bahut chhota, halka sa blue dot dikhta hai
 * (koi "admin" text/link nahi). Tap par passcode dialog khulta hai. Sahi
 * passcode server-side verify hota hai, HttpOnly session cookie milti hai,
 * aur phir /admin khulta hai. /admin bina session ke edge par 404 rehta hai.
 *
 * 3 galat koshishon ke baad ye entry 30 minute ke liye band ho jaati hai.
 */
const MAX_ATTEMPTS = 3;
const LOCK_MS = 30 * 60 * 1000;
const LOCK_KEY = 'bvps_owner_gate';

type LockState = { count: number; lockedUntil: number };

function readLock(): LockState {
  try {
    const raw = localStorage.getItem(LOCK_KEY);
    if (!raw) return { count: 0, lockedUntil: 0 };
    const parsed = JSON.parse(raw) as Partial<LockState>;
    return {
      count: typeof parsed.count === 'number' ? parsed.count : 0,
      lockedUntil: typeof parsed.lockedUntil === 'number' ? parsed.lockedUntil : 0,
    };
  } catch {
    return { count: 0, lockedUntil: 0 };
  }
}

function writeLock(state: LockState) {
  try {
    localStorage.setItem(LOCK_KEY, JSON.stringify(state));
  } catch {
    // ignore
  }
}

function clearLock() {
  try {
    localStorage.removeItem(LOCK_KEY);
  } catch {
    // ignore
  }
}

function remainingLockMs(state: LockState): number {
  return Math.max(0, state.lockedUntil - Date.now());
}

function formatRemaining(ms: number): string {
  const totalMin = Math.ceil(ms / 60000);
  if (totalMin <= 1) return '1 minute';
  return `${totalMin} minutes`;
}

export function SitemapAdminAccess() {
  const [, navigate] = useLocation();
  const [open, setOpen] = useState(false);
  const [passcode, setPasscode] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [lock, setLock] = useState<LockState>(() => readLock());

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !loading) setOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, loading]);

  // Jab tak locked hai, har 30s me state refresh taaki timer khatam hote hi khul jaye.
  useEffect(() => {
    if (!open) return;
    const left = remainingLockMs(lock);
    if (left <= 0) return;
    const t = window.setInterval(() => {
      const next = readLock();
      setLock(next);
      if (remainingLockMs(next) <= 0) {
        clearLock();
        setLock({ count: 0, lockedUntil: 0 });
      }
    }, 1000);
    return () => window.clearInterval(t);
  }, [open, lock]);

  function close() {
    if (loading) return;
    setOpen(false);
    setPasscode('');
    setError('');
  }

  function openDialog() {
    const current = readLock();
    // Expired lock ko saaf karo.
    if (current.lockedUntil > 0 && remainingLockMs(current) <= 0) {
      clearLock();
      setLock({ count: 0, lockedUntil: 0 });
    } else {
      setLock(current);
    }
    setError('');
    setPasscode('');
    setOpen(true);
  }

  async function unlock() {
    if (loading) return;
    const current = readLock();
    const left = remainingLockMs(current);
    if (left > 0) {
      setLock(current);
      setError(`Bahut zyada galat koshish ho gayi. ${formatRemaining(left)} baad try karein.`);
      return;
    }

    if (!passcode.trim()) {
      setError('Passcode daalein.');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const res = await apiPasscodeLogin(passcode.trim());
      if (res.success) {
        clearLock();
        setLock({ count: 0, lockedUntil: 0 });
        setAdminSession(res.data?.email);
        setPasscode('');
        setOpen(false);
        navigate('/admin');
        return;
      }

      // Sirf galat passcode par attempt count badhe (network/server error par nahi).
      if (res.status === 401) {
        const nextCount = (current.count || 0) + 1;
        if (nextCount >= MAX_ATTEMPTS) {
          const next = { count: nextCount, lockedUntil: Date.now() + LOCK_MS };
          writeLock(next);
          setLock(next);
          setError(`Galat passcode. 3 galat koshish ho chuki hain — ab ${formatRemaining(LOCK_MS)} ke liye band hai.`);
        } else {
          const next = { count: nextCount, lockedUntil: 0 };
          writeLock(next);
          setLock(next);
          const leftAttempts = MAX_ATTEMPTS - nextCount;
          setError(`Galat passcode. ${leftAttempts} koshish baaki hai.`);
        }
        return;
      }

      if (res.status === 429) setError('Bahut zyada galat koshish ho gayi. Kuch der baad try karein.');
      else if (res.status === 503) setError('Admin access server par configure nahi hai.');
      else setError(extractApiError({ error: res.error, status: res.status }));
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setLoading(false);
    }
  }

  const lockedMs = remainingLockMs(lock);
  const isLocked = lockedMs > 0;

  return (
    <>
      <button
        type="button"
        onClick={openDialog}
        aria-label="Site information"
        title=""
        className="h-2.5 w-2.5 rounded-full bg-[#2b4f93]/35 hover:bg-[#3a66b8]/55 focus-visible:bg-[#3a66b8]/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-secondary/40 transition-colors"
      />

      {open && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
          onClick={close}
          role="presentation"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="owner-access-title"
            className="relative w-full max-w-sm overflow-hidden rounded-3xl border border-primary/15 bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between bg-primary px-5 py-4 text-white">
              <div className="flex items-center gap-3">
                <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-secondary text-primary">
                  <ShieldCheck className="h-5 w-5" aria-hidden="true" />
                </span>
                <div>
                  <h2 id="owner-access-title" className="font-serif text-lg font-bold leading-tight">
                    Owner Access
                  </h2>
                  <p className="text-[11px] text-primary-foreground/70">Bal Vikas Public School</p>
                </div>
              </div>
              <button
                type="button"
                onClick={close}
                disabled={loading}
                aria-label="Close"
                className="rounded-full p-1.5 text-white/80 transition-colors hover:bg-white/15 hover:text-white disabled:opacity-50"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form
              className="space-y-4 p-5"
              onSubmit={(e) => {
                e.preventDefault();
                unlock();
              }}
            >
              {error && (
                <div
                  role="alert"
                  className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700"
                >
                  {error}
                </div>
              )}

              {isLocked ? (
                <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-3 text-sm text-amber-800">
                  Galat koshish ki wajah se ye access abhi band hai.{' '}
                  <span className="font-semibold">{formatRemaining(lockedMs)}</span> baad dobara try karein.
                </div>
              ) : (
                <div>
                  <label
                    htmlFor="owner-access-passcode"
                    className="mb-1.5 block text-xs font-bold uppercase tracking-widest text-muted-foreground"
                  >
                    Passcode
                  </label>
                  <div className="relative">
                    <Lock
                      className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                      aria-hidden="true"
                    />
                    <input
                      id="owner-access-passcode"
                      type="password"
                      inputMode="numeric"
                      autoComplete="off"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      autoFocus
                      maxLength={32}
                      value={passcode}
                      onChange={(e) => setPasscode(e.target.value)}
                      placeholder="Enter passcode"
                      className="w-full rounded-xl border-2 border-primary/25 bg-white py-3 pl-10 pr-4 text-base text-black outline-none focus:border-primary sm:text-sm"
                    />
                  </div>
                  <p className="mt-2 text-[11px] text-muted-foreground">
                    3 galat koshish ke baad access kuch der ke liye band ho jayega.
                  </p>
                </div>
              )}

              <button
                type="submit"
                disabled={loading || isLocked}
                className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-primary text-sm font-bold text-white transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
                {loading ? 'Checking…' : isLocked ? 'Temporarily Locked' : 'Unlock'}
              </button>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
