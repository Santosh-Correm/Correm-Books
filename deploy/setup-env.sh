#!/usr/bin/env bash
# Creates the CORREM BOOKS env files on the server (suite rule):
#  - makes random secrets HERE, on the server (database, Redis, field encryption key);
#  - reads the suite app secret from the platform's secret file;
#  - copies SMTP_* settings from an existing app's env file (optional);
#  - never overwrites an env file that already exists;
#  - never prints a secret.
#
# Usage (as the deploy user, from the repository root):
#   APP_DOMAIN=books.example.com \
#   SUITE_URL=https://suite.example.com \
#   SUITE_SECRET_FILE=/path/given/by/the/platform/correm-books.secret \
#   FRONTEND_PORT=<owner> GATEWAY_PORT=<owner> APP_SUBNET=10.210.x.0/24 \
#   [SMTP_FROM_ENV=/path/to/other-app/backend.env] \
#   [SUITE_ISSUER=...] [SUITE_BUBBLE_ORIGIN=https://bubble.example.com] \
#   deploy/setup-env.sh
set -euo pipefail
umask 077

here="$(cd "$(dirname "$0")" && pwd)"
envdir="$here/env"
datadir="/var/data/correm-books"

need() { if [ -z "${!1:-}" ]; then echo "setup-env: $1 is required" >&2; exit 2; fi; }
for v in APP_DOMAIN SUITE_URL SUITE_SECRET_FILE FRONTEND_PORT GATEWAY_PORT APP_SUBNET; do need "$v"; done
case "$APP_DOMAIN" in *[!a-z0-9.-]*) echo "setup-env: APP_DOMAIN must be a host name" >&2; exit 2;; esac
case "$SUITE_URL" in https://*) ;; *) echo "setup-env: SUITE_URL must use https" >&2; exit 2;; esac
[ -r "$SUITE_SECRET_FILE" ] || { echo "setup-env: cannot read SUITE_SECRET_FILE" >&2; exit 2; }

rand_hex() { openssl rand -hex "$1"; }
rand_b64() { openssl rand -base64 "$1" | tr -d '\n'; }

# Writes a file only if it does not exist yet; content comes from stdin.
create() {
  local file="$1"
  if [ -e "$file" ]; then
    echo "setup-env: $(basename "$file") exists, left unchanged"
    cat > /dev/null
    return
  fi
  cat > "$file"
  chmod 600 "$file"
  echo "setup-env: created $(basename "$file")"
}

mkdir -p "$envdir"
chmod 700 "$envdir"

# Data folders, owned by uid/gid 1000 (picked up by the nightly backup).
for d in postgres redis files db-dumps; do
  sudo mkdir -p "$datadir/$d"
done
sudo chown -R 1000:1000 "$datadir"
sudo chmod 750 "$datadir"

suite_secret="$(tr -d '\r\n' < "$SUITE_SECRET_FILE")"
if [ "${#suite_secret}" -lt 32 ]; then echo "setup-env: the suite secret is shorter than 32 characters" >&2; exit 2; fi

# Reuse existing passwords when their files already exist, so the URLs stay consistent.
read_var() { sed -n "s/^$2=//p" "$1" 2>/dev/null | head -n 1; }
pg_password="$(read_var "$envdir/postgres.env" POSTGRES_PASSWORD)"; pg_password="${pg_password:-$(rand_hex 24)}"
redis_password="$(read_var "$envdir/redis.env" REDIS_PASSWORD)"; redis_password="${redis_password:-$(rand_hex 24)}"

create "$envdir/compose.env" <<EOF
# Values for docker compose (--env-file). Ports and subnet are given by the owner.
FRONTEND_PORT=$FRONTEND_PORT
GATEWAY_PORT=$GATEWAY_PORT
APP_SUBNET=$APP_SUBNET
APP_VERSION=${APP_VERSION:-1.0.0}
EOF

create "$envdir/postgres.env" <<EOF
POSTGRES_USER=correm_books
POSTGRES_PASSWORD=$pg_password
POSTGRES_DB=correm_books_control
EOF

create "$envdir/redis.env" <<EOF
REDIS_PASSWORD=$redis_password
EOF

smtp_lines=""
if [ -n "${SMTP_FROM_ENV:-}" ] && [ -r "$SMTP_FROM_ENV" ]; then
  smtp_lines="$(grep -E '^SMTP_[A-Z_]+=' "$SMTP_FROM_ENV" || true)"
  echo "setup-env: copying SMTP settings from the existing app"
fi

create "$envdir/backend.env" <<EOF
NODE_ENV=production
HOST=0.0.0.0
PORT=4100
APP_BASE_URL=https://$APP_DOMAIN
# Host Nginx, then the frontend container's Nginx.
TRUST_PROXY=2
LOG_LEVEL=info
LOG_PRETTY=false

DATABASE_URL=postgresql://correm_books:$pg_password@postgres:5432/correm_books_control
TENANT_DB_PREFIX=correm_books_t_
REDIS_URL=redis://:$redis_password@redis:6379/0
REDIS_KEY_PREFIX=cb:
DATA_DIR=/var/data/correm-books

AUTH_MODE=sso
SUITE_ISSUER=${SUITE_ISSUER:-$SUITE_URL}
SUITE_SSO_AUTHORIZE_URL=${SUITE_SSO_AUTHORIZE_URL:-$SUITE_URL/sso/authorize}
SUITE_SSO_JWKS_URL=${SUITE_SSO_JWKS_URL:-$SUITE_URL/.well-known/jwks.json}
SUITE_PLATFORM_URL=$SUITE_URL
SUITE_NO_ACCESS_URL=${SUITE_NO_ACCESS_URL:-$SUITE_URL/no-access}
SUITE_LOGOUT_URL=${SUITE_LOGOUT_URL:-$SUITE_URL/logout}
SUITE_APP_SECRET=$suite_secret
SUITE_FRAME_ORIGINS=$SUITE_URL
SUITE_BUBBLE_ORIGIN=${SUITE_BUBBLE_ORIGIN:-}

DATA_ENCRYPTION_KEY=k1:$(rand_b64 32)
CORS_ALLOWED_ORIGINS=https://$APP_DOMAIN
# The company's own organisations are never used for testing.
PROTECTED_ORG_IDS=15,2
TEST_PAYMENTS_BLOCKED_ORGS=15,2
$smtp_lines
EOF

create "$envdir/frontend.env" <<EOF
SUITE_FRAME_ORIGINS=$SUITE_URL
SUITE_BUBBLE_ORIGIN=${SUITE_BUBBLE_ORIGIN:-}
SUITE_BUBBLE_LOADER_URL=${SUITE_BUBBLE_LOADER_URL:-}
EOF

unset suite_secret pg_password redis_password
echo "setup-env: done. Check the SUITE_* URLs in $envdir/backend.env against the platform's values before the first start."
