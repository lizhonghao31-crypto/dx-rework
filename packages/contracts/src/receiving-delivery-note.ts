export const deliveryNoteBasisLabels = {
  unknown: "口径待确认",
  including_defects: "含次品",
  excluding_defects: "不含次品",
} as const;

export type DeliveryNoteBasis = keyof typeof deliveryNoteBasisLabels;

export type ReceivingDeliveryNote = Readonly<{
  receiptId: string;
  documentQuantity: number;
  basis: DeliveryNoteBasis;
}>;

export type DeliveryNoteBasisChange = Readonly<{
  receiptId: string;
  expectedBasis: DeliveryNoteBasis;
  basis: DeliveryNoteBasis;
}>;
