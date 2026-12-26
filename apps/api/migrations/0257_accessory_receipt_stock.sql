-- A verified catalog receipt is stock even if the order was cancelled
-- before a first instruction. Keep previous issues on their original route.
-- Product, supplier and unit come from the immutable purchase, not today's
-- catalog. Only the surviving correction is eligible for each batch.
WITH receipts AS (
 SELECT r.record_id,r.version,r.resource_id,r.actor_id,r.body,
        r.body->'warehouseReceipt' AS batch
 FROM digital_preparation_material_versions r
 WHERE r.kind='accessories_ready' AND r.resource_kind='source'
   AND r.state IN ('partial','ready') AND r.body ? 'warehouseReceipt'
), missed AS (
 SELECT gen_random_uuid() AS id, r.*,o.material_id,o.product
 FROM receipts r
 JOIN digital_accessory_origins o ON o.source_id=r.resource_id
   AND o.record_id=(r.batch#>>'{investment,recordId}')::uuid
   AND o.version=(r.batch#>>'{investment,version}')::integer
   AND o.material_id=(r.batch->>'materialId')::uuid
   AND o.product->>'supplierId'=r.batch->>'supplierId'
   AND o.product->>'purchase'=r.batch->>'unit'
 WHERE (r.batch->>'quantity')::numeric>0
   AND NOT EXISTS (SELECT 1 FROM receipts c
     WHERE c.batch#>>'{replaces,recordId}'=r.record_id::text
       AND c.batch#>>'{replaces,version}'=r.version::text)
   AND NOT EXISTS (SELECT 1 FROM digital_accessory_movements m
     WHERE m.kind='receipt' AND m.evidence->>'recordId'=r.record_id::text
       AND m.evidence->>'version'=r.version::text)
   AND NOT EXISTS (
     SELECT 1 FROM digital_production_orders p
     JOIN digital_instruction_versions v USING(production_order_id)
     WHERE p.source_id=r.resource_id)
)
INSERT INTO digital_accessory_movements(movement_id,lot_id,sku,source_id,material_id,line_id,kind,amount,evidence,actor_id)
SELECT id,id,product->>'sku',resource_id,material_id,(batch->>'lineId')::uuid,'receipt',
       trunc((batch->>'quantity')::numeric*(product->>'factor')::numeric,12),
       product||jsonb_build_object('recordId',record_id,'version',version,'at',body->>'occurredAt',
         'proof',body->'evidenceIds','fingerprint',batch->>'materialFingerprint',
         'reason','按原采购及实收记录补入库存'),actor_id
FROM missed;
