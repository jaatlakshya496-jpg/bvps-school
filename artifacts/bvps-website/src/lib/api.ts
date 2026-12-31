const configuredApiBase =
  (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/+$/, '') ?? '';
// Production requests stay on the website origin and are proxied by Vercel to
// Render. This keeps the HttpOnly admin cookie first-party in browsers that
// block third-party cookies.
const API_BASE_URL = import.meta.env.PROD ? '' : configuredApiBase;

/**
 * Admin auth ab HttpOnly cookie se hoti hai. Browser JavaScript kabhi
 * ADMIN_SECRET ya session token nahi dekhta — sirf CSRF token memory me rakhta
 * hai (page reload par `/api/admin/status` se dobara mil jaata hai).
 *
 * CSRF token ko localStorage me nahi rakhte: wo sirf is tab ke requests ke
 * liye chahiye aur XSS ki soorat me bhi session cookie HttpOnly hi rehti hai.
 */
let csrfToken = '';

export function setCsrfToken(token: string | null | undefined) {
  csrfToken = typeof token === 'string' ? token : '';
}

export function getCsrfToken(): string {
  return csrfToken;
}

/**
 * Form submissions ke liye client-side idempotency key generator. Retry /
 * double-click par wahi key bhejne se DB me duplicate row na bane (unique index
 * + onConflictDoNothing). `crypto.randomUUID()` ka fallback bhi rakha hai taaki
 * sab browsers me kaam kare.
 */
export function generateSubmissionKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `bvps-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export type ApiError = {
  status: number;
  error: string;
  [key: string]: unknown;
};

function normalizeErrorMessage(json: unknown): string {
  if (!json || typeof json !== 'object') return '';
  const body = json as { error?: unknown; message?: unknown };
  // Zod validation errors `error: [{ code, path, message }]` array me aate hain.
  if (Array.isArray(body.error)) {
    const first = body.error[0] as { message?: string; path?: unknown[] } | undefined;
    if (first?.message) {
      const field = Array.isArray(first.path) && first.path.length ? `${first.path[0]}: ` : '';
      return `${field}${first.message}`;
    }
  }
  if (typeof body.error === 'string' && body.error.trim()) return body.error;
  if (typeof body.message === 'string' && body.message.trim()) return body.message;
  return '';
}

/**
 * Request timeout: Render free service cold start par 30–60s le sakta hai aur
 * network kabhi-kabhi hang ho jata hai. Timeout ke bina form ka spinner hamesha
 * ghoomta rehta hai. 30s ke baad abort kar ke clear error dikhate hain.
 */
const REQUEST_TIMEOUT_MS = 30_000;

async function request<T>(url: string, init: RequestInit): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(url, { ...init, credentials: 'include', signal: controller.signal });
  } catch (err) {
    const aborted = (err as { name?: string } | undefined)?.name === 'AbortError';
    throw {
      status: 0,
      error: aborted
        ? 'Server ne jawab dene me bahut der laga di. Internet check karein aur dobara koshish karein.'
        : 'Server se connect nahi ho paya. Internet check karein aur dobara koshish karein.',
    } satisfies ApiError;
  } finally {
    clearTimeout(timer);
  }

  const json = await res.json().catch(() => null);

  if (!res.ok) {
    // ⚠️ Spread ka order important hai: server ka raw body PEHLE, phir
    // normalized `status`/`error`. Pehle `error` set ho kar baad me raw body
    // spread hoti thi, jisse Zod ka `error` array (objects) `err.error` me
    // chala jata tha. Forms usay seedha JSX me render karte the →
    // "Objects are not valid as a React child" → poora app blank.
    const body = json && typeof json === 'object' ? (json as Record<string, unknown>) : {};
    throw {
      ...body,
      status: res.status,
      error: normalizeErrorMessage(json) || `Request failed (${res.status}). Please try again.`,
    } satisfies ApiError;
  }

  if (json === null) {
    throw { status: res.status, error: 'Server returned an empty response. Please try again.' } satisfies ApiError;
  }

  return json as T;
}

function authHeaders(): Record<string, string> {
  return csrfToken ? { 'x-csrf-token': csrfToken } : {};
}

export async function apiPost<T = { success: boolean; message?: string; whatsappUrl?: string }>(
  path: string,
  body: unknown,
): Promise<T> {
  return request<T>(`${API_BASE_URL}/api${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export async function apiGet<T>(path: string): Promise<T> {
  return request<T>(`${API_BASE_URL}/api${path}`, { method: 'GET' });
}

/**
 * Admin GET — authorization sirf HttpOnly session cookie se hoti hai.
 * Browser me koi admin secret/passcode store nahi hota.
 */
export async function apiGetAdmin<T>(path: string): Promise<T> {
  return request<T>(`${API_BASE_URL}/api${path}`, { method: 'GET' });
}

export async function apiSend<T>(
  method: 'PUT' | 'POST' | 'DELETE',
  path: string,
  body: unknown,
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...authHeaders(),
  };
  return request<T>(`${API_BASE_URL}/api${path}`, {
    method,
    headers,
    body: method === 'DELETE' ? undefined : JSON.stringify(body),
  });
}

export type AdminSessionInfo = {
  email: string;
  csrfToken?: string | null;
  expiresAt?: string | null;
  mode?: string;
};

export async function apiAdminStatus(): Promise<AdminSessionInfo> {
  const res = await apiGetAdmin<{ success: boolean; data?: AdminSessionInfo }>('/admin/status');
  return res?.data ?? { email: '' };
}

