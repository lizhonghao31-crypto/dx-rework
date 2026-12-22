import {it,expect} from 'vitest';
import {remainingCraftScope,checkedRange} from '../../apps/api/src/production-platform/production-craft-scope.js';
import {factoryStepLedger,directCraftLimits} from '../../apps/api/src/production-platform/factory-step-ledger.js';
import {calculateBudget} from '../../packages/contracts/src/digital-budget.js';
import type {BatchFact} from '../../apps/api/src/production-platform/factory-batch-ledger.js';
const black={lineId:'blk',quantity:40,poNumber:'B',color:'黑'},blue={lineId:'blu',quantity:60,poNumber:'L',color:'蓝'};
const lines=[black,blue],selected=['blu'],scope=remainingCraftScope(lines,lines,selected,new Map([['blu',10]]))!;
const fact=(kind:string,quantity:number):BatchFact=>({kind,occurred_at:null,fact_id:kind,payload:{stepRef:'p',lines:[{lineId:'blu',quantity}]}});
it('S09 keeps ten pieces of work in progress and only removes unspent fees from the blue PO',()=>{
 expect(scope).toEqual({total:100,lines:[black,{...blue,quantity:10}]});
 const common={category:'',name:'',specification:'',unit:'',supplier:''};
 const budget=calculateBudget({rows:[
  {...common,rowId:'印花',section:'外发工序',consumption:'1',unitPrice:'3',productionScope:scope},
  {...common,rowId:'纽扣',section:'辅料',consumption:'4',unitPrice:'0.35',productionScope:{total:100,lines:[black]}}
 ],cm:'44',freight:'0',salePrice:'50'});
 expect(budget).toMatchObject({orderCost:'4606',pieces:100,cost:'46.06',profit:'3.94',rows:[{orderAmount:'150'},{orderAmount:'56'}]});
 expect(()=>remainingCraftScope(lines,scope.lines,selected,new Map([['blu',10]]))).toThrow('没有可取消');
 expect(()=>remainingCraftScope(lines,scope.lines,selected,new Map([['blu',11]]))).toThrow('超过');
 expect(()=>checkedRange(scope,[black,{...blue,color:'红'}])).toThrow('变化');
});
it('S09 warehouse excludes uninspected returns, never borrows across POs or skips another required operation',()=>{
 const first=fact('工艺发出',10),facts=[first,{...fact('工艺回仓',10),payload:{...first.payload,sendFactId:first.fact_id}}];
 const ledger=factoryStepLedger(lines,facts,[],[{stepId:'p',sequence:1,craftKind:'printing'}],new Map([['printing',scope]]));
 expect(ledger.sendable[0]!.lines).toEqual([{lineId:'blk',remaining:40},{lineId:'blu',remaining:0}]);
 expect(ledger.canDispatch).toBe(false);
 expect(directCraftLimits(lines,facts,[scope])).toEqual([{lineId:'blu',remaining:50}]);
 expect(directCraftLimits(lines,[...facts,fact('仓库实际发厂',40)],[scope])).toEqual([{lineId:'blu',remaining:10}]);
 expect(directCraftLimits(lines,facts,[scope,undefined])).toEqual([]);
 expect(directCraftLimits(lines,facts,[scope,{total:100,lines:[blue]}])).toEqual([]);
});
const steps=[{stepId:'p',sequence:1,craftKind:'printing' as const},{stepId:'e',sequence:2,craftKind:'embroidery' as const}];
const scoped=new Map([['printing',{total:100,lines:[black]}],['embroidery',{total:100,lines:[blue]}]]);
it('S09 uses the first and last applicable step of each actual PO, never a sibling QC',()=>{
 const start=factoryStepLedger(lines,[],[],steps,scoped);
 expect(start.sendable[1]!.lines).toEqual([{lineId:'blk',remaining:0},{lineId:'blu',remaining:60}]);
 const movement=(id:string,kind:string,stepRef:string,row:typeof black,ref?:string):BatchFact=>({
  fact_id:id,occurred_at:null,kind,payload:{stepRef,lines:[row],...(ref?{sendFactId:ref}:{})}});
 const facts=[movement('ps','工艺发出','p',black),movement('pr','工艺回仓','p',black,'ps'),
  movement('es','工艺发出','e',blue),movement('er','工艺回仓','e',blue,'es')];
 const qc=[{return_fact_id:'pr',line_id:'blk',result:'合格',checked_at:'2026-12-21T01:15:00Z'}];
 const checked=factoryStepLedger(lines,facts,qc,steps,scoped);
 expect(checked.batches.find(b=>b.factId==='pr')?.rows[0]?.allowDispatch).toBe(true);
 expect(checked.batches.find(b=>b.factId==='er')?.rows[0]?.allowDispatch).toBe(false);
 expect(checked.canDispatch).toBe(true);
 const sent={...movement('pd','仓库实际发厂','p',black),payload:{stepRef:'p',returnFactId:'pr',lines:[black]}};
 const once=factoryStepLedger(lines,[...facts,sent],qc,steps,scoped);
 expect(once.totals.map(r=>r.remaining)).toEqual([0,60]);
 expect(once.canDispatch).toBe(false);
});
