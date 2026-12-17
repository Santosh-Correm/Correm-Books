import { createHash, randomBytes } from 'node:crypto';
import { createReadStream, type ReadStream } from 'node:fs';
import { mkdir, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Logger } from '../../../common/logging/logger.js';
import { businessRule, notFound } from '../../../common/errors/app-error.js';
import type { ServiceContext, TxContext } from '../../../common/http/context.js';
import { organisationFilesDir } from '../../../common/storage/org-files.js';
import { afterCommit, inTransaction } from '../../../database/transaction-manager.js';
import { emitEvent } from '../../../events/outbox/outbox.repository.js';
import type { Attachment, AttachmentEntity } from '../../../generated/tenant/client.js';
import type { RecordKind } from '../../shared/record-lifecycle.js';
import { auditService } from '../../security/index.js';
import { detectFileType, safeFileName } from '../domain/file-type.js';
import { DocumentEvents } from '../events/documents.events.js';
import { AttachmentRepository } from '../repositories/attachment.repository.js';
import { ATTACHMENT_TARGETS } from './attachment-targets.js';

/** At most this many files per record. */
export const MAX_ATTACHMENTS_PER_RECORD = 10;

const STORED_NAME_RE = /^[0-9a-f]{32}$/;

export interface AttachmentStorageOptions {
  dataDir: string;
  maxBytes: number;
  logger?: Pick<Logger, 'warn'>;
}

/**
 * Module 16 — attachments. Files live in the organisation's own folder
 * (`<DATA_DIR>/orgs/<organisation id>/attachments/`) under a random name with
 * no extension; their type is taken from the bytes; they are served only to a
 * signed-in member of the organisation allowed to see the record. Deleting the
 * organisation deletes the folder.
 *
 * Order of work: the file is written first (new random name, never
 * overwriting), then the metadata row in a transaction; if the transaction
 * fails the file is removed again. Files are deleted only after the row's
 * deletion has committed. A crash in between leaves an orphan file, never a
 * row without its file.
 *
 * Every change to one record's attachments (upload, removal, the record's
 * deletion) takes the same transaction-scoped advisory lock, so the
 * per-record limit holds and an upload cannot attach a file to a record being
 * deleted.
 */
export class AttachmentService {
  private opts: AttachmentStorageOptions = { dataDir: '.local/data', maxBytes: 10 * 1024 * 1024 };

  constructor(private readonly repo = new AttachmentRepository()) {}

  configure(opts: AttachmentStorageOptions): void {
    this.opts = opts;
  }

  get maxBytes(): number {
    return this.opts.maxBytes;
  }

  /** Throws 404 unless the record exists in this organisation. */
  async requireTarget(ctx: Pick<TxContext, 'db' | 'organisationId'>, entityType: AttachmentEntity, entityId: string): Promise<void> {
    const target = ATTACHMENT_TARGETS[entityType];
    if (!(await target.exists(ctx.db, ctx.organisationId, entityId))) throw notFound(target.label);
  }

  async add(ctx: ServiceContext, input: { entityType: AttachmentEntity; entityId: string; fileName: string; content: Buffer }): Promise<Attachment> {
    const { content } = input;
    if (content.length === 0) throw businessRule('file_empty', 'The file is empty.');
    if (content.length > this.opts.maxBytes) throw businessRule('file_too_large', `Files can be at most ${String(Math.floor(this.opts.maxBytes / (1024 * 1024)))} MB.`);
    const type = detectFileType(content, input.fileName);
    if (!type) throw businessRule('file_type_not_allowed', 'Only PDF, PNG, JPEG, WebP, Excel (.xlsx), Word (.docx), CSV and plain-text files can be attached.');
    await this.requireTarget(ctx, input.entityType, input.entityId);

    const sha256 = createHash('sha256').update(content).digest('hex');
    const storedName = randomBytes(16).toString('hex');
    const file = await this.pathOf(ctx.organisationId, storedName, true);
    await writeFile(file, content, { flag: 'wx', mode: 0o640 });
    try {
      return await inTransaction(ctx.db, async (tx) => {
        const txc = { ...ctx, db: tx };
        await this.lockTarget(txc, input.entityType, input.entityId);
        await this.requireTarget(txc, input.entityType, input.entityId); // again under the lock: the record may have been deleted meanwhile
        const existing = await this.repo.listFor(tx, ctx.organisationId, input.entityType, input.entityId);
        if (existing.length >= MAX_ATTACHMENTS_PER_RECORD) throw businessRule('attachment_limit', `A record can have at most ${String(MAX_ATTACHMENTS_PER_RECORD)} attachments.`);
        if (existing.some((a) => a.sha256 === sha256)) throw businessRule('attachment_duplicate', 'This file is already attached to the record.');
        const a = await this.repo.create(tx, {
          organisationId: ctx.organisationId,
          entityType: input.entityType,
          entityId: input.entityId,
          fileName: safeFileName(input.fileName, type),
          storedName,
          contentType: type.mime,
          sizeBytes: content.length,
          sha256,
          uploadedBy: ctx.actor.userId ?? ctx.actor.type,
        });
        await auditService.record(tx, ctx.organisationId, ctx.actor, {
          action: 'attachment.added',
          entityType: input.entityType,
          entityId: input.entityId,
          metadata: { attachmentId: a.id, fileName: a.fileName, contentType: a.contentType, sizeBytes: a.sizeBytes, sha256 },
        });
        await this.emit(txc, DocumentEvents.attachmentAdded.eventType, a);
        return a;
      });
    } catch (err) {
      await this.removeFile(file);
      throw err;
    }
  }

