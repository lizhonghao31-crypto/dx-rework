import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {describe,expect,it} from 'vitest';
import type {FinishingReceipt,GarmentReceiptDetail,QualityDirectoryItem} from '@dx-rework/contracts/production-readiness';
import {qualityKinds} from '../../apps/web/src/quality-access.js';
import {garmentReceiptPath,qualityRecordTarget,readGarmentReceiptTarget,type QualityWorkbenchRoute} from '../../apps/web/src/quality-workbench-route.js';
import {GarmentReceiptCard,garmentStyleSrc} from '../../apps/web/src/garment-receipt-card.js';
import {matchesReceipt} from '../../apps/web/src/garment-quality-form.js';
import {ReceiptRow} from '../../apps/web/src/receipt-directory.js';

const receiptId='82bfe2f9-8abf-443d-952a-1b5f6aa2e751',quantityVersion='998b1eae-0e13-48f9-84d9-78c81d7594f8';
const orderId='d977724f-b9a9-4532-be8d-8ce2528f9db2';
const route:QualityWorkbenchRoute={workspace:'quality',kind:'garment',status:'all',page:1,search:'测试款'};
const image='/api/digital-production/quality/garment/receipts/'+receiptId+'/style/'+orderId;
const check:QualityDirectoryItem={
 id:receiptId,orderId,source:{kind:'garment',receiptId,quantityVersion},designStyleNo:'测试款',customerCode:'客户甲',
 poNumber:'PO-黑',color:'黑',supplierName:'甲厂',quantity:24,qualifiedQuantity:null,dueAt:null,
 inspected:false,result:null,canRecord:true,receivedDate:'2026-12-30',styleImageUrl:image,
};
const receipt:FinishingReceipt={
 receiptId,batchId:orderId,styleNo:'测试款',poNumber:'PO-黑',color:'黑',factoryName:'乙厂',
 quantity:16,receivedAt:null,receivedDate:'2026-12-31',work:null,
};
const render=(row:QualityDirectoryItem|FinishingReceipt)=>renderToStaticMarkup(createElement(ReceiptRow,{row,route}));
describe('receipt-linked garment inspection and original drafts',()=>{
 it('accepts only one complete receipt scope, including the former closure link',()=>{
  const path=garmentReceiptPath(receiptId,quantityVersion,'/acceptance/','/ui/my-tasks',orderId);
  expect(path).toMatch(/^\/acceptance\/ui\/digital-production\?/);
  const params=new URL(path,'https://local.invalid').searchParams;
  expect(readGarmentReceiptTarget(params)).toMatchObject({qualityReceipt:receiptId,qualityQuantityVersion:quantityVersion,orderId});
  const old=new URLSearchParams({closure:orderId,qualityReceipt:receiptId,qualityQuantityVersion:quantityVersion});
  expect(qualityRecordTarget(old)).toEqual({kind:'garment',receiptId,quantityVersion});
  params.set('todo',orderId);
  expect(readGarmentReceiptTarget(params)?.todo).toBe(orderId);
  params.append('qualityReceipt',orderId);
  expect(readGarmentReceiptTarget(params)).toBeNull();
  params.delete('qualityReceipt');
  expect(readGarmentReceiptTarget(params)).toBeNull();
 });
 it('rejects a changed quantity revision, different receipt or order, but allows a source without a production link',()=>{
  const source:GarmentReceiptDetail={...receipt,orderId:null,quantityVersion,receiptNumber:2,styleImageUrl:null,merchandiserName:null,
   precision:'date',inspection:null,history:[],previousEventId:null,canRecord:true,canInitiate:true,canResume:false};
  expect(matchesReceipt(source,{receiptId,quantityVersion})).toBe(true);
  expect(matchesReceipt(source,{receiptId,quantityVersion,orderId})).toBe(false);
  expect(matchesReceipt(source,{receiptId:orderId,quantityVersion})).toBe(false);
  expect(matchesReceipt(source,{receiptId,quantityVersion:orderId})).toBe(false);
  expect(matchesReceipt({...source,quantity:0},{receiptId,quantityVersion})).toBe(false);
 });
 it('keeps the exact factory and date-only evidence without inventing a clock or borrowing a style image',()=>{
  expect(garmentStyleSrc(image,receiptId,'/acceptance/')).toBe('/acceptance'+image);
  expect(garmentStyleSrc(image,orderId,'/acceptance/')).toBeNull();
  const html=renderToStaticMarkup(createElement(GarmentReceiptCard,{source:{...receipt,merchandiserName:'跟单甲'}}));
  for(const value of ['乙厂','PO-黑','16 件','2026-12-31','跟单甲'])expect(html).toContain(value);
  expect(html).not.toMatch(/甲厂|00:00/);
 });
 it('offers a direct draft only for an actionable failed inspection and never substitutes the receipt quantity for a result',()=>{
  const problem:QualityDirectoryItem={...check,inspected:true,result:'problem',eventId:quantityVersion,canInitiate:true};
  const html=render(problem);
  for(const value of ['发起返工','查看记录','不合格','甲厂','24 件'])expect(html).toContain(value);
  expect(html).not.toMatch(/合格 24 |合格 0 |乙厂/);
  expect(render({...problem,canInitiate:false})).not.toContain('发起返工');
  expect(render({...problem,result:'passed'})).not.toContain('发起返工');
  const work={orderId,number:null,kind:'qc_rework' as const,canResume:true,wholeBatch:false};
  expect(render({...problem,work})).toContain('draftId='+orderId);
  expect(render({...problem,work:{...work,canResume:false}})).toContain('查看进度');
 });
 it('does not give tail supervisors inspection permission or turn finishing into an inspection',()=>{
  const tail={id:'a',displayName:'尾部主管',businessRoles:['tail_supervisor'],capabilities:['process:configure']};
  expect(qualityKinds(tail)).toEqual(['finishing']);
  expect(qualityKinds({...tail,readOnlyModules:['rework']})).toEqual([]);
  expect(render(receipt)).toContain('receiptId='+receiptId);
  const work={orderId,number:null,kind:'inhouse_finishing' as const,canResume:true,wholeBatch:false};
  expect(render({...receipt,work})).toContain('继续办理');
  expect(render({...receipt,work:{...work,wholeBatch:true}})).not.toContain('receiptId=');
  expect(render({...check,work})).toContain('去检查');
  expect(render({...check,work,canRecord:false})).not.toContain('去检查');
 });
});
