import { defineEvent } from '../../../events/event-types.js';
import { z } from '../../../openapi/zod.js';

const project = z.object({ projectId: z.uuid(), projectName: z.string(), customerId: z.uuid(), billingMethod: z.string(), status: z.string() });

export const ProjectEvents = {
  created: defineEvent({ eventType: 'projects.project.created', eventVersion: 1, aggregateType: 'project', description: 'A project was created for a customer.', payload: project }),
  invoiced: defineEvent({
    eventType: 'projects.project.invoiced',
    eventVersion: 1,
    aggregateType: 'project',
    description: 'A draft invoice was made from a project (logged hours or part of a fixed price). Nothing is posted until the invoice is approved in Sales.',
    payload: project.extend({ invoiceId: z.uuid(), invoiceNumber: z.string(), kind: z.enum(['time', 'fixed']), amount: z.string(), minutesBilled: z.number().int(), entriesBilled: z.number().int() }),
  }),
};
