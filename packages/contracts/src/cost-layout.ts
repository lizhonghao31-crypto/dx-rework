import {fixedRatio} from './auxiliary-catalog.js';
import {calculateBudget,budgetDisplayAmount,type BudgetRow} from './digital-budget.js';
import type {CostReview} from './digital-quotation.js';

export type CostCell={text:string;numeric?:string;span:number;kind:'plain'|'amount'|'total'|'title'|'label'|'image';rowId?:string};
// Excel and the internal print view share the same slots and frozen sources.
export function costLayout(review:CostReview){
 const s=review.snapshot;
 const rows:CostCell[][]=[];
 const text=(value:string,span=1,kind:CostCell['kind']='plain'):CostCell=>({text:value,span,kind});
 const label=(v:string,span=1)=>text(v,span,'label');
 const price=(v:string|undefined,span=1,yellow=false):CostCell=>v?
  {text:budgetDisplayAmount(v),numeric:v,span,kind:yellow?'total':'amount'}:text('—',span);
 const percent=(v:string)=>v?budgetDisplayAmount(v)+'%':'—';
 const unit=(items:BudgetRow[])=>calculateBudget({rows:items,freight:'0',cm:'0',salePrice:''},
  s.pieces?{quantity:s.pieces,total:'0'}:undefined).cost;
 const position=(r:BudgetRow)=>r.category==='本款费用'?0:r.category==='IE加工'?2:r.category==='尾部'?3:1;
 const raw=s.rows.filter(r=>r.section!=='外发工序'||r.category==='另加损耗');
 const fees=s.rows.filter(r=>r.section==='外发工序'&&r.category!=='另加损耗').sort((a,b)=>position(a)-position(b));
 const materials=raw.filter(r=>r.section!=='外发工序');
 const day=new Date(Date.parse(review.submittedAt)+8*3600000).toISOString().slice(0,10);
 const round=s.sheet.roundNumber;
 rows.push([text('成本核价单',11,'title')],
  [label('成本单号'),text(s.number+' · v'+review.revision,2),label('款号'),text(s.style,4),text('',3,'image')],
  [label('品牌'),text(s.customer,2),label('名称'),text(s.name,4)],
  [label('颜色'),text(s.colors||'—',2),label('核价日期'),text(day,4)],
  [label('板类'),text(round===1?'头版':'复版 '+(round-1),2),label('成本合计'),price(s.cost,4,true)],
  [label('利润'),price(s.profit,1,true),label('利润率%'),text(percent(s.profitRate),1,'total'),label('报价'),price(s.net,3,true)],
  [label('未税价'),price(s.net),label('税率'),text(s.rate?s.rate+'%':'—'),label('含税价'),price(s.gross??undefined,2),
   label('报价倍率',2),text(percent(s.multiplier),2)],
  [text('成本明细',11,'title')],[label('原料类型',2),label('成本合计',3),label('其他费用类型',3),label('费用金额',3)]);
 const groups=['尾部辅料','面料','车缝辅料','另加损耗'];
 for(let index=0;index<Math.max(4,fees.length);index++){
  const group=groups[index],fee=fees[index];
  const items=raw.filter(r=>(s.sheet.materials[r.rowId]?.group??r.category)===group);
  const detail=fee?.poPrices?.map(p=>p.color+' '+p.quantity+' × '+p.unitPrice).join(' / ')||
   fee?.productionScope?.lines.map(p=>p.color+' '+p.quantity+' 件').join(' / ');
  const left=text(group?(group==='另加损耗'?'另加损耗（合计）':group):'',2);
  if(group==='另加损耗'&&items[0])left.rowId=items[0].rowId;
  const right=text((fee?.category==='IE加工'?'车缝':fee?.name??'')+(detail?' · '+detail:''),3);
  if(fee)right.rowId=fee.rowId;
  rows.push([left,group?price(unit(items),3):text('',3),right,fee?price(unit([fee]),3):text('',3)]);
 }
 rows.push([text('合计',2,'total'),price(unit(raw),3,true),text('合计',3,'total'),price(unit(fees),3,true)],
  [text('单件用量',11,'title')],
  ['物料类型','物料名称','成分','颜色','规格','单件用量','单价','换算\n采购转库存','换算\n库存转用量','金额','供应商'].map(n=>label(n)));
 for(const r of materials){
  const m=s.sheet.materials[r.rowId]!,b=r.unitBasis;
  const selection=r.productionScope?.lines.map(p=>p.color+' '+p.quantity+'件').join(' / ');
  rows.push([text(m.group),{...text(r.name+(selection?' · '+selection:'')),rowId:r.rowId},
   text(m.composition),text(m.color),text(r.specification),text(r.consumption+(b?.usage??r.unit)),text(r.unitPrice+'/'+r.unit),
   text(b?b.stockPerPurchase??fixedRatio(b.purchase,b.stock)??'—':'1'),
   text(b?b.usagePerStock??fixedRatio(b.stock,b.usage)??'—':'1'),price(unit([r])),text(r.supplier)]);
 }
 const volume=s.pieces?`${s.pieces} 件 · 整单成本 ${budgetDisplayAmount(s.orderCost!)} 元`:'未下单 · 按单件核价';
 rows.push([text(`核价 v${review.revision} · 客户确认报价 v${review.confirmationVersion} · ${volume} · 元 / 件 · 对客${s.taxBasis==='includes_tax'?'含税':'未税'}`,11,'label')]);
 for(const line of s.lines)rows.push([text(`${line.poNumber} · ${line.color} · ${line.quantity} 件`,11)]);
 return rows;
}
