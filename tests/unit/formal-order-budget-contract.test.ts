import {describe,expect,it} from "vitest";
import {BudgetDocumentSchema,budgetPublishErrors,calculateBudget} from "../../packages/contracts/src/first-development/digital-budget.js";
import {QuotationConfirmationSchema,compareQuotationBudget,calculateQuotationPricing,calculateQuotationUnitCost} from "../../packages/contracts/src/first-development/digital-quotation.js";
import {confirmedIeBudgetBasis,type ConfirmedIeQuote} from "../../apps/api/src/production-platform/quotation-ie-budget-basis.js";

const line="a0000000-0000-4000-8000-000000000001", person="a0000000-0000-4000-8000-000000000002";
const at="2026-12-08T08:00:00+08:00";
const document=()=>BudgetDocumentSchema.parse({
 fabricType:"合成面料",productCategory:"合成开发样门襟",monthSeries:"P01",currency:"人民币",date:"2026-12-08",
 rows:[{rowId:line,section:"外发工序",category:"IE加工",name:"IE加工单价",specification:"",unit:"件",supplier:"",consumption:"1",unitPrice:"12.50"}],
 freight:"0.0025",cm:"0",salePrice:"",outsourcingScope:"车缝",outsourcingUnitPrice:"12.50",imageAttachmentIds:[],
});
const quotation=()=>QuotationConfirmationSchema.parse({
  customerCode:"SYNTHETIC",expectedVersion:3,customerConfirmedTotal:"37.5075",amountScope:"order_total",quantity:3,
  quantityUnit:"件",currency:"人民币",taxBasis:"excludes_tax",sourceKind:"explicit_customer_confirmation",sourceField:"customerConfirmedTotal",
  templateVersion:"online-quotation-v1",evidenceNote:"合成报价凭证",confirmedAt:at,
});
const quote=():ConfirmedIeQuote=>({
 quote_id:"a0000000-0000-4000-8000-000000000003",version:3,
 document:document(),assembly:{schemaVersion:1,sourceVersion:3,roundNumber:1,fingerprint:"synthetic",
  rows:{[line]:{kind:"ie",sourceRef:"ie:processing",basis:"synthetic",stage:"development"}}},
 assignments:[{rowId:line,technicalAssigneeId:null,priceAssigneeId:person,priceRole:"ie_reviewer"}],
 price_sources:{[line]:{actorId:person,role:"ie_reviewer",version:2,recordedAt:at}},
});
describe("fixed Release commercial invariants",()=>{
 it("compares the exact published cost against compatible tax and frozen PO quantities",()=>{
  expect(calculateBudget(document()).cost).toBe("12.5025");
  expect(compareQuotationBudget(document(),quotation(),3)).toMatchObject({state:"within_limit",budgetComparableTotal:"37.5075"});
  expect(compareQuotationBudget(document(),{...quotation(),customerConfirmedTotal:"37.507499"},3).state).toBe("exceeds");
  expect(compareQuotationBudget(document(),quotation(),4).state).toBe("incomparable");
  expect(compareQuotationBudget(document(),{...quotation(),taxBasis:"includes_tax"},3).state).toBe("incomparable");
 });
 it("keeps original IE row, assignment, actor and per-piece basis",()=>{
  const valid=quote();
  expect(confirmedIeBudgetBasis(valid)).toMatchObject({rowId:line,actorId:person,unitPrice:"12.5",roundNumber:1,sourceVersion:3});
  expect(confirmedIeBudgetBasis({...valid,price_sources:{[line]:{...valid.price_sources[line]!,actorId:"someone-else"}}})).toBeNull();
  expect(confirmedIeBudgetBasis({...valid,assignments:[]})).toBeNull();
  valid.document.rows[0]!.unit="公斤";
  expect(confirmedIeBudgetBasis(valid)).toBeNull();
 });
 it("rejects incomplete drafts and sub-cent IE prices instead of rounding to publish",()=>{
  const incomplete={...document(),outsourcingScope:"",outsourcingUnitPrice:"",date:null};
  expect(budgetPublishErrors(incomplete)).toEqual(expect.arrayContaining(["请填写预算日期","请填写本次实际外发范围","请填写本次实际外发预算价"]));
  const unsupported=quote();
  unsupported.document.rows[0]!.unitPrice="12.501";
  expect(confirmedIeBudgetBasis(unsupported)).toBeNull();
  expect(budgetPublishErrors({...document(),outsourcingUnitPrice:"12.501"})).toContain("外发预算价最多两位有效小数");
 });
 it("does not calculate a customer price from incomplete technical data",()=>{
  const incomplete=document();
  incomplete.rows[0]!.consumption="";
  expect(calculateQuotationUnitCost(incomplete)).toBeNull();
  expect(calculateQuotationPricing(null,{field:"multiplier",value:"110"}).status).toBe("cost_missing");
  expect(calculateQuotationPricing("12.5",{field:"multiplier",value:"120"})).toMatchObject({status:"calculated",customerUnitPrice:"15"});
 });
});
