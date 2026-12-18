/** Where the browser goes when the backend says the session is missing, expired, or not allowed. */
const PUBLIC_PATHS = ['/dev/sign-in', '/auth/error', '/no-access', '/organisation-deleted'];

let redirecting = false;

export function isPublicPath(pathname: string): boolean {
  return PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

/** Full-page navigation to the backend's sign-in start (suite SSO, or the dev sign-in page in dev mode). */
export function redirectToSignIn(): void {
  if (redirecting || isPublicPath(window.location.pathname)) return;
  redirecting = true;
  const returnTo = `${window.location.pathname}${window.location.search}`;
  window.location.assign(`/api/auth/sso/start?returnTo=${encodeURIComponent(returnTo)}`);
}

export function redirectToNoAccess(noAccessUrl: string | undefined): void {
  if (redirecting) return;
  redirecting = true;
  // Only follow an absolute https URL from the backend; otherwise use the app's own page.
  if (noAccessUrl && /^https:\/\//.test(noAccessUrl)) window.location.assign(noAccessUrl);
  else window.location.assign('/no-access');
}

export function redirectToOrganisationDeleted(): void {
  if (redirecting) return;
  redirecting = true;
  window.location.assign('/organisation-deleted');
}

/** For tests. */
export function resetRedirectState(): void {
  redirecting = false;
}
