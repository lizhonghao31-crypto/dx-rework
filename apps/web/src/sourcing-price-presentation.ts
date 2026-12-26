import {quotationAmount,quotationExact} from '@dx-rework/contracts/digital-quotation';

export function contractIePrices(ie:SourcingCaseSummary['ieQuote'],include:boolean) {
 const extra=include&&ie?.finishingUnitPrice?quotationExact(ie.finishingUnitPrice):0n;
 return (ie?.linePrices??[]).map(line=>extra?{...line,unitPrice:quotationAmount(quotationExact(line.unitPrice)+extra)}:line);
}
import { calculateSourcingLinesTotalExact, SourcingNewUnitPriceSchema, type SourcingCaseSummary } from "@dx-rework/contracts";
import { formatBusinessCurrency, formatBusinessDecimal } from "@dx-rework/contracts/business-display";

export const isNewSourcingPrice = (value: string): boolean => SourcingNewUnitPriceSchema.safeParse(value).success;

export const newSourcingPriceDisplay = (value: string): string =>
  isNewSourcingPrice(value) ? formatBusinessDecimal(value) : value;

/** Factory changes retain their existing four-place price, rounding each remaining line to cents. */
export function factoryChangeTotalPreview(unitPrice: string, quantities: readonly number[]): string {
  try {
    return calculateSourcingLinesTotalExact(quantities.map(quantity=>({unitPrice,quantity})));
  } catch {
    return "—";
  }
}

/** Presentation-only hint; authoritative validation remains in the existing service. */
export function sourcingDecisionNeedsReason(current: readonly { position: number; unitPrice: string }[], quoted: readonly { position: number; unitPrice: string }[]): boolean {
  const exact = (price: string): bigint | null => {
    const match = /^(\d{1,10})(?:\.(\d{1,4}))?$/.exec(price.trim());
    return match ? BigInt(match[1]!) * 10_000n + BigInt((match[2] ?? "").padEnd(4, "0")) : null;
  };
  return current.some(line => {
    if (!isNewSourcingPrice(line.unitPrice)) return false; // Existing price feedback handles invalid input.
    const previous = quoted.find(value => value.position === line.position);
    const prior = previous ? exact(previous.unitPrice) : null;
    const next = exact(line.unitPrice);
    return prior !== null && next !== null && next > prior;
  });
}

export function historicalSourcingPrice(value: string): string {
  const matched = /^(\d+)(?:\.(\d{1,4}))?$/.exec(value);
  if (!matched) return formatBusinessCurrency(value);
  const fraction = (matched[2] ?? "").replace(/0+$/, "");
  return `¥${matched[1]!.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}${fraction ? `.${fraction}` : ""}`;
}

export function sourcingPriceSummary(pricing: Readonly<{
  unitPrice: string;
  sourceType?: string;
  linePrices: readonly Readonly<{ unitPrice: string }>[];
}> | null): string {
  if (!pricing) return "—";
  if (new Set(pricing.linePrices.map(line=>line.unitPrice)).size>1) return "多款价 · 见逐款明细";
  if ((pricing.sourceType === "factory_change" || pricing.sourceType === "price_reapplication")) return formatBusinessCurrency(pricing.unitPrice);
  if (pricing.linePrices.length > 1) return "多款价 · 见逐款明细";
  return historicalSourcingPrice(pricing.linePrices[0]?.unitPrice ?? pricing.unitPrice);
}

/** Prefer authoritative lines belonging to this decision; fall back only for legacy gaps. */
export function sourcingLinePricing(pricing: Readonly<{
  unitPrice: string;
  totalAmount: string;
  sourceType?: string;
  linePrices: readonly Readonly<{ position: number; unitPrice: string; totalAmount: string }>[];
}> | null, position: number, lineCount: number): { unitPrice: string; totalAmount: string | null } | null {
  if (!pricing) return null;
  const line = pricing.linePrices.find(entry => entry.position === position);
  if (line) return { unitPrice: line.unitPrice, totalAmount: line.totalAmount };
  if (new Set(pricing.linePrices.map(line=>line.unitPrice)).size>1) return null;
  if ((pricing.sourceType === "factory_change" || pricing.sourceType === "price_reapplication")) {
    return { unitPrice: pricing.unitPrice, totalAmount: lineCount === 1 ? pricing.totalAmount : null };
  }
  // A legacy single-line order can use the original order-level facts unambiguously.
  return lineCount === 1 ? { unitPrice: pricing.unitPrice, totalAmount: pricing.totalAmount } : null;
}

/** A transfer (and any later repricing) covers only the quantities in the decision. */
export function sourcingFactoryBasis(item: Pick<SourcingCaseSummary, "decision" | "ieQuote" | "lineItems" | "orderQuantity">) {
  const {decision, ieQuote, lineItems, orderQuantity} = item;
  const split = decision !== null && decision.quantity !== orderQuantity;
  const byPosition = new Map(decision?.linePrices.map(line => [line.position, line]));
  const price = (position: number) => split
    ? byPosition.get(position) ?? null
    : sourcingLinePricing(decision, position, lineItems.length);

  // Compare like quantities. Never use a blended order price for a missing PO.
  function comparableIeTotal() {
    if (!ieQuote) return;
    const prices=contractIePrices(ieQuote,!!decision?.includesFinishing);
    if (!split) return decision?.includesFinishing&&ieQuote.finishingUnitPrice
      ?calculateSourcingLinesTotalExact(prices.map(line=>({quantity:lineItems.find(l=>l.position===line.position)!.quantity,unitPrice:line.unitPrice})))
      :ieQuote.totalAmount;
    if (decision.linePrices.reduce((sum, row) => sum + row.quantity, 0) !== decision.quantity) return;
    const lines = [];
    for (const row of decision.linePrices) {
      const quoted = prices.find(line => line.position === row.position);
      if (!quoted && lineItems.length !== 1) return;
      lines.push({quantity:row.quantity, unitPrice:quoted?.unitPrice ?? ieQuote.unitPrice});
    }
    try { return calculateSourcingLinesTotalExact(lines); } catch { return undefined; }
  }
  const quantityText = (line:{position:number;quantity:number}) => {
    const count = split ? byPosition.get(line.position)?.quantity : line.quantity;
    return count === undefined ? "—" : formatBusinessDecimal(count) + " 件";
  };
  return { split, price, quantityText, ieTotal:comparableIeTotal(),
    totals:split ? {allocated:formatBusinessDecimal(decision.quantity) + " 件"} : {},
    columns:split ? [{ key:"allocated", label:"本厂承接数量", render:quantityText }] : [],
  };
}

export function sourcingDeleteConfirmation(item: SourcingCaseSummary): string {
  const styles = item.lineItems.map((line) => `${line.styleNo} / ${line.color ?? "历史未维护颜色"}`).join("、");
  return `确认删除此外发订单？\n款色：${styles}\n供应商：${item.decision?.supplierName ?? "尚未选厂"}\n数量：${formatBusinessDecimal(item.orderQuantity)} 件\n订单号：${item.erpOrderNo}\n删除后从外发业务入口隐藏并关闭相关待办，历史证据保留。关联生产单不会自动作为测试记录排除，需单独核对。\n辅助标识：${item.sourcingCaseId}`;
}
