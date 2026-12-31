import { deliveryNoteComparisonQuantity, type DeliveryNoteBasis } from "@dx-rework/contracts";
import { formatBusinessDecimal } from "@dx-rework/contracts/business-display";
import { ReceivingDeliveryNoteField } from "./receiving-delivery-note-field.js";

export type ReceiptDraft = {
  manual?: boolean;
  total: boolean;
  entered: string;
  defective: string;
  waste: string;
  document: string;
  basis: DeliveryNoteBasis | null;
};

export const emptyReceiptDraft: ReceiptDraft = {
  total: false, entered: "", defective: "0", waste: "0", document: "", basis: null,
};

const validQuantity = (value: string) => /^\d+$/.test(value) && Number.isSafeInteger(Number(value));

// Derive only the untouched suggestion. A real count remains authoritative.
export function suggestReceipt(draft: ReceiptDraft, basis: DeliveryNoteBasis | null, due: number | undefined) {
  if(draft.manual || !basis || basis==="unknown" || !due || due<0 ||
     !validQuantity(draft.defective) || !validQuantity(draft.waste)) return draft;
  const defective=Number(draft.defective);
  const included=deliveryNoteComparisonQuantity(0,defective,Number(draft.waste),basis);
  if(included===null||included>due)return draft;
  return {...draft,entered:String(due-included+(draft.total?defective:0))};
}

// A reused note supplies the comparison basis, never another document quantity.
export function readReceiptDraft(draft: ReceiptDraft, basis: DeliveryNoteBasis | null, newNote: boolean, due?: number) {
  const entered = Number(draft.entered);
  const defectiveQuantity = Number(draft.defective);
  const wasteQuantity = Number(draft.waste);
  const good = draft.total ? entered - defectiveQuantity : entered;
  const actual = good + defectiveQuantity;
  const issue = !validQuantity(draft.entered) ? "收货数量请填 0 或正整数。"
    : !validQuantity(draft.defective) ? "次品数量请填 0 或正整数。"
    : good < 0 ? "次品数量不能超过实际收货数量"
    : !Number.isSafeInteger(actual) ? "请核对实收总数。"
    : null;
  const comparison = issue || !validQuantity(draft.waste) || !basis ? null
    : deliveryNoteComparisonQuantity(good, defectiveQuantity, wasteQuantity, basis);
  const documentValid = validQuantity(draft.document) && Number(draft.document) > 0;
  const error = newNote && !documentValid ? "送货单数量请填大于 0 的整数。"
    : newNote && (!basis || basis === "unknown") ? "请选择送货单包含的项目。"
    : issue ?? (!validQuantity(draft.waste) ? "废布数量请填 0 或正整数。" : null);
  return {
    error,
    alternate: issue ? null : draft.total ? good : actual,
    comparison,
    difference: newNote && documentValid && comparison !== null ? comparison - Number(draft.document)
      : !newNote && comparison!==null && due!==undefined ? comparison-due : null,
    quantities: {
      ...(draft.total ? { actualQuantity: actual } : { goodQuantity: good }),
      defectiveQuantity,
      wasteQuantity,
    },
  };
}

export function ReceivingQuantities({ draft, update, disabled, newNote, repeat, result }: {
  draft: ReceiptDraft;
  update: (change: Partial<ReceiptDraft>) => void;
  disabled: boolean;
  newNote: boolean;
  repeat: boolean;
  result: ReturnType<typeof readReceiptDraft>;
}) {
  const { alternate, comparison, difference } = result;
  const quantity = (field: "document" | "entered" | "defective" | "waste", label: string, name = label) =>
    <label className="receiving-quantity">
      <span>{label}{field==='entered' && !draft.manual && draft.entered!=='' && <small className="receiving-suggestion">按单带出</small>}</span>
      <span className="receiving-entry">
        <input type="number" inputMode="numeric" min={field === "document" ? 1 : 0} step="1" placeholder="0"
          aria-label={name} disabled={disabled} value={draft[field]} onChange={event => update({ [field]: event.target.value, ...(field==="entered"?{manual:true}:{}) })} />
        <span aria-hidden="true">件</span>
      </span>
    </label>;
  const count = (n: number | null) => n === null ? "—" : formatBusinessDecimal(n);
  return <>
    {newNote && <div className="receiving-document">
      {quantity("document", repeat ? "本次送货单数量" : "送货单数量")}
      <ReceivingDeliveryNoteField quantity={draft.document} value={draft.basis} disabled={disabled} onChange={basis => update({ basis })} />
    </div>}
    <div className="receiving-bill-title">
      <strong>本次实收</strong>
      <button type="button" disabled={disabled || (alternate === null && draft.entered !== "")}
        onClick={() => update({ total: !draft.total, entered: !draft.manual || alternate === null ? "" : String(alternate) })}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h16l-4-4M20 16H4l4 4" /></svg>
        {draft.total ? "按正品填" : "按总数填"}
      </button>
    </div>
    <div className="receiving-numbers">
      {draft.total ? quantity("entered", "成衣实收", "实际收货数量") : quantity("entered", "正品", "正品数量")}
      {quantity("defective", "次品", "次品数量")}
      {quantity("waste", "废布", "废布数量")}
    </div>
    <div className="receiving-result" aria-live="polite">
      <span>{draft.total ? "实收正品" : "成衣实收"} <b>{count(alternate)}</b> 件</span>
      <span>{newNote ? "核对数量" : "本次核对"} <b>{count(comparison)}</b> 件</span>
      {difference === 0 ? <span className="receiving-match">
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="m8 12 3 3 5-6" /></svg>
        单货相符
      </span> : difference !== null && <span className="receiving-difference">差异 {difference > 0 ? "+" : ""}{count(difference)} 件</span>}
    </div>
  </>;
}
