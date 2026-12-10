import { useEffect, useState } from 'react';
import { Link } from 'wouter';
import { GraduationCap, Lock, Mail, Loader2, ArrowLeft, Github, ShieldCheck, KeyRound } from 'lucide-react';
import { adminGithubLoginUrl, apiAdminConfig, apiLogin } from '@/lib/api';
import { setAdminSession } from '@/lib/admin-store';

/**
 * GitHub OAuth callback error codes -> friendly Hinglish messages.
 * Backend `?github_error=<code>` ke saath `/admin` par redirect karta hai.
 */
const GITHUB_ERRORS: Record<string, string> = {
  github_not_configured: 'GitHub login abhi server par set nahi hai. Email/password se login karein.',
  github_allowlist_missing: 'GitHub login ke liye koi owner account allow nahi hai. Email/password use karein.',
  not_owner: 'Yeh GitHub account owner ke roop me registered nahi hai. Sirf school owner ka account allowed hai.',
  state_mismatch: 'GitHub login verify nahi ho paya (security check). Dobara koshish karein.',
  missing_code: 'GitHub ne login complete nahi kiya. Dobara koshish karein.',
  token_exchange_failed: 'GitHub se connection fail ho gaya. Thodi der baad dobara koshish karein.',
  github_user_failed: 'GitHub profile read nahi ho payi. Dobara koshish karein.',
  session_failed: 'Login session ban nahi paya. Server configuration check karein.',
  oauth_failed: 'GitHub login me technical dikkat aayi. Email/password se login karein.',
};

