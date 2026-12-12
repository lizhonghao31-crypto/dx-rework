import { describe, expect, it, vi } from "vitest";
import type { PoolClient } from "pg";
import { effectivePackingQuantity, readC3PackingDelivery } from "../../apps/api/src/receiving/c3-packing-delivery.js";

describe("native garment QC meets original physical packing",()=>{
  const a={receiptId:"one",orderId:"mother",productionId:"original-production",lineId:"po2",
    poNumber:"PO-2",cuttingOrderId:"cut2",quantity:2,qualifiedQuantity:1 as number|null};
  const b={...a,receiptId:"two",qualifiedQuantity:null as number|null};
  const head={cuttingOrderId:"cut2",receivedQuantity:4,packingQuantity:2,packingRevisionId:"physical-revision",
    receivingBatchId:"physical-action-batch"};
  const read=(facts:object[],heads:object[]=[head])=>{
    const query=vi.fn().mockResolvedValueOnce({rows:[{id:"cut2"}]}).mockResolvedValueOnce({rows:facts})
      .mockResolvedValueOnce({rows:heads});
    return {query,project:()=>readC3PackingDelivery({query} as unknown as Pick<PoolClient,"query">,
      "original-production",["one","two"])};
  };

  it("does not count the uninspected second receipt or cap the original physical count",async()=>{
    const good=read([a,b],[{...head,packingQuantity:1}]);
    expect(await good.project()).toEqual([{...head,packingQuantity:1,lineId:"po2",poNumber:"PO-2",
      inspectedQuantity:2,qualifiedQuantity:1,effectiveQuantity:1,status:"covered"}]);
    expect(good.query.mock.calls[1]?.[1]).toEqual([["cut2"]]);
    const pending=read([a,b]);
    expect(await pending.project()).toMatchObject([{...head,inspectedQuantity:2,qualifiedQuantity:1,
      effectiveQuantity:null,status:"pending_review"}]);
  });

  it("restores coverage without replacing the physical revision and never requires every piece to pass",async()=>{
    expect(await read([a,{...b,qualifiedQuantity:1}]).project()).toMatchObject([
      {...head,inspectedQuantity:4,qualifiedQuantity:2,effectiveQuantity:2,status:"covered"},
    ]);
    expect(await read([a,b],[{...head,packingQuantity:null,packingRevisionId:null}]).project()).toMatchObject([
      {packingQuantity:null,packingRevisionId:null,effectiveQuantity:0,status:"unrecorded"},
    ]);
  });

  it("never borrows another line, order or execution's coverage, counts a duplicate, or presumes an incomplete scope",async()=>{
    for(const foreign of [{lineId:"other-po"},{orderId:"other-order"},{productionId:"other-execution"},{receiptId:"one"}]){
      expect(await read([a,{...b,...foreign,qualifiedQuantity:2}]).project()).toEqual([]);
    }
    expect(await read([a],[{...head,packingQuantity:1}]).project()).toMatchObject([
      {packingQuantity:1,effectiveQuantity:null,status:"pending_review"},
    ]);
  });

  it("holds uncertain coverage instead of manufacturing delivery, including impossible quantities",()=>{
    expect(effectivePackingQuantity(null,4,null)).toBeNull();
    expect(effectivePackingQuantity(0,4,null)).toBe(0);
    expect(effectivePackingQuantity(2,4,null)).toBeNull();
    expect(effectivePackingQuantity(2,4,{receivedQuantity:5,inspectedQuantity:4,qualifiedQuantity:4})).toBeNull();
    expect(effectivePackingQuantity(2,4,{receivedQuantity:4,inspectedQuantity:2,qualifiedQuantity:3})).toBeNull();
    expect(effectivePackingQuantity(2,4,{receivedQuantity:4,inspectedQuantity:5,qualifiedQuantity:3})).toBeNull();
  });
});
