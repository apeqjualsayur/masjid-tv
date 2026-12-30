// Anything that looks like a key, token, JWT or password is replaced before text leaves the page
// (admin console logs, Sentry events). Shared by src/admin/log.ts and src/lib/monitoring.ts.

const PATTERNS: [RegExp, string][] = [
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, "[jwt]"], // access/refresh tokens, legacy keys
  [/\bsb_(secret|publishable)_[A-Za-z0-9_-]{8,}/g, "[supabase-key]"],
  [/\bsbp_[A-Za-z0-9]{16,}/g, "[access-token]"],
  [/\bre_[A-Za-z0-9_]{16,}/g, "[resend-key]"],
  [/(Bearer\s+)[A-Za-z0-9._~+/-]+=*/gi, "$1[token]"],
  [/((?:access|refresh)_token|apikey|api_key|password|secret|token_hash)(["']?\s*[:=]\s*["']?)[^\s"'&,}]+/gi, "$1$2[redacted]"],
  [/([?&]code=)[^&\s]+/g, "$1[redacted]"], // OAuth / PKCE code in a URL
  [/(postgres(?:ql)?:\/\/[^:\s/]+:)[^@\s]+@/gi, "$1[redacted]@"],
];

export function redact(text: string): string {
  return PATTERNS.reduce((t, [re, to]) => t.replace(re, to), text);
}
