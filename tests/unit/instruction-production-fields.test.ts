import {randomUUID} from 'node:crypto';
import {expect,it} from 'vitest';
import {applyInstructionSourceReview,initialInstruction,type InstructionDocument,type InstructionSheet} from '@dx-rework/contracts/production-instruction';
import {assertInstructionEdit,assertInstructionRelease,productionDifferences} from '../../apps/api/src/production-platform/instruction-production-fields.js';

function sample(){
 const doc=initialInstruction();
 doc.secondaryCraft='印花';doc.process='印花';doc.sizes=['M'];
 doc.fabrics=[{id:randomUUID(),name:'TEST 棉布',part:'主料',colors:{[randomUUID()]:'蓝'},remarks:'145'}];
 doc.accessories=['12mm','15mm'].map(specification=>({id:randomUUID(),name:'纽扣',group:'车缝',part:'袖',garmentColors:'蓝',materialColor:'白',category:'扣',specification,consumption:'3',remarks:''}));
 doc.measurements=['30','40'].map(value=>({id:randomUUID(),name:'胸围',values:[value],method:'平量',tolerance:'1'}));
 return doc;
}

it('S01 preserves reordered technical points and blocks a second same-name value overriding a measurement',()=>{
 const original=sample(),draft=structuredClone(original);
 draft.measurements.reverse();draft.accessories.reverse();draft.fabrics[0]!.remarks='展示注释';
 expect(productionDifferences(draft,original)).toEqual([]);
 assertInstructionRelease(draft,original,undefined);
 draft.measurements[1]!.values=['40'];
 expect(()=>assertInstructionRelease(draft,original,undefined)).toThrow('技术尺寸');
 draft.measurements.push({...original.measurements[0]!,id:randomUUID()});
 expect(()=>assertInstructionRelease(draft,original,undefined)).toThrow('技术尺寸');
});

it('S01 rechecks the production source on release even for an unchanged legacy draft',()=>{
 const original=sample();
 for(const edit of [
  (d:InstructionDocument)=>{d.secondaryCraft='无';},
  (d:InstructionDocument)=>{d.accessories[0]!.consumption='0';},
  (d:InstructionDocument)=>{d.accessories[1]!.id=randomUUID();},
  (d:InstructionDocument)=>{d.fabrics[0]!.colors={};},
  (d:InstructionDocument)=>{d.measurements[0]!.tolerance='100';},
 ]){
  const doc=structuredClone(original);edit(doc);
  expect(()=>assertInstructionRelease(doc,original,undefined)).toThrow();
 }
});

it('S01 reuses only local notes tied to the same original material and discards unauthorized added rows',()=>{
 const original=sample(),draft=structuredClone(original);
 draft.accessories[0]!.remarks='同一行';draft.accessories[1]!.remarks='另一行';
 draft.accessories[0]!.consumption='5';draft.accessories.push({...draft.accessories[0]!,id:randomUUID()});
 original.accessories[1]!.id=randomUUID();
 const groups=productionDifferences(draft,original);
 expect(groups).toEqual(['accessories']);
 const reviewed=applyInstructionSourceReview(draft,original,groups.map(group=>({group,action:'adopt'})),draft,true);
 expect(reviewed.accessories.map(x=>[x.remarks,x.consumption])).toEqual([['同一行','3'],['','3']]);
 assertInstructionRelease(reviewed,original,undefined);
});

it('S01 keeps direct-order specifications distinct from free notes and rejects an ordinary bulk craft change',()=>{
 const document=sample(),sheet={document,sourceRound:null,productionFieldsLocked:true} as InstructionSheet;
 const draft=structuredClone(document);draft.remarks='备注';assertInstructionEdit(sheet,draft);
 draft.fabrics[0]!.remarks='160';
 expect(()=>assertInstructionEdit(sheet,draft)).toThrow('交接规格');
 draft.secondaryCraft='无';
 expect(()=>assertInstructionEdit(sheet,draft)).toThrow('工艺');
});