export function AdminLogin({ onSuccess, initialError }: { onSuccess: () => void; initialError?: string }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(false);
  const [error, setError] = useState(initialError ?? '');
  const [loading, setLoading] = useState(false);
  const [githubEnabled, setGithubEnabled] = useState(false);
  const [totpEnabled, setTotpEnabled] = useState(false);
  const [totpMisconfigured, setTotpMisconfigured] = useState(false);
  const [totp, setTotp] = useState('');
  const [useRecovery, setUseRecovery] = useState(false);
  const [recoveryCode, setRecoveryCode] = useState('');

  useEffect(() => {
    let active = true;

    // GitHub button / 2FA field sirf tab dikhao jab server par configured ho.
    apiAdminConfig().then(config => {
      if (!active) return;
      setGithubEnabled(config.githubEnabled);
      setTotpEnabled(config.totpEnabled);
      setTotpMisconfigured(config.totpMisconfigured);
    });

    // Callback error / success query params padho aur URL saaf karo, taaki
    // refresh par purana message dobara na aaye.
    const params = new URLSearchParams(window.location.search);
    const githubError = params.get('github_error');
    const githubOk = params.get('github');

    if (githubError) {
      setError(GITHUB_ERRORS[githubError] ?? 'GitHub login fail ho gaya. Email/password se koshish karein.');
    } else if (githubOk === 'ok') {
      setError('');
    }

    if (githubError || githubOk) {
      params.delete('github_error');
      params.delete('github');
      const qs = params.toString();
      window.history.replaceState(
        null,
        '',
        window.location.pathname + (qs ? `?${qs}` : '') + window.location.hash,
      );
    }

    return () => { active = false; };
  }, []);

  async function handleSubmit() {
    if (!email.trim() || !password) {
      setError('Email aur password dono daalein.');
      return;
    }
    // 2FA on hai toh authenticator code (ya recovery code) zaroori hai.
    if (totpEnabled && !useRecovery && !/^\d{6}$/.test(totp.trim())) {
      setError('Authenticator app ka 6-digit code daalein.');
      return;
    }
    if (totpEnabled && useRecovery && !recoveryCode.trim()) {
      setError('Emergency recovery code daalein.');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const res = await apiLogin(
        email.trim(),
        password,
        remember,
        totpEnabled ? (useRecovery ? { recoveryCode } : { totp }) : {},
      );
      if (res.success && res.data?.csrfToken) {
        // Session HttpOnly cookie me hai; yahan sirf non-sensitive email hint
        // aur CSRF token (API helper ke memory me) set hota hai.
        setAdminSession(res.data.email);
        onSuccess();
      } else {
        // Config fetch fail hua ho tab bhi server batata hai ki 2FA chahiye —
        // tab code field turant dikha do.
        if (res.totpRequired) {
          setTotpEnabled(true);
          setError(res.error ?? 'Authenticator app ka 6-digit code daalein.');
        } else {
          setError(res.error ?? 'Login failed. Email/password check karein.');
        }
      }
    } catch {
      setError('Server se connect nahi ho paya. Internet/server check karein.');
    } finally {
      setLoading(false);
    }
  }

  return (
    // Mobile par top-align + scroll zaroori hai, warna mobile keyboard khulte
    // hi login card screen se bahar chala jata tha aur button daba nahi hota tha.
    <div className="min-h-[100dvh] bg-slate-950 flex items-start sm:items-center justify-center p-4 sm:p-6 relative overflow-x-hidden overflow-y-auto">
      <div className="pointer-events-none absolute -top-24 -left-24 w-96 h-96 rounded-full bg-primary/20 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-24 -right-24 w-96 h-96 rounded-full bg-secondary/20 blur-3xl" />

      <div className="relative w-full max-w-md my-auto">
        <div className="bg-white rounded-2xl shadow-2xl overflow-hidden border border-white/10">
          <div className="bg-primary px-6 py-6 sm:px-8 sm:py-8 text-center">
            <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-secondary text-primary mb-4">
              <GraduationCap className="w-8 h-8" />
            </div>
            <h1 className="text-2xl font-serif font-bold text-white">BVPS Admin Portal</h1>
            <p className="text-primary-foreground/70 text-xs mt-1">Bal Vikas Public School, Kalayat</p>
          </div>

          <div className="p-5 sm:p-8 space-y-5">
            {error && (
              <div className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-xl px-4 py-3">
                {error}
              </div>
            )}

            {githubEnabled && (
              <>
                <a
                  href={adminGithubLoginUrl()}
                  className="w-full inline-flex items-center justify-center gap-2 bg-slate-900 text-white font-bold rounded-xl h-12 text-sm hover:bg-slate-800 transition-colors"
                >
                  <Github className="w-4 h-4" /> Continue with GitHub
                </a>
                <div className="flex items-center gap-3" aria-hidden="true">
                  <div className="h-px flex-1 bg-border" />
                  <span className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
                    or email &amp; password
                  </span>
                  <div className="h-px flex-1 bg-border" />
                </div>
              </>
            )}

            <div>
              <label className="block text-xs font-bold uppercase tracking-widest text-muted-foreground mb-2">Email / Gmail</label>
              <div className="relative">
                <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                <input
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') handleSubmit(); }}
                  placeholder="admin email id"
                  className="w-full border-2 border-primary/30 focus:border-primary rounded-xl pl-10 pr-4 py-3.5 sm:py-3 text-base sm:text-sm text-black bg-white outline-none"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold uppercase tracking-widest text-muted-foreground mb-2">Password</label>
              <div className="relative">
                <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                <input
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') handleSubmit(); }}
                  placeholder="••••••••"
                  className="w-full border-2 border-primary/30 focus:border-primary rounded-xl pl-10 pr-4 py-3.5 sm:py-3 text-base sm:text-sm text-black bg-white outline-none"
                />
              </div>
            </div>

            {totpMisconfigured && (
              <div className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 leading-relaxed">
                Two-factor authentication server par galat set hai. Owner ko <code className="font-mono text-xs">ADMIN_TOTP_SECRET</code> check karna hoga; tab tak email/password login try karein.
              </div>
            )}

            {totpEnabled && (
              <div>
                <div className="flex items-center justify-between gap-2 mb-2">
                  <label className="block text-xs font-bold uppercase tracking-widest text-muted-foreground">
                    {useRecovery ? 'Recovery code' : 'Authenticator code'}
                  </label>
                  <button
                    type="button"
                    onClick={() => { setUseRecovery(v => !v); setError(''); }}
                    className="text-[11px] font-bold text-primary hover:underline shrink-0"
                  >
                    {useRecovery ? 'Code use karein' : 'Recovery code'}
                  </button>
                </div>
                {useRecovery ? (
                  <div className="relative">
                    <KeyRound className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                    <input
                      type="text"
                      autoComplete="one-time-code"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      value={recoveryCode}
                      onChange={e => setRecoveryCode(e.target.value)}
                      onKeyDown={e => { if (e.key === 'Enter') handleSubmit(); }}
                      placeholder="emergency recovery code"
                      className="w-full border-2 border-primary/30 focus:border-primary rounded-xl pl-10 pr-4 py-3.5 sm:py-3 text-base sm:text-sm text-black bg-white outline-none"
                    />
                  </div>
                ) : (
                  <div className="relative">
                    <KeyRound className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                    <input
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={6}
                      value={totp}
                      onChange={e => setTotp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      onKeyDown={e => { if (e.key === 'Enter') handleSubmit(); }}
                      placeholder="123456"
                      className="w-full border-2 border-primary/30 focus:border-primary rounded-xl pl-10 pr-4 py-3.5 sm:py-3 text-base sm:text-sm tracking-[0.4em] font-mono text-black bg-white outline-none"
                    />
                  </div>
                )}
                <p className="text-[11px] text-muted-foreground mt-1.5 leading-relaxed">
                  Google Authenticator / Authy me dikhne wala {useRecovery ? 'emergency code' : '6-digit code'}.
                </p>
              </div>
            )}

            <div>
              <label className="flex items-start gap-3 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={remember}
                  onChange={e => setRemember(e.target.checked)}
                  className="mt-1 h-4 w-4 shrink-0 accent-primary"
                />
                <span className="min-w-0">
                  <span className="block text-sm font-bold text-slate-900">Remember this device</span>
                  <span className="block text-xs text-muted-foreground mt-0.5 leading-relaxed">
                    Login 30 din tak rahega. Sirf personal phone ya laptop par isse select karein.
                  </span>
                </span>
              </label>
            </div>

            <button
              onClick={handleSubmit}
              disabled={loading}
              className="w-full inline-flex items-center justify-center gap-2 bg-primary text-white font-bold rounded-xl h-12 text-sm hover:bg-primary/90 disabled:opacity-60 transition-colors"
            >
              {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Lock className="w-4 h-4" />}
              {loading ? 'Logging in…' : 'Login to Admin Portal'}
            </button>

            <p className="text-xs text-muted-foreground text-center leading-relaxed inline-flex items-center justify-center gap-1.5 w-full">
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
              Sirf school owner ke liye.{' '}
              {githubEnabled
                ? 'GitHub ya email/password se login karein.'
                : totpEnabled
                  ? 'Email/password + authenticator code se login karein.'
                  : 'Email/password se login karein.'}
            </p>

            <Link
              href="/"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary hover:text-primary/80 transition-colors mx-auto"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Back to School Website
            </Link>
          </div>
        </div>

        <p className="text-center text-slate-500 text-[11px] mt-4">
          Secure admin access · © {new Date().getFullYear()} BVPS
        </p>
      </div>
    </div>
  );
}
