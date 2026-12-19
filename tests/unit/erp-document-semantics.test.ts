import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {randomUUID} from 'node:crypto';
import {describe,it,expect} from 'vitest';
import {initialInstruction,InstructionDocumentSchema,type InstructionSheet} from '@dx-rework/contracts/production-instruction';
import {ProductionInstructionPrint} from '../../apps/web/src/production-instruction-print.js';
describe('document semantics preserve the selected saved facts',()=>{
 it('prints the factory date without disclosing any contractual, customer or current date',()=>{
  const saved='2099-12-01',current='2099-12-20',sheet={isPublishedSnapshot:true,version:4,printedBy:'TEST',sourceRound:1,document:{...initialInstruction(),sizes:['M']},order:{designStyleNo:'TEST',contractDeliveryDate:'2099-11-20',lines:[{lineId:randomUUID(),poNumber:'TEST-PO',color:'深蓝',factoryDeliveryDate:'2099-11-30',customerDeliveryDate:saved,deliveryDate:saved,sizes:[{size:'M',quantity:10}]}]},customerPoDates:[{date:current}]} as InstructionSheet;
  const before=structuredClone(sheet),html=renderToStaticMarkup(createElement(ProductionInstructionPrint,{sheet,imageUrl:()=>'/TEST'}));expect(html).toContain('TEST-PO');expect(html).toContain('2099-11-30');expect(html).not.toMatch(/2099-11-20|2099-12-01|客户交期|提前10个自然日/);expect(html).not.toContain(current);expect(html).not.toContain('请按客户合同交付期提前');expect(sheet).toEqual(before);
 });
 it('never substitutes the legacy delivery date for a missing factory date',()=>{
  const render=(line:Record<string,unknown>)=>renderToStaticMarkup(createElement(ProductionInstructionPrint,{sheet:{isPublishedSnapshot:true,version:4,printedBy:'TEST',document:{...initialInstruction(),sizes:['M']},order:{designStyleNo:'TEST',lines:[{lineId:randomUUID(),poNumber:'TEST-PO',color:'深蓝',sizes:[],...line}]}} as InstructionSheet,imageUrl:()=>'/TEST'}));
  expect(render({customerDeliveryDate:null,deliveryDate:'2099-11-01'})).toContain('工厂交期');expect(render({customerDeliveryDate:null,deliveryDate:'2099-11-01'})).not.toContain('2099-11-01');expect(render({deliveryDate:'2099-11-01'})).not.toContain('2099-11-01');
 });
 it('retains the original sixty-image schema limit independently of its screen capacity wording',()=>{
  const document={...initialInstruction(),images:Array.from({length:60},()=>({attachmentId:randomUUID(),kind:'款图' as const,description:''}))};expect(InstructionDocumentSchema.safeParse(document).success).toBe(true);expect(InstructionDocumentSchema.safeParse({...document,images:[...document.images,{attachmentId:randomUUID(),kind:'款图',description:''}]}).success).toBe(false);
 });
});

import {FactorySheets} from '../../apps/web/src/factory-instruction-preview.js';
it('09-G3 keeps old proof images private while printing new positioned images without changing the cover rule',()=>{
 const proof=randomUUID(),placed=randomUUID();
 const sheet={isPublishedSnapshot:true,version:5,printedBy:'TEST',document:{...initialInstruction(),images:[
  {attachmentId:proof,description:'旧核对资料',kind:'其它工艺',proofOnly:true,placements:['packing']},
  {attachmentId:placed,description:'新版包装图',kind:'其它工艺',placementOnly:true,placements:['packing']}]},
  order:{lines:[],designStyleNo:'TEST',customerCode:'TEST'}} as unknown as InstructionSheet;
 const draw=(official:boolean)=>renderToStaticMarkup(createElement(FactorySheets,{sheet,url:id=>'/TEST/'+id,official}));
 expect(draw(false)).toContain(proof);
 const sent=draw(true);
 expect(sent).toContain(placed);expect(sent).not.toContain(proof);expect(sent).not.toContain('旧核对资料');
 expect(InstructionDocumentSchema.safeParse(sheet.document).success).toBe(true);
});
