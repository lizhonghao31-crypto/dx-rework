import { useId } from "react";
import { deliveryNoteBasisLabels, type DeliveryNoteBasis } from "@dx-rework/contracts";
import "./receiving-delivery-note-field.css";

export function ReceivingDeliveryNoteField({ value, quantity, disabled, onChange, required = true }: {
  quantity?: string;
  value: DeliveryNoteBasis | null;
  disabled: boolean;
  required?: boolean;
  onChange: (basis: DeliveryNoteBasis) => void;
}) {
  const name = useId();
  const option = (basis: DeliveryNoteBasis) => (
    <label className="receiving-note-pick">
      <input type="radio" name={name} value={basis} required={required} disabled={disabled}
        checked={value === basis} onChange={() => onChange(basis)} />
      <span>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4 4L19 6" /></svg>
        {deliveryNoteBasisLabels[basis]}
      </span>
    </label>
  );
  return <div className="receiving-note-basis" role="radiogroup" aria-label="送货单包含" aria-required={required}>
    <div>{quantity!==undefined ? (quantity ? `这 ${quantity} 件里算进了哪些？` : "送货单数量里算进了哪些？") : "送货单包含"}{required && <span aria-hidden="true">*</span>}</div>
    <div className="receiving-note-choices">
      {option("including_defects")}
      {option("including_waste")}
      {option("including_both")}
    </div>
    {option("excluding_defects")}
  </div>;
}
