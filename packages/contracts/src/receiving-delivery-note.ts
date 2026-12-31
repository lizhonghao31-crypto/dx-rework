export const deliveryNoteBasisLabels = {
  unknown: "历史未记录",
  including_defects: "次品",
  including_waste: "废布",
  including_both: "次品+废布",
  excluding_defects: "都不包含",
} as const;

export type DeliveryNoteBasis = keyof typeof deliveryNoteBasisLabels;

export const receiptSourceLabels = {
  initial: "首次收货",
  backfill: "历史补录",
  other_factory: "其他工厂",
  jiashun: "嘉顺",
  legacy: "来源待确认",
} as const;

export type ReceivingDeliveryNote = Readonly<{
  receiptId: string;
  productionOrderId: string | null;
  factoryDecisionId: string | null;
  documentQuantity: number;
  basis: DeliveryNoteBasis;
}>;

export type DeliveryNoteBasisChange = Readonly<{
  receiptId: string;
  expectedBasis: DeliveryNoteBasis;
  basis: DeliveryNoteBasis;
}>;

export const deliveryNoteComparisonQuantity = (
  good: number, defective: number, waste: number, basis: DeliveryNoteBasis,
): number | null => {
  switch (basis) {
    case "including_defects": return good + defective;
    case "including_waste": return good + waste;
    case "including_both": return good + defective + waste;
    case "excluding_defects": return good;
    case "unknown": return null;
  }
};
