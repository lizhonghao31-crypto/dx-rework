// Decode immutable pre-0246 snapshots at the PO boundary. Never rewrite the
// archived evidence. Strict schemas reject conflicting old/new keys.
const previous = 'customerWarehouseArrivalDate';
const current = 'customerDeliveryDate';

export function readArchivedPo(value: unknown): unknown {
  if (!value || typeof value !== 'object' || !Object.hasOwn(value,previous)) return value;
  const fields = value as Record<string,unknown>;
  if (Object.hasOwn(fields,current) && fields[current] !== fields[previous]) return value;
  return Object.fromEntries(Object.entries(fields).map(([key,v])=>[key===previous?current:key,v]));
}

// Preserve key order for hashes recorded by JSON.stringify before 0246.
export function previousPoDigestLine(row:Record<string,unknown>) {
  return Object.fromEntries(Object.entries(row).map(([key,v])=>[key===current?previous:key,v]));
}

export function previousOrderPayload(value: unknown): unknown {
  if (!value || typeof value !== 'object' || !('lines' in value) || !Array.isArray(value.lines)) return value;
  return {...value,lines:value.lines.map(previousPoDigestLine)};
}

// A save hashes the complete document, including the nested order. Change
// only the PO key and keep field order, absent values and every other field.
export function developmentOrderPayload<T>(payload:T, mode:'legacy'|'current'):T {
  if(!payload || typeof payload!=='object' || !('document' in payload))return payload;
  const document=payload.document;
  if(!document || typeof document!=='object' || !('customerOrderDraft' in document))return payload;
  const draft=document.customerOrderDraft;
  if(!draft || typeof draft!=='object' || !('order' in draft))return payload;
  const order=draft.order;
  if(!order || typeof order!=='object' || !('lines' in order) || !Array.isArray(order.lines))return payload;
  const mapped=mode==='legacy'?previousOrderPayload(order):{...order,lines:order.lines.map(readArchivedPo)};
  return {...payload,document:{...document,customerOrderDraft:{...draft,order:mapped}}};
}
