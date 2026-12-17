-- 20261217000000 tenant foundation (runs in every organisation database)
-- org_identity pins the database to exactly one organisation; every business
-- table references it, so rows for any other organisation cannot be stored.
-- Runs in one transaction: a failure leaves nothing applied (Prisma does not
-- wrap migrations itself). scripts/migrate.ts refuses migrations without it.

BEGIN;

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "actor_type" AS ENUM ('user', 'system', 'platform');

-- CreateEnum
CREATE TYPE "outbox_status" AS ENUM ('pending', 'processing', 'processed', 'failed', 'dead');

-- CreateTable
CREATE TABLE "org_identity" (
    "organisation_id" INTEGER NOT NULL,
    "platform_org_id" TEXT NOT NULL,
    "singleton" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "org_identity_pkey" PRIMARY KEY ("organisation_id")
);

-- CreateTable
CREATE TABLE "audit_log" (
    "id" UUID NOT NULL,
    "organisation_id" INTEGER NOT NULL,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actor_type" "actor_type" NOT NULL,
    "actor_user_id" TEXT,
    "actor_name" TEXT,
    "action" TEXT NOT NULL,
    "entity_type" TEXT NOT NULL,
    "entity_id" TEXT,
    "request_id" TEXT,
    "ip" TEXT,
    "changes" JSONB,
    "metadata" JSONB,

    CONSTRAINT "audit_log_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "outbox_events" (
    "id" UUID NOT NULL,
    "organisation_id" INTEGER NOT NULL,
    "event_type" TEXT NOT NULL,
    "event_version" INTEGER NOT NULL DEFAULT 1,
    "aggregate_type" TEXT NOT NULL,
    "aggregate_id" TEXT NOT NULL,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "correlation_id" TEXT,
    "causation_id" TEXT,
    "idempotency_key" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "status" "outbox_status" NOT NULL DEFAULT 'pending',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "available_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "locked_at" TIMESTAMPTZ(6),
    "locked_by" TEXT,
    "last_error" TEXT,
    "processed_at" TIMESTAMPTZ(6),

    CONSTRAINT "outbox_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "processed_events" (
    "handler" TEXT NOT NULL,
    "event_id" UUID NOT NULL,
    "organisation_id" INTEGER NOT NULL,
    "processed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "processed_events_pkey" PRIMARY KEY ("handler","event_id")
);

-- CreateTable
CREATE TABLE "idempotency_keys" (
    "organisation_id" INTEGER NOT NULL,
    "idem_key" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "operation" TEXT NOT NULL,
    "request_hash" TEXT NOT NULL,
    "response_status" INTEGER NOT NULL,
    "response_body" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "idempotency_keys_pkey" PRIMARY KEY ("organisation_id","idem_key")
);

-- CreateIndex
CREATE UNIQUE INDEX "org_identity_singleton_key" ON "org_identity"("singleton");

-- CreateIndex
CREATE INDEX "audit_log_entity_idx" ON "audit_log"("organisation_id", "entity_type", "entity_id");

-- CreateIndex
CREATE INDEX "audit_log_occurred_idx" ON "audit_log"("organisation_id", "occurred_at");

-- CreateIndex
CREATE INDEX "outbox_events_dispatch_idx" ON "outbox_events"("status", "available_at");

-- CreateIndex
CREATE INDEX "outbox_events_aggregate_idx" ON "outbox_events"("organisation_id", "aggregate_type", "aggregate_id");

-- CreateIndex
CREATE UNIQUE INDEX "outbox_events_idempotency_key" ON "outbox_events"("organisation_id", "idempotency_key");

-- CreateIndex
CREATE INDEX "idempotency_keys_expiry_idx" ON "idempotency_keys"("expires_at");

-- AddForeignKey
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_organisation_id_fkey" FOREIGN KEY ("organisation_id") REFERENCES "org_identity"("organisation_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "outbox_events" ADD CONSTRAINT "outbox_events_organisation_id_fkey" FOREIGN KEY ("organisation_id") REFERENCES "org_identity"("organisation_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "processed_events" ADD CONSTRAINT "processed_events_organisation_id_fkey" FOREIGN KEY ("organisation_id") REFERENCES "org_identity"("organisation_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "idempotency_keys" ADD CONSTRAINT "idempotency_keys_organisation_id_fkey" FOREIGN KEY ("organisation_id") REFERENCES "org_identity"("organisation_id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------
-- Hand-written additions. Prisma does not model CHECK constraints, functions
-- or triggers and leaves them untouched.
-- ---------------------------------------------------------------------------

CREATE FUNCTION cb_set_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

-- Raised for writes to append-only or immutable tables. SQLSTATE CB001 is
-- mapped by the API to 409 CONFLICT.
CREATE FUNCTION cb_forbid_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% on table % is not allowed (append-only)', TG_OP, TG_TABLE_NAME
    USING ERRCODE = 'CB001';
END;
$$;

ALTER TABLE "org_identity"
  ADD CONSTRAINT "org_identity_organisation_id_check" CHECK (organisation_id > 0),
  ADD CONSTRAINT "org_identity_platform_org_id_check" CHECK (platform_org_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  ADD CONSTRAINT "org_identity_singleton_check" CHECK (singleton);
CREATE TRIGGER org_identity_immutable BEFORE UPDATE OR DELETE ON "org_identity"
  FOR EACH ROW EXECUTE FUNCTION cb_forbid_mutation();
CREATE TRIGGER org_identity_no_truncate BEFORE TRUNCATE ON "org_identity"
  FOR EACH STATEMENT EXECUTE FUNCTION cb_forbid_mutation();

ALTER TABLE "audit_log"
  ADD CONSTRAINT "audit_log_action_check" CHECK (char_length(action) BETWEEN 1 AND 100),
  ADD CONSTRAINT "audit_log_entity_type_check" CHECK (char_length(entity_type) BETWEEN 1 AND 100);
CREATE TRIGGER audit_log_append_only BEFORE UPDATE OR DELETE ON "audit_log"
  FOR EACH ROW EXECUTE FUNCTION cb_forbid_mutation();
CREATE TRIGGER audit_log_no_truncate BEFORE TRUNCATE ON "audit_log"
  FOR EACH STATEMENT EXECUTE FUNCTION cb_forbid_mutation();

ALTER TABLE "outbox_events"
  ADD CONSTRAINT "outbox_events_attempts_check" CHECK (attempts >= 0),
  ADD CONSTRAINT "outbox_events_event_version_check" CHECK (event_version >= 1);

ALTER TABLE "idempotency_keys"
  ADD CONSTRAINT "idempotency_keys_idem_key_check" CHECK (idem_key ~ '^[A-Za-z0-9_-]{8,128}$'),
  ADD CONSTRAINT "idempotency_keys_request_hash_check" CHECK (request_hash ~ '^[0-9a-f]{64}$');

COMMIT;
