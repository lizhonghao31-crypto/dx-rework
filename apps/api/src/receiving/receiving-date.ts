import {beijingCalendarDate} from '@dx-rework/contracts/digital-production';

// Use the immutable receipt and creation event, never a later note/source edit.
// Older backfills predate receiving_source and have a synthetic clock component.
export const backfillDateSql = (receipt:string, event:string) => `CASE
  WHEN ${event}.after_state->>'backfilled'='true' OR ${receipt}.receiving_source='backfill'
  THEN coalesce(${event}.after_state->>'receivedDate',to_char(${receipt}.received_at AT TIME ZONE 'Asia/Shanghai','YYYY-MM-DD'))
  END`;

// Compare only inside the already verified factory, execution, cut and PO.
// A date is not evidence of which factory held a PO at any particular hour.
export function dispatchedByReceipt(eligibleFrom:number, receivedAt:number, receivedDate?:string|null) {
  return receivedDate ? beijingCalendarDate(new Date(eligibleFrom)) <= receivedDate : eligibleFrom <= receivedAt;
}
