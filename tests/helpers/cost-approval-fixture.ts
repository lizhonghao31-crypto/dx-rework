import {bindFixtureCraftApprover} from './secondary-craft-approval-fixture.js';
import type {DigitalQuotationService} from '../../apps/api/src/production-platform/quotation-service.js';

// Complete the same two decisions used by a current order. Pre-upgrade
// scenarios start with a historical one-step receipt (never a second charge).
export async function approvedFixtureCost(f:Parameters<typeof bindFixtureCraftApprover>[0],quotes:DigitalQuotationService,id:string,preparedId?:string){
 if(!(await f.db.query("SELECT to_regclass('digital_cost_finance_approvals') AS active")).rows[0].active){
  await f.db.query('INSERT INTO digital_cost_decisions(review_id,decided_by,decided_at) SELECT review_id,$2,submitted_at FROM digital_cost_reviews WHERE review_id=$1',[id,f.root.actorId]);
  return;
 }
 const owner=await bindFixtureCraftApprover(f,preparedId);
 const checked=await quotes.financeCosts.decide(f.root,id,{action:'approve'});
 if(checked.status!=='pending'||!checked.financeApprovedAt)throw Error('Expected finance approval only');
 const final=await quotes.financeCosts.decide(owner,id,{action:'approve'},true);
 if(final.status!=='approved')throw Error('Expected a final cost approval');
}
