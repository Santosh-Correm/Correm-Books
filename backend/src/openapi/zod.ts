import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';

// Adds .openapi() to Zod schemas. Import `z` from this module in API schema files.
extendZodWithOpenApi(z);

export { z };