export type AdminPublicConfig = {
  githubEnabled: boolean;
  /** Server par ADMIN_TOTP_SECRET set hai — login me authenticator code chahiye. */
  totpEnabled: boolean;
  /** Secret set hai par valid base32 nahi — 2FA fail-closed rehta hai. */
  totpMisconfigured: boolean;
};

/** Public admin config — GitHub button / 2FA field dikhana hai ya nahi. */
export async function apiAdminConfig(): Promise<AdminPublicConfig> {
  try {
    const res = await apiGet<{ success?: boolean; data?: Partial<AdminPublicConfig> }>('/admin/config');
    return {
      githubEnabled: Boolean(res?.data?.githubEnabled),
      totpEnabled: Boolean(res?.data?.totpEnabled),
      totpMisconfigured: Boolean(res?.data?.totpMisconfigured),
    };
  } catch {
    // Config fail ho toh email/password login hamesha available rahe.
    return { githubEnabled: false, totpEnabled: false, totpMisconfigured: false };
  }
}

/**
 * GitHub OAuth ke liye full-page redirect URL. Ise `fetch` na karo — browser
 * GitHub par jata hai aur callback par HttpOnly session cookie set hoti hai.
 */
export function adminGithubLoginUrl(): string {
  return `${API_BASE_URL}/api/admin/github/start`;
}

/** DB health check — admin portal ka "database down" banner. */
export async function apiDbHealth(): Promise<boolean> {
  try {
    const res = await apiGet<{ status?: string; database?: string }>('/health/db');
    return res?.database === 'ok';
  } catch {
    return false;
  }
}

/** Optional second factor: authenticator app ka 6-digit code ya emergency recovery code. */
export type LoginSecondFactor = { totp?: string; recoveryCode?: string };

export async function apiLogin(
  email: string,
  password: string,
  remember = false,
  secondFactor: LoginSecondFactor = {},
): Promise<{
  success: boolean;
  data?: AdminSessionInfo;
  error?: string;
  status?: number;
  /** Server ne 2FA code maanga (missing/galat tha). */
  totpRequired?: boolean;
}> {
  try {
    const body: Record<string, unknown> = { email, password, remember };
    if (secondFactor.totp?.trim()) body.totp = secondFactor.totp.trim();
    if (secondFactor.recoveryCode?.trim()) body.recoveryCode = secondFactor.recoveryCode.trim();

    const json = await request<{
      success: boolean;
      data?: AdminSessionInfo;
      error?: string;
      totpRequired?: boolean;
    }>(`${API_BASE_URL}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (json?.success && json.data?.csrfToken) setCsrfToken(json.data.csrfToken);
    return json;
  } catch (err) {
    const apiErr = err as ApiError & { totpRequired?: boolean };
    return {
      success: false,
      error: apiErr?.error ?? 'Login failed',
      status: apiErr?.status,
      totpRequired: Boolean(apiErr?.totpRequired),
    };
  }
}

/**
 * Hidden Sitemap owner-access gate. Passcode server par scrypt hash se verify
 * hota hai; success par wahi HttpOnly session cookie milti hai jo admin portal
 * ke liye chahiye. Passcode browser me kahin save nahi hota.
 */
export async function apiPasscodeLogin(passcode: string): Promise<{
  success: boolean;
  data?: AdminSessionInfo;
  error?: string;
  status?: number;
}> {
  try {
    const json = await request<{
      success: boolean;
      data?: AdminSessionInfo;
      error?: string;
    }>(`${API_BASE_URL}/api/admin/passcode-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passcode }),
    });
    if (json?.success && json.data?.csrfToken) setCsrfToken(json.data.csrfToken);
    return json;
  } catch (err) {
    const apiErr = err as ApiError;
    return {
      success: false,
      error: apiErr?.error ?? 'Passcode verification failed',
      status: apiErr?.status,
    };
  }
}

export async function apiLogout(): Promise<void> {
  try {
    await request<{ success: boolean }>(`${API_BASE_URL}/api/admin/logout`, {
      method: 'POST',
      headers: authHeaders(),
    });
  } catch {
    // Network down ho toh bhi local state clear hoti hai; cookie agle login par
    // overwrite ho jayegi. Server-side revoke best-effort hai.
  } finally {
    setCsrfToken('');
  }
}

export function isAuthError(err: unknown): boolean {
  const status = (err as ApiError | undefined)?.status;
  return status === 401 || status === 403;
}

/**
 * Kisi bhi error shape se ek **plain string** nikalta hai. Forms me hamesha
 * yahi use karo — kabhi `err.error` seedha JSX me mat render karo, kyunki
 * validation errors array/object ho sakte hain aur React poora app crash kar
 * deta hai (blank white page).
 */
export function extractApiError(err: unknown): string {
  if (typeof err === 'string' && err.trim()) return err;
  if (err instanceof Error) {
    const apiErr = err as Error & { error?: unknown };
    if (typeof apiErr.error === 'string' && apiErr.error.trim()) return apiErr.error;
    if (err.message.trim()) return err.message;
  }
  const e = err as { error?: unknown; message?: unknown } | null | undefined;
  if (Array.isArray(e?.error)) {
    const first = e.error[0] as { message?: string; path?: unknown[] } | undefined;
    if (first?.message) {
      const field = Array.isArray(first.path) && first.path.length ? `${first.path[0]}: ` : '';
      return `${field}${first.message}`;
    }
  }
  if (typeof e?.error === 'string' && e.error.trim()) return e.error;
  if (typeof e?.message === 'string' && e.message.trim()) return e.message;
  return 'Something went wrong. Please try again.';
}
