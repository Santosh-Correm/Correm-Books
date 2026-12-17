import { z } from '../../../openapi/zod.js';
import { defineEvent } from '../../../events/event-types.js';

export const SettingsEvents = {
  updated: defineEvent({
    eventType: 'settings.updated',
    eventVersion: 1,
    aggregateType: 'settings',
    description: 'Organisation settings changed (business profile, tax or document preferences).',
    payload: z.object({ version: z.number().int(), changedFields: z.array(z.string()) }),
  }),
};
