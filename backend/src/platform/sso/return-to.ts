/**
 * Only same-origin relative paths may be used as a post-login destination, so
 * the SSO flow can never become an open redirect.
 */
export function safeReturnTo(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 512) return '/';
  if (!value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return '/';
  // Control characters (incl. CR/LF) are never valid in a path we redirect to.
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return '/';
  }
  if (value.startsWith('/api/')) return '/';
  return value;
}
