/**
 * GitHub OAuth callback error codes -> friendly Hinglish/English messages.
 * Backend error par `/?github_error=<code>` par redirect karta hai.
 * (Admin login page khud production me accessible nahi hai — ye message
 * sirf failed GitHub login ke baad home par ek temporary notice ke roop me
 * dikhta hai.)
 */
export const GITHUB_ERROR_MESSAGES: Record<string, string> = {
  github_not_configured: 'GitHub login abhi server par set nahi hai.',
  github_allowlist_missing: 'GitHub login ke liye koi owner account allow nahi hai.',
  not_owner: 'Yeh GitHub account owner ke roop me registered nahi hai.',
  state_mismatch: 'GitHub login verify nahi ho paya (security check). Dobara koshish karein.',
  missing_code: 'GitHub ne login complete nahi kiya. Dobara koshish karein.',
  token_exchange_failed: 'GitHub se connection fail ho gaya. Thodi der baad dobara koshish karein.',
  github_user_failed: 'GitHub profile read nahi ho payi. Dobara koshish karein.',
  session_failed: 'Login session ban nahi paya. Server configuration check karein.',
  oauth_failed: 'GitHub login me technical dikkat aayi. Dobara koshish karein.',
};

export function githubErrorMessage(code: string): string {
  return GITHUB_ERROR_MESSAGES[code] ?? 'GitHub login verify nahi ho paya. Dobara koshish karein.';
}
