import {expect,it} from 'vitest';
import type {ReceiptQualityFact} from '@dx-rework/contracts/order-closure';
import {packingQualityCoverage} from '../../apps/api/src/production-platform/packing-quality-coverage.js';

const line={lineId:'TEST line',actualQuantity:2,packingQuantity:2,cutScope:'verified' as const};
const quality=[{receiptId:'TEST old zero',lineId:line.lineId,quantity:0,qualifiedQuantity:0,inspected:false},
 {receiptId:'TEST positive A',lineId:line.lineId,quantity:1,qualifiedQuantity:1,inspected:true},
 {receiptId:'TEST positive B',lineId:line.lineId,quantity:1,qualifiedQuantity:1,inspected:true}] as ReceiptQualityFact[];
const washing=new Map<string,number|null>([['TEST old zero',null],['TEST positive A',1],['TEST positive B',1]]);
it('retains corrected zero-receipt history while only positive native quantities determine effective quality and packing',()=>{
 const result=packingQualityCoverage(line,quality,washing);
 expect(result.checks).toEqual(quality);
 expect(result.totals).toEqual({received:2,inspected:2,qualified:2});expect(result.effectiveQuantity).toBe(2);
});
it('keeps missing washing or quality on a positive receipt unresolved and never uses zero history as a substitute',()=>{
 const unknown=new Map(washing);unknown.set('TEST positive A',null);
 expect(packingQualityCoverage(line,quality,unknown)).toMatchObject({totals:null,effectiveQuantity:null});
 expect(packingQualityCoverage(line,quality.map(check=>check.receiptId==='TEST positive A'?{...check,inspected:false,qualifiedQuantity:0}:check),washing)).toMatchObject({totals:{received:2,inspected:1,qualified:1},effectiveQuantity:null});
 expect(packingQualityCoverage({...line,actualQuantity:3},quality,washing).effectiveQuantity).toBeNull();
});
it('keeps zero packing known without inventing positive receipt, quality or washing completion',()=>{
 const result=packingQualityCoverage({...line,actualQuantity:0,packingQuantity:0},[quality[0]!],washing);
 expect(result.checks).toEqual([quality[0]!]);expect(result.totals).toEqual({received:0,inspected:0,qualified:0});expect(result.effectiveQuantity).toBe(0);
 expect(packingQualityCoverage(line,undefined,washing)).toMatchObject({totals:null,effectiveQuantity:null});
});
it('does not substitute another receipt for an explicitly packed quantity, including washing and quantity changes',()=>{
 const first={...quality[1]!,quantityVersion:'v1',quantity:60,qualifiedQuantity:60};
 const rest={...quality[2]!,quantityVersion:'v2',quantity:40,qualifiedQuantity:40};
 const packed={...line,actualQuantity:100,packingQuantity:60};
 const allocated={...packed,packingAllocations:[{receiptId:first.receiptId,quantityVersion:first.quantityVersion,quantity:60,actualTime:{precision:'unknown' as const}}]};
 const short=[{...first,qualifiedQuantity:50},rest];
 expect(packingQualityCoverage(packed,short).effectiveQuantity).toBe(60);
 expect(packingQualityCoverage(allocated,short).effectiveQuantity).toBeNull();
 expect(packingQualityCoverage(allocated,[first,rest],new Map([[first.receiptId,50]])).effectiveQuantity).toBeNull();
 expect(packingQualityCoverage(allocated,[{...first,quantityVersion:'v3'},rest]).effectiveQuantity).toBeNull();
 expect(packingQualityCoverage(allocated,[{...first,inspected:false},rest]).effectiveQuantity).toBeNull();
 expect(packingQualityCoverage(allocated,[first,rest]).effectiveQuantity).toBe(60);
});
it('uses actual allocated units independently of new receipt inspection opinions without inventing a passed count',()=>{
 const received={...quality[1]!,quantity:2,quantityVersion:'v1',eventId:null,priorInspection:false,inspected:false,qualifiedQuantity:0};
 const named={...line,packingAllocations:[{receiptId:received.receiptId,quantityVersion:'v1',quantity:2,actualTime:{precision:'unknown' as const}}]};
 for(const check of [received,...(['qualified','unqualified'] as const).map(result=>({...received,result,eventId:'record',qualifiedQuantity:null,inspected:true}))]){
  const coverage=packingQualityCoverage(named,[check]);
  expect(coverage.effectiveQuantity).toBe(2);
  expect(coverage.checks[0]).toEqual(check);
  expect(packingQualityCoverage(named,[check],new Map([[check.receiptId,null]])).effectiveQuantity).toBeNull();
 }
 expect(packingQualityCoverage(named,[{...received,eventId:'old',priorInspection:true}]).effectiveQuantity).toBeNull();
});
