-- 20261217000000 control foundation
-- Organisation registry, platform identity map, server-side sessions, SSO and
-- signed-request replay protection, security events, deletion records.
-- The control database never stores business data.
-- Runs in one transaction: a failure leaves nothing applied (Prisma does not
-- wrap migrations itself). scripts/migrate.ts refuses migrations without it.

BEGIN;

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "organisation_status" AS ENUM ('provisioning', 'active', 'deleting', 'deleted');

-- CreateEnum
CREATE TYPE "seat_status" AS ENUM ('active', 'none');

-- CreateEnum
CREATE TYPE "auth_method" AS ENUM ('sso', 'dev');

-- CreateEnum
CREATE TYPE "event_severity" AS ENUM ('info', 'warning', 'critical');

-- CreateTable
CREATE TABLE "organisations" (
    "id" SERIAL NOT NULL,
    "platform_org_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "status" "organisation_status" NOT NULL,
    "db_name" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "provisioned_at" TIMESTAMPTZ(6),
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "organisations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "users" (
    "id" SERIAL NOT NULL,
    "platform_user_id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "display_name" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_login_at" TIMESTAMPTZ(6),

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "memberships" (
    "id" SERIAL NOT NULL,
    "user_id" INTEGER NOT NULL,
    "organisation_id" INTEGER NOT NULL,
    "suite_role" TEXT NOT NULL,
    "seat_status" "seat_status" NOT NULL,
    "checked_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "memberships_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sessions" (
    "id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "user_id" INTEGER NOT NULL,
    "organisation_id" INTEGER NOT NULL,
    "auth_method" "auth_method" NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "idle_expires_at" TIMESTAMPTZ(6) NOT NULL,
    "absolute_expires_at" TIMESTAMPTZ(6) NOT NULL,
    "revoked_at" TIMESTAMPTZ(6),
    "revoke_reason" TEXT,
    "ip" TEXT,
    "user_agent" TEXT,

    CONSTRAINT "sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sso_states" (
    "state_hash" TEXT NOT NULL,
    "nonce" TEXT NOT NULL,
    "return_to" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "consumed_at" TIMESTAMPTZ(6),

    CONSTRAINT "sso_states_pkey" PRIMARY KEY ("state_hash")
);

-- CreateTable
CREATE TABLE "used_assertions" (
    "jti" TEXT NOT NULL,
    "issuer" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "used_assertions_pkey" PRIMARY KEY ("jti")
);

-- CreateTable
CREATE TABLE "signed_request_nonces" (
    "nonce" TEXT NOT NULL,
    "app_id" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "signed_request_nonces_pkey" PRIMARY KEY ("nonce")
);

-- CreateTable
CREATE TABLE "security_events" (
    "id" BIGSERIAL NOT NULL,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "event_type" TEXT NOT NULL,
    "severity" "event_severity" NOT NULL,
    "organisation_id" INTEGER,
    "user_id" INTEGER,
    "ip" TEXT,
    "request_id" TEXT,
    "details" JSONB,

    CONSTRAINT "security_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "organisation_deletions" (
    "id" SERIAL NOT NULL,
    "organisation_id" INTEGER NOT NULL,
    "platform_org_id" TEXT NOT NULL,
    "requested_by" TEXT NOT NULL,
    "requested_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMPTZ(6),
    "summary" JSONB,

    CONSTRAINT "organisation_deletions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "organisations_platform_org_id_key" ON "organisations"("platform_org_id");

-- CreateIndex
CREATE UNIQUE INDEX "organisations_db_name_key" ON "organisations"("db_name");

-- CreateIndex
CREATE UNIQUE INDEX "users_platform_user_id_key" ON "users"("platform_user_id");

-- CreateIndex
CREATE INDEX "memberships_org_idx" ON "memberships"("organisation_id");

-- CreateIndex
CREATE UNIQUE INDEX "memberships_user_org_key" ON "memberships"("user_id", "organisation_id");

-- CreateIndex
CREATE UNIQUE INDEX "sessions_token_hash_key" ON "sessions"("token_hash");

-- CreateIndex
CREATE INDEX "sessions_user_idx" ON "sessions"("user_id");

-- CreateIndex
CREATE INDEX "sessions_org_idx" ON "sessions"("organisation_id");

-- CreateIndex
CREATE INDEX "sessions_expiry_idx" ON "sessions"("absolute_expires_at");

-- CreateIndex
CREATE INDEX "sso_states_expiry_idx" ON "sso_states"("expires_at");

-- CreateIndex
CREATE INDEX "used_assertions_expiry_idx" ON "used_assertions"("expires_at");

-- CreateIndex
CREATE INDEX "signed_request_nonces_expiry_idx" ON "signed_request_nonces"("expires_at");

-- CreateIndex
CREATE INDEX "security_events_occurred_idx" ON "security_events"("occurred_at");

-- CreateIndex
CREATE INDEX "security_events_org_idx" ON "security_events"("organisation_id");

-- CreateIndex
CREATE INDEX "security_events_type_idx" ON "security_events"("event_type", "occurred_at");

-- CreateIndex
CREATE INDEX "organisation_deletions_org_idx" ON "organisation_deletions"("organisation_id");

-- AddForeignKey
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_organisation_id_fkey" FOREIGN KEY ("organisation_id") REFERENCES "organisations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_organisation_id_fkey" FOREIGN KEY ("organisation_id") REFERENCES "organisations"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------
-- Hand-written additions. Prisma does not model CHECK constraints, functions
-- or triggers and leaves them untouched; they guard data integrity even
-- against raw SQL.
-- ---------------------------------------------------------------------------

CREATE FUNCTION cb_set_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

ALTER TABLE "organisations"
  ADD CONSTRAINT "organisations_platform_org_id_check" CHECK (platform_org_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  ADD CONSTRAINT "organisations_name_check" CHECK (char_length(name) BETWEEN 1 AND 300),
  ADD CONSTRAINT "organisations_db_name_check" CHECK (db_name ~ '^[a-z][a-z0-9_]{1,62}$'),
  ADD CONSTRAINT "organisations_deleted_at_check" CHECK (status <> 'deleted' OR deleted_at IS NOT NULL);
CREATE TRIGGER organisations_updated_at BEFORE UPDATE ON "organisations"
  FOR EACH ROW EXECUTE FUNCTION cb_set_updated_at();

ALTER TABLE "users"
  ADD CONSTRAINT "users_platform_user_id_check" CHECK (char_length(platform_user_id) BETWEEN 1 AND 128),
  ADD CONSTRAINT "users_email_check" CHECK (char_length(email) BETWEEN 3 AND 320),
  ADD CONSTRAINT "users_display_name_check" CHECK (char_length(display_name) BETWEEN 1 AND 200);
CREATE TRIGGER users_updated_at BEFORE UPDATE ON "users"
  FOR EACH ROW EXECUTE FUNCTION cb_set_updated_at();

ALTER TABLE "memberships"
  ADD CONSTRAINT "memberships_suite_role_check" CHECK (char_length(suite_role) BETWEEN 1 AND 64);
CREATE TRIGGER memberships_updated_at BEFORE UPDATE ON "memberships"
  FOR EACH ROW EXECUTE FUNCTION cb_set_updated_at();

ALTER TABLE "sessions"
  ADD CONSTRAINT "sessions_token_hash_check" CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "sessions_user_agent_check" CHECK (user_agent IS NULL OR char_length(user_agent) <= 512),
  ADD CONSTRAINT "sessions_expiry_check" CHECK (idle_expires_at <= absolute_expires_at);

ALTER TABLE "sso_states"
  ADD CONSTRAINT "sso_states_state_hash_check" CHECK (state_hash ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "sso_states_return_to_check" CHECK (return_to LIKE '/%' AND return_to NOT LIKE '//%');

ALTER TABLE "used_assertions"
  ADD CONSTRAINT "used_assertions_jti_check" CHECK (char_length(jti) BETWEEN 8 AND 200);

ALTER TABLE "signed_request_nonces"
  ADD CONSTRAINT "signed_request_nonces_nonce_check" CHECK (char_length(nonce) BETWEEN 16 AND 128);

COMMIT;
