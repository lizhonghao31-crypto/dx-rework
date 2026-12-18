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
export function previousOrderPayload(value: unknown): unknown {
  if (!value || typeof value !== 'object' || !('lines' in value) || !Array.isArray(value.lines)) return value;
  return {...value,lines:value.lines.map((row:Record<string,unknown>)=>
    Object.fromEntries(Object.entries(row).map(([key,v])=>[key===current?previous:key,v])))};
}
