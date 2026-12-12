import { z } from "zod";
export const ProductionPilotInputSchema=z.object({supplierId:z.string().uuid(),enabled:z.boolean()}).strict();
export const ProductionPilotListSchema=z.object({suppliers:z.array(z.object({supplierId:z.string().uuid(),supplierName:z.string(),enabled:z.boolean()}).strict())}).strict();
const count=z.number().int().nonnegative();
export const ProductionPackingDeliverySchema=z.object({
  lineId:z.string().uuid(),poNumber:z.string(),cuttingOrderId:z.string().uuid(),receivingBatchId:z.string().uuid(),
  receivedQuantity:count,inspectedQuantity:count,qualifiedQuantity:count,
  packingRevisionId:z.string().uuid().nullable(),packingQuantity:count.nullable(),effectiveQuantity:count.nullable(),
  status:z.enum(["unrecorded","covered","pending_review"]),
}).strict();
export type ProductionPackingDelivery=z.infer<typeof ProductionPackingDeliverySchema>;
export const ProductionReceivingSummarySchema=z.object({productionOrderId:z.string().uuid(),firstStyleNo:z.string(),contractNumber:z.string(),supplierName:z.string(),shippedOn:z.string(),expectedQuantity:z.number().int().nonnegative(),
  receipts:z.array(z.object({receiptId:z.string().uuid(),receivingBatchId:z.string().uuid(),actualQuantity:z.number().int().nonnegative(),receivedAt:z.string().datetime(),archived:z.boolean()}).strict()),packingDelivery:z.array(ProductionPackingDeliverySchema).optional()}).strict();
export const ProductionExpectedReceiptsSchema=z.object({items:z.array(ProductionReceivingSummarySchema).max(15),page:z.number().int().positive(),totalCount:z.number().int().nonnegative()}).strict();
export type ProductionReceivingSummary=z.infer<typeof ProductionReceivingSummarySchema>;
