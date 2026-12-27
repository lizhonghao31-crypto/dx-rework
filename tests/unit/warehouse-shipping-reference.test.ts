import {describe,expect,it,vi} from 'vitest';
import {quotationExact as q} from '@dx-rework/contracts/digital-quotation';
import type {ActiveWarehouseInstructionDemand} from '../../apps/api/src/production-platform/warehouse-instruction-demand.js';
import {stockBalances,move,type StockLot} from '../../apps/api/src/production-platform/accessory-stock.js';
import {issueStock,shippingOptions,stockOptions} from '../../apps/api/src/production-platform/accessory-stock-issue.js';

const id='instruction-row',owner={sourceId:'original',materialId:'original-row',lineId:null};
const position={sourceId:'order',materialId:'button',lineId:'black'};
const at='2026-12-24T03:00:00Z';
const active:ActiveWarehouseInstructionDemand={version:1,demand:{sourceId:'order',tracked:[id],
 lines:[{lineId:'black',pieces:40},{lineId:'blue',pieces:60}],rows:[{
  instructionMaterialId:id,sourceMaterialId:'button',supplierId:'supplier',fingerprint:'item',unit:'粒',
  perPiece:'2',unitBasis:{purchase:'包',stock:'粒',usage:'粒',stockPerPurchase:'20'}
 }]}};
function batch():StockLot{
 return {owner,id:'stock',product:{sku:'sku',unit:'粒',factor:'20',price:'7',name:'纽扣',color:'黑',specification:'12 mm',
   supplier:'供方',supplierId:'supplier',purchase:'包',at,recordId:'original',version:1,proof:[],fingerprint:'item'},
  received:q('100'),issued:0n,held:0n,returned:0n,allocations:[],valid:true,events:[]};
}
const original=(unit:string,required:string,sent:string,remaining:string,lines:string[])=>({
 option:{lineId:null,scopeRef:'whole',poLabel:'共享物料',unit,required,remaining,lots:lines.map((quantity,index)=>({
  receipt:{recordId:'prior',version:index+1},remaining:{unit,quantity},occurredAt:at}))},
 ledger:{dispatched:{unit,quantity:sent}}
});

describe('warehouse shipping references',()=>{
 it('keeps physical stock separate from the allowed quantity and counts only actual net issues for this PO',async()=>{
  const db={query:vi.fn().mockResolvedValue({rows:[]})},lot=batch(),other={...position,sourceId:'other'};
  const post=(who:typeof position,kind:'hold'|'issue'|'return',value:string)=>move(db,'operator',lot,who,kind,q(value),{at});
  await post(position,'hold','80');
  await post(other,'hold','15');await post(other,'issue','10');
  await post(position,'issue','30');await post(position,'return','10');
  const choices=stockOptions([lot],active,()=>true).get(id)!;
  const originalHash=choices[0]!.option.scopeRef;
  const [black,blue]=shippingOptions(active,id,[],choices);
  expect(black).toMatchObject({scopeRef:originalHash,remaining:'50',reference:{lineId:'black',unit:'粒',outstanding:'60',sent:'20'},
   lots:[{onHand:'70',remaining:{quantity:'50'}}]});
  expect(blue).toMatchObject({lots:[],reference:{lineId:'blue',unit:'粒',outstanding:'120',sent:'0'}});
  expect(stockBalances([lot])[0]).toMatchObject({onHand:'70',held:'55',free:'15'});
  expect(choices[0]!.option).not.toHaveProperty('reference');
  const scope={scopeRef:originalHash,lineId:'black',allocations:[{receipt:black!.lots[0]!.receipt,quantity:'51'}]};
  await expect(issueStock(db,'operator',choices,{materialId:id,quantity:51,unit:'粒',scope},at,'issue')).rejects.toThrow();
  expect(lot.issued).toBe(q('30'));
 });
 it('shows the shared fabric demand only once, independent of the quantity on each physical receipt',()=>{
  const [row]=shippingOptions(undefined,id,[original('米','8','3','2.5',['1.1','1.4'])],[]);
  expect(row).toMatchObject({reference:{lineId:null,unit:'米',sent:'3',outstanding:'5'},lots:[{onHand:'1.1'},{onHand:'1.4'}]});
 });
 it('combines prior shared issues and net PO issues once in stock units without rewriting any batch',()=>{
  const lot=batch();
  lot.allocations=[{...position,held:q('30'),issued:q('20')},{...position,lineId:'blue',held:q('10'),issued:q('15')}];
  lot.issued=q('35');lot.held=q('40');
  const choices=stockOptions([lot],active,()=>true).get(id)!;
  const rows=shippingOptions(active,id,[original('包','10','1','1',['1'])],choices);
  expect(rows).toHaveLength(3);
  for(const row of rows)expect(row.reference).toEqual({lineId:null,unit:'粒',sent:'55',outstanding:'145'});
  expect(rows.map(r=>[r.unit,r.lots[0]!.onHand])).toEqual([['包','1'],['粒','65'],['粒','65']]);
 });
});
