#!/bin/sh
# Runs before Nginx starts (nginx image /docker-entrypoint.d hook).
# 1. Builds the page Content-Security-Policy from the suite origins (same policy
#    as buildAppContentSecurityPolicy in the backend: allow the suite frame and Bubble).
# 2. Writes /suite-bubble.js, which loads the suite's bubble-loader.js on every page
#    (or does nothing when no Bubble address is configured).
set -eu

origin_of() {
  # scheme://host[:port] of a URL, or nothing.
  printf '%s' "$1" | sed -n 's#^\(https\{0,1\}://[^/]*\).*#\1#p'
}

bubble="$(origin_of "${SUITE_BUBBLE_ORIGIN:-}")"
frames=""
for o in $(printf '%s' "${SUITE_FRAME_ORIGINS:-}" | tr ',' ' '); do
  f="$(origin_of "$o")"
  [ -n "$f" ] && frames="$frames $f"
done

csp="default-src 'self'; script-src 'self'${bubble:+ $bubble}; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:${bubble:+ $bubble}; font-src 'self' data:; connect-src 'self'${bubble:+ $bubble}; frame-src ${bubble:-'none'}; frame-ancestors 'self'$frames; object-src 'none'; base-uri 'self'; form-action 'self'; upgrade-insecure-requests"
export APP_CSP="$csp"

# Render the server config with the final values (only these two variables are substituted).
envsubst '${BACKEND_UPSTREAM} ${APP_CSP}' < /etc/nginx/correm/default.conf.template > /etc/nginx/conf.d/default.conf

loader="${SUITE_BUBBLE_LOADER_URL:-}"
if [ -z "$loader" ] && [ -n "$bubble" ]; then loader="$bubble/bubble-loader.js"; fi
if [ -n "$loader" ]; then
  case "$loader" in
    https://*) ;;
    *) echo "SUITE_BUBBLE_LOADER_URL must be an https URL" >&2; exit 1 ;;
  esac
  cat > /usr/share/nginx/html/suite-bubble.js <<EOF
/* Loads the Correm Suite support assistant (Bubble) on every page. */
(function () {
  var s = document.createElement('script');
  s.src = '$loader';
  s.async = true;
  document.head.appendChild(s);
})();
EOF
else
  printf '/* Bubble is not configured for this environment. */\n' > /usr/share/nginx/html/suite-bubble.js
fi
echo "suite-bubble: CSP and Bubble loader written"
