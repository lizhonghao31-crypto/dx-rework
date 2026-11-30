import {describe,expect,it} from 'vitest';
import {inCraftRequote,matchesCraftReworkApproval,type CraftReworkPricing} from '../../apps/api/src/production-platform/secondary-craft-rework-basis.js';
const work:CraftReworkPricing={rework_id:'sample-3',source_id:'source',step_id:'stones',quote_row_id:'row',version:1,original_decision_id:'decision-3',price_choice:'requote',price_restored_at:null};
const original={decision_id:'decision-3',craft_rework_id:null};
describe('effective secondary craft approval for the selected rework',()=>{
 it('keeps the prior approval when no new price is requested, or it was restored',()=>{
  expect(matchesCraftReworkApproval(undefined,original)).toBe(true);
  expect(matchesCraftReworkApproval({...work,price_choice:'keep'},original)).toBe(true);
  const restored={...work,price_restored_at:new Date()};
  expect(inCraftRequote(restored)).toBe(false);
  expect(matchesCraftReworkApproval(restored,original)).toBe(true);
  expect(matchesCraftReworkApproval(restored,{...original,decision_id:'another-approval'})).toBe(false);
 });
 it('does not settle a reprice with the old decision, another attempt, or a draft',()=>{
  expect(inCraftRequote(work)).toBe(true);
  expect(matchesCraftReworkApproval(work,original)).toBe(false);
  expect(matchesCraftReworkApproval(work,{decision_id:'decision-4',craft_rework_id:'older-sample'})).toBe(false);
  expect(matchesCraftReworkApproval(work,{decision_id:null,craft_rework_id:work.rework_id})).toBe(false);
  expect(matchesCraftReworkApproval(work,{decision_id:'decision-4',craft_rework_id:work.rework_id})).toBe(true);
 });
});
