// Operational readers may use a prior approval only for the very same frozen
// scope and price, never across an intervening final approval. Approval queues
// continue to read the pending submission and its own revision.
export const operationalReviewOrder=`ORDER BY (d.decided_at IS NOT NULL AND d.returned_row IS NULL
 AND q.version::text=r.snapshot->>'version' AND q.confirmed_version=r.confirmation_version
 AND r.snapshot IS NOT DISTINCT FROM (SELECT last.snapshot FROM digital_cost_reviews last
  WHERE last.source_id=r.source_id ORDER BY last.revision DESC LIMIT 1)
 AND NOT EXISTS (SELECT 1 FROM digital_cost_reviews newer JOIN digital_cost_decisions final USING(review_id)
  WHERE newer.source_id=r.source_id AND newer.revision>r.revision AND final.returned_row IS NULL)) DESC NULLS LAST,
 r.revision DESC LIMIT 1`;
export const orderReviewProgress=`SELECT r.revision,d.decided_at,d.returned_row FROM digital_cost_reviews r
 JOIN digital_production_orders o USING(source_id) JOIN digital_quotation_documents q ON q.quote_id=r.quote_id
 LEFT JOIN digital_cost_decisions d USING(review_id) WHERE o.production_order_id=$1 ${operationalReviewOrder}`;
