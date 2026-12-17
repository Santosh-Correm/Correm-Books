import type { Request } from 'express';
import { contextOf } from '../../../common/http/context.js';
import type { EndpointResult } from '../../../common/http/endpoint.js';
import { tenantOf } from '../../../platform/permissions/access.middleware.js';
import type { z } from '../../../openapi/zod.js';
import type { DocumentType } from '../constants/settings.constants.js';
import { toNumberSeriesDto, toPaymentTermDto, toSettingsDto } from '../dto/settings.dto.js';
import type { SettingsService } from '../services/settings.service.js';
import type { LockDateBody, NumberSeriesBody, PaymentTermBody, PreferencesBody, SettingsUpdateInput } from '../validators/settings.schema.js';

/** HTTP layer of Module 16. */
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  async get(req: Request): Promise<EndpointResult> {
    const ctx = contextOf(req);
    return { data: toSettingsDto(await this.settings.get(ctx.db, ctx.organisationId)) };
  }

  async update(req: Request, body: SettingsUpdateInput): Promise<EndpointResult> {
    return { data: toSettingsDto(await this.settings.update(contextOf(req), body)) };
  }

  async setLockDate(req: Request, body: z.output<typeof LockDateBody>): Promise<EndpointResult> {
    return { data: toSettingsDto(await this.settings.setLockDate(contextOf(req), body.lockDate, body.reason)) };
  }

  async listSeries(req: Request): Promise<EndpointResult> {
    return { data: (await this.settings.listSeries(contextOf(req))).map(toNumberSeriesDto) };
  }

  async updateSeries(req: Request, documentType: DocumentType, body: z.output<typeof NumberSeriesBody>): Promise<EndpointResult> {
    const s = await this.settings.updateSeries(contextOf(req), documentType, body);
    return { data: s ? toNumberSeriesDto(s) : null };
  }

  async listTerms(req: Request): Promise<EndpointResult> {
    return { data: (await this.settings.listTerms(contextOf(req))).map(toPaymentTermDto) };
  }

  async createTerm(req: Request, body: z.output<typeof PaymentTermBody>): Promise<EndpointResult> {
    return { data: toPaymentTermDto(await this.settings.createTerm(contextOf(req), body.name, body.days)) };
  }

  async updateTerm(req: Request, id: string, body: z.output<typeof PaymentTermBody>): Promise<EndpointResult> {
    return { data: toPaymentTermDto(await this.settings.updateTerm(contextOf(req), id, body.name, body.days)) };
  }

  async deleteTerm(req: Request, id: string): Promise<EndpointResult> {
    await this.settings.deleteTerm(contextOf(req), id);
    return undefined;
  }

  async getPreferences(req: Request): Promise<EndpointResult> {
    return { data: await this.settings.getPreferences(contextOf(req), tenantOf(req).user.id) };
  }

  async setPreferences(req: Request, body: z.output<typeof PreferencesBody>): Promise<EndpointResult> {
    return { data: await this.settings.setPreferences(contextOf(req), tenantOf(req).user.id, body.theme, body.preferences) };
  }
}
