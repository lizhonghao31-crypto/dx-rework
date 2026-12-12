import {describe,expect,it} from "vitest";
import {
  DigitalOrderCreateSchema,
  customerOrderDateError,
  formalCommitmentFacts,
  formalPoDateIssues,
  initialCustomerDateErrors,
  initialCustomerOrderInput,
  minimumInitialCustomerDate,
  type DigitalOrderInput,
  type InitialCustomerOrderDraft,
} from "../../packages/contracts/src/first-development/digital-production.js";

const line=(poNumber:string,color:string)=>({
  poNumber,formalStyleNo:poNumber,temporaryStyleNo:"DEV-SYNTHETIC",color,colorForeign:null,
  deliveryDate:"2027-01-07",sizes:[{size:"S",quantity:2},{size:"M",quantity:3}],
});
const input=()=>({
  customerCode:"SYNTHETIC",productGroup:"男装" as const,designStyleNo:"DEV-SYNTHETIC",temporaryStyleNo:null,
  orderDate:"2026-12-08",contractDeliveryDate:"2027-01-07",lines:[line("PO-A","蓝"),line("PO-B","绿")],
});

describe("fixed Release formal PO contract",()=>{
  it("uses the same PO aliases and normalized per-size facts for a replay, not the approval or actor metadata",()=>{
    const original=DigitalOrderCreateSchema.parse(input());
    const changed:DigitalOrderInput={...original,shortLeadApprovalId:"a0000000-0000-4000-8000-000000000001",
      lines:[...original.lines].reverse().map(({poNumber, ...p})=>({...p,poNumber:null,formalPoNo:poNumber,sizes:[...p.sizes].reverse().map(size=>({...size}))}))};
    expect(formalCommitmentFacts(changed)).toEqual(formalCommitmentFacts(original));
    changed.lines[0]!.sizes[0]!.quantity+=1;
    expect(formalCommitmentFacts(changed)).not.toEqual(formalCommitmentFacts(original));
  });
  it("does not allow mixed aliases, duplicate PO or colors, contradictory dates, or repeated sizes",()=>{
    const base=input();
    for(const lines of [
      [{...line("PO-A","蓝"),formalStyleNo:"OTHER"}],
      [line("PO-A","蓝"),line(" po-a ","绿")],
      [line("PO-A","Blue"),line("PO-B"," blue ")],
      [{...line("PO-A","蓝"),customerWarehouseArrivalDate:"2027-01-08"}],
      [{...line("PO-A","蓝"),sizes:[{size:" S ",quantity:1},{size:"S",quantity:1}]}],
    ]) expect(DigitalOrderCreateSchema.safeParse({...base,lines}).success).toBe(false);
  });
  it("separates incomplete draft quantities from confirmed integer pieces and detects missing promised dates",()=>{
    const draft:InitialCustomerOrderDraft={...input(),lines:[{...line("PO-A","蓝"),deliveryDate:null,
      sizes:[{size:"S",quantity:"2"},{size:"M",quantity:""}]}]};
    expect(initialCustomerOrderInput(draft).lines[0]?.sizes).toEqual([{size:"S",quantity:2}]);
    expect(formalPoDateIssues(initialCustomerOrderInput(draft).lines)).toEqual([{index:0,message:"PO 1（PO-A）：请填写有效的客户要求交货日期"}]);
    for(const quantity of ["1.1","-1","10000001",""]) {
      draft.lines[0]!.sizes[0]!.quantity=quantity;
      expect(()=>initialCustomerOrderInput(draft)).toThrow();
    }
  });
  it("uses Beijing business day for future orders and short-customer-date detection across the year",()=>{
    const minimum=minimumInitialCustomerDate(new Date("2026-12-08T16:01:00Z"));
    expect(minimum).toBe("2027-01-08");
    expect(customerOrderDateError("2026-12-10","2026-12-09")).toContain("2026-12-09");
    expect(customerOrderDateError("2026-12-09","2026-12-09")).toBeNull();
    expect(initialCustomerDateErrors([line("PO-A","蓝")],minimum)).toEqual([
      "PO 1 出货日期须填写 2027-01-08 或之后的日期（不足30自然日须老板或Root特批）",
    ]);
    expect(initialCustomerDateErrors([{...line("PO-A","蓝"),deliveryDate:minimum}],minimum)).toEqual([]);
  });
});
