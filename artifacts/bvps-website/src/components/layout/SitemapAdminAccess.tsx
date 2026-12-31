import { useEffect, useState } from 'react';
import { useLocation } from 'wouter';
import { Lock, Loader2, ShieldCheck, X } from 'lucide-react';
import { apiPasscodeLogin, extractApiError } from '@/lib/api';
import { setAdminSession } from '@/lib/admin-store';

/**
 * Footer ke "Sitemap" column me chhupa hua owner/admin entry.
 *
 * Public visitors ko sirf ek bahut hi subtle lock icon dikhta hai (koi "admin"
 * text/URL nahi). Click karne par passcode dialog khulta hai. Sahi passcode
 * server-side scrypt hash se verify hota hai, HttpOnly session cookie milti
 * hai, aur phir admin portal khul jaata hai. `/admin` bina session ke Vercel
 * edge par 404 hi rehta hai.
 */
export function SitemapAdminAccess() {
  const [, navigate] = useLocation();
  const [open, setOpen] = useState(false);
  const [passcode, setPasscode] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !loading) setOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, loading]);

  function close() {
    if (loading) return;
    setOpen(false);
    setPasscode('');
    setError('');
  }

  async function unlock() {
    if (loading) return;
    if (!passcode.trim()) {
      setError('Passcode daalein.');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const res = await apiPasscodeLogin(passcode.trim());
      if (res.success) {
        setAdminSession(res.data?.email);
        setPasscode('');
        setOpen(false);
        navigate('/admin');
        return;
      }
      if (res.status === 401) setError('Galat passcode. Dobara koshish karein.');
      else if (res.status === 429) setError('Bahut zyada galat koshish ho gayi. Kuch der baad try karein.');
      else if (res.status === 503) setError('Admin access server par configure nahi hai.');
      else setError(extractApiError({ error: res.error, status: res.status }));
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Sitemap"
        className="inline-flex h-7 w-7 items-center justify-center rounded-full text-primary-foreground/15 hover:text-secondary focus-visible:text-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-secondary/60 transition-colors"
      >
        <Lock className="h-3 w-3" aria-hidden="true" />
      </button>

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
              </div>

              <button
                type="submit"
                disabled={loading}
                className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-primary text-sm font-bold text-white transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
                {loading ? 'Checking…' : 'Unlock Admin Portal'}
              </button>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
