// Declarations isolated from fixed Release 1faf2a03; no business runtime or data.
import { z } from 'zod';
import { QuotationDecimalSchema } from './digital-quotation.js';

export const AuxiliaryReferencePricingSchema=z.object({amount:QuotationDecimalSchema,unit:z.string().trim().min(1).max(100)}).strict();

export const AuxiliaryReferenceSchema=z.object({id:z.string().uuid(),version:z.number().int().positive(),
 referencePricing:AuxiliaryReferencePricingSchema.nullable().optional(),
}).strict();
