import { ReworkInitiationV2Form } from "./rework-v2-form.js";

export function ReworkInitiationForm({
  reworkOrderId,
  onOrderChanged,
  embedded = false,
  imageRevision,
}: {
  reworkOrderId?: string;
  onOrderChanged?: () => Promise<void> | void;
  embedded?: boolean;
  imageRevision?: number;
} = {}) {
  return <ReworkInitiationV2Form
    {...(reworkOrderId ? { reworkOrderId } : {})}
    embedded={embedded}
    {...(imageRevision!==undefined?{imageRevision}:{})}
    {...(onOrderChanged ? { onOrderChanged } : {})}
  />;
}
