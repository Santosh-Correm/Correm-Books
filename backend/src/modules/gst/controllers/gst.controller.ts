import type { Request } from 'express';
import { contextOf } from '../../../common/http/context.js';
import type { EndpointResult } from '../../../common/http/endpoint.js';
import type { z } from '../../../openapi/zod.js';
import { GST_STATES, GSTIN_MESSAGES, gstinProblem, panOfGstin, stateCodeOfGstin } from '../domain/gst-identifiers.js';
import { toTaxRateDto } from '../dto/gst.dto.js';
import type { TaxRateService } from '../services/tax-rate.service.js';
import type { TaxRateCreateBody, TaxRateUpdateBody } from '../validators/gst.schema.js';

/** HTTP layer of Module 8. */
export class GstController {
  constructor(private readonly rates: TaxRateService) {}

  async listRates(req: Request, activeOnly: boolean): Promise<EndpointResult> {
    return { data: (await this.rates.list(contextOf(req), activeOnly)).map(toTaxRateDto) };
  }

  async createRate(req: Request, body: z.output<typeof TaxRateCreateBody>): Promise<EndpointResult> {
    return { data: toTaxRateDto(await this.rates.create(contextOf(req), body)) };
  }

  async updateRate(req: Request, id: string, body: z.output<typeof TaxRateUpdateBody>): Promise<EndpointResult> {
    return { data: toTaxRateDto(await this.rates.update(contextOf(req), id, body)) };
  }

  states(): EndpointResult {
    return { data: Object.entries(GST_STATES).map(([code, s]) => ({ code, name: s.name, placeOfSupply: s.placeOfSupply })) };
  }

  checkGstin(gstin: string): EndpointResult {
    const problem = gstinProblem(gstin);
    const state = problem === 'format' ? null : stateCodeOfGstin(gstin);
    return {
      data: {
        gstin,
        valid: problem === null,
        problem,
        message: problem ? GSTIN_MESSAGES[problem] : null,
        stateCode: problem === null ? state : null,
        stateName: problem === null && state ? (GST_STATES[state]?.name ?? null) : null,
        pan: problem === null ? panOfGstin(gstin) : null,
        verifiedWithGstn: false as const,
      },
    };
  }
}
