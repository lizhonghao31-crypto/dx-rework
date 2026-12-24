import {isDeepStrictEqual} from 'node:util';
import {BudgetDocumentSchema,isWashingBudgetRow,type BudgetDocument,type BudgetRow} from '@dx-rework/contracts/digital-budget';
import {quotationExact} from '@dx-rework/contracts/digital-quotation';
import {ApplicationError} from '../platform/errors.js';

const normalized=(text:string)=>text.normalize('NFKC').replace(/\s/g,'').toLowerCase();
const sameExpense=(a:BudgetRow,b:BudgetRow)=>a.section===b.section&&normalized(a.name)!==''&&
 normalized(a.name)===normalized(b.name)&&normalized(a.specification)===normalized(b.specification)&&
 normalized(a.supplier)===normalized(b.supplier);

// Row IDs identify adopted sources. Amounts never identify a service. Additional
// costs remain editable, but cannot clone a source under a new budget row ID.
export function costSourceIssue(doc:BudgetDocument,source:BudgetDocument){
 const original=new Map(source.rows.map(row=>[row.rowId,row]));
 const actual=new Map(doc.rows.map(row=>[row.rowId,row]));
 if(actual.size!==doc.rows.length||original.size!==source.rows.length)return '预算或报价有重复明细，请核对来源';
 for(const row of source.rows){
  const item=actual.get(row.rowId),label=row.name||row.category;
  if(!item)return '预算缺少原报价明细：'+label;
  if(!item.unit.trim()||!row.unit.trim())return label+'缺少计价单位';
  if(!item.consumption||!row.consumption||quotationExact(item.consumption)<=0n||quotationExact(row.consumption)<=0n)
   return label+'缺少有效单件用量';
  if(!item.unitPrice||!row.unitPrice)return label+'缺少单价';
  if(!isDeepStrictEqual(row,item))return label+'与原报价不一致，须沿用原报价明细';
 }
 if(doc.cm&&quotationExact(doc.cm)!==0n)return 'IE 加工费已计入，不能再填 CM 加工费';
 for(const item of doc.rows){
  if(original.has(item.rowId))continue;
  if(item.unitBasis||item.productionScope||item.poPrices||item.section==='外发工序'&&[item.category,item.name].some(value=>/^(ie|cm)(加工)?(单价|费|价)?$/.test(normalized(value)))||
   source.rows.some(row=>sameExpense(item,row)||isWashingBudgetRow(row)&&isWashingBudgetRow(item)))
   return (item.name||item.category)+'与原报价重复，请核对这项费用';
 }
 return null;
}
export function assertCostSource(doc:BudgetDocument,source:BudgetDocument|null|undefined){
 const issue=source?costSourceIssue(doc,source):'预算缺少已采用的原报价依据';
 if(issue)throw new ApplicationError('BUDGET_CONFLICT',issue,409);
}

// Rebase only tracked source rows, preserving original attachments, freight and
// independently entered costs. Never claim a manual row by coincidental ID.
export function refreshCostRows(doc:BudgetDocument,previous:BudgetDocument,current:BudgetDocument,unitPrice:string){
 const tracked=new Set(previous.rows.map(row=>row.rowId));
 const extra=doc.rows.filter(row=>!tracked.has(row.rowId));
 const parsed=BudgetDocumentSchema.safeParse({...doc,outsourcingUnitPrice:unitPrice,salePrice:'',rows:[...current.rows,...extra]});
 return parsed.success?parsed.data:null;
}