  list(ctx: Pick<TxContext, 'db' | 'organisationId'>, entityType: AttachmentEntity, entityId: string): Promise<Attachment[]> {
    return this.repo.listFor(ctx.db, ctx.organisationId, entityType, entityId);
  }

  async get(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string): Promise<Attachment> {
    const a = await this.repo.find(ctx.db, ctx.organisationId, id);
    if (!a) throw notFound('Attachment');
    return a;
  }

  /**
   * The file's bytes as a stream, with its size on disk (the caller has
   * checked the record permission). A row whose file is missing is reported
   * (it should never happen) and answered with 404, not a server error.
   */
  async open(ctx: Pick<TxContext, 'organisationId'>, a: Attachment): Promise<{ stream: ReadStream; size: number }> {
    const file = await this.pathOf(ctx.organisationId, a.storedName, false);
    let size: number;
    try {
      size = (await stat(file)).size;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
      this.opts.logger?.warn({ attachmentId: a.id, organisationId: ctx.organisationId }, 'attachment file is missing from storage');
      throw notFound('Attachment file');
    }
    return { stream: createReadStream(file), size };
  }

  async remove(ctx: ServiceContext, id: string): Promise<void> {
    await inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const a = await this.get(txc, id);
      await this.lockTarget(txc, a.entityType, a.entityId);
      if ((await this.repo.delete(tx, ctx.organisationId, id)) === 0) throw notFound('Attachment');
      await this.recordRemoval(txc, a, 'removed');
    });
  }

  /**
   * Record-deletion hook (registered with recordLifecycle): removes the
   * deleted record's attachments in the deleting transaction, and their files
   * once it commits.
   */
  async removeAllFor(ctx: TxContext, kind: RecordKind, entityId: string): Promise<void> {
    const entityType: AttachmentEntity = kind;
    await this.lockTarget(ctx, entityType, entityId);
    for (const a of await this.repo.listFor(ctx.db, ctx.organisationId, entityType, entityId)) {
      if ((await this.repo.delete(ctx.db, ctx.organisationId, a.id)) === 0) continue;
      await this.recordRemoval(ctx, a, 'record_deleted');
    }
  }

  // ---- internals ----------------------------------------------------------------

  /** Audit, event and (after commit) file deletion for one removed attachment row. */
  private async recordRemoval(ctx: TxContext, a: Attachment, reason: 'removed' | 'record_deleted'): Promise<void> {
    await auditService.record(ctx.db, ctx.organisationId, ctx.actor, {
      action: 'attachment.removed',
      entityType: a.entityType,
      entityId: a.entityId,
      metadata: { attachmentId: a.id, fileName: a.fileName, sha256: a.sha256, reason },
    });
    await this.emit(ctx, DocumentEvents.attachmentRemoved.eventType, a);
    const file = await this.pathOf(ctx.organisationId, a.storedName, false);
    afterCommit(ctx.db, () => this.removeFile(file));
  }

  /** Serialises uploads to one record so the per-record limit and duplicate check hold. */
  private async lockTarget(ctx: Pick<TxContext, 'db' | 'organisationId'>, entityType: AttachmentEntity, entityId: string): Promise<void> {
    await ctx.db.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`attachments:${String(ctx.organisationId)}:${entityType}:${entityId}`}))`;
  }

  private async pathOf(organisationId: number, storedName: string, create: boolean): Promise<string> {
    if (!STORED_NAME_RE.test(storedName)) throw new Error('invalid stored attachment name');
    const dir = path.join(organisationFilesDir(this.opts.dataDir, organisationId), 'attachments');
    if (create) await mkdir(dir, { recursive: true, mode: 0o750 });
    return path.join(dir, storedName);
  }

  private async removeFile(file: string): Promise<void> {
    try {
      await unlink(file);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') this.opts.logger?.warn({ err, file: path.basename(file) }, 'could not remove attachment file; it is now an orphan');
    }
  }

  private async emit(ctx: TxContext, eventType: string, a: Attachment): Promise<void> {
    await emitEvent(ctx.db, ctx.organisationId, {
      eventType,
      aggregateType: 'attachment',
      aggregateId: a.id,
      idempotencyKey: `attachment:${a.id}:${eventType}`,
      correlationId: ctx.actor.requestId,
      payload: { attachmentId: a.id, entityType: a.entityType, entityId: a.entityId, fileName: a.fileName, contentType: a.contentType, sizeBytes: a.sizeBytes },
    });
  }
}

export const attachmentService = new AttachmentService();
