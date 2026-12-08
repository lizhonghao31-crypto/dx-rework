// Declarations isolated from fixed Release 1faf2a03; no business runtime or data.
import { z } from "zod";

const optionalText = z.string().trim().max(100).nullable().default(null);

const date = z.iso.date();

export const SalesSeriesSchema = z.enum(["P01","P02","P03","P04","P05","P06","P07","P08","P09","P10","P11","P12"]);

const salesContext = {
  salesYear: z.number().int().min(1000).max(9999).nullable().optional(),
  salesSeries: SalesSeriesSchema.nullable().optional(),
  requiresColorMatching: z.boolean().nullable().optional(),
};

export function beijingCalendarDate(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {timeZone:"Asia/Shanghai",year:"numeric",month:"2-digit",day:"2-digit"}).format(now);
}

export const InitialCustomerOrderDraftSchema = z.object({
  ...salesContext,
  customerCode: z.string().max(100), productGroup: z.enum(["男装","女装","男童","女童"]),
  designStyleNo: z.string().max(100), temporaryStyleNo: optionalText,
  orderDate: z.string().max(10), contractDeliveryDate: date.nullable(),
  primaryMerchandiserId: z.string().uuid().nullable().optional(),
  lines: z.array(z.object({
    formalPoNo: optionalText.optional(), poNumber: optionalText, formalStyleNo: optionalText,
    temporaryStyleNo: optionalText, color: z.string().max(100), colorForeign: optionalText,
    deliveryDate: date.nullable(), customerWarehouseArrivalDate: date.nullable().optional(),
    sizes: z.array(z.object({size:z.string().max(100),quantity:z.string().max(30)}).strict()).min(1).max(50),
  }).strict()).min(1).max(50),
}).strict();
