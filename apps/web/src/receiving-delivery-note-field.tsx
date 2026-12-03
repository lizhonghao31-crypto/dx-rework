import { deliveryNoteBasisLabels, type DeliveryNoteBasis } from "@dx-rework/contracts";

export function ReceivingDeliveryNoteField({ value, disabled, onChange }: {
  value: DeliveryNoteBasis;
  disabled: boolean;
  onChange: (basis: DeliveryNoteBasis) => void;
}) {
  return <label className="receiving-field">
    <span>送货单口径</span>
    <select value={value} disabled={disabled} onChange={(event) => onChange(event.target.value as DeliveryNoteBasis)}>
      {Object.entries(deliveryNoteBasisLabels).map(([basis, label]) =>
        <option key={basis} value={basis}>{label}</option>)}
    </select>
  </label>;
}
