import { describe, expect, it } from "vitest";
import { c3ReceivingBalance, c3ReceivingKey } from "../../apps/api/src/receiving/c3-garment-receiving.js";

describe("original native garment receiving identity and balance", () => {
  const ids = Array.from({length:5}, (_,i)=>`12345678-1234-4123-8123-12345678900${i}`);
  it("requires all five original identities, not a style suffix or loose PO",()=>{
    expect(c3ReceivingKey(JSON.stringify(ids))).toEqual(ids);
    expect(c3ReceivingKey(JSON.stringify([...ids.slice(0,4),"PO-001"]))).toBeNull();
    expect(c3ReceivingKey(JSON.stringify(ids.slice(0,4)))).toBeNull();
    expect(c3ReceivingKey(JSON.stringify({...ids}))).toBeNull();
  });
  const balance={expectedQuantity:4,received:0,batchCount:0,unqualifiedCount:0,shippedOn:"2026-12-10"};
  it("does not allow receipt just because the cut pieces were dispatched",()=>{
    expect(c3ReceivingBalance({...balance,shippedOn:null})).toEqual({status:"in_production",remaining:4});
  });
  it("uses effective same-PO receipts, leaves zero remaining on exact and excess receipts",()=>{
    expect(c3ReceivingBalance({...balance,received:2})).toEqual({status:"receivable",remaining:2});
    expect(c3ReceivingBalance({...balance,received:4})).toEqual({status:"collected",remaining:0});
    expect(c3ReceivingBalance({...balance,received:5})).toEqual({status:"over_received",remaining:0});
  });
  it("leaves historical conflicting batches or a receipt without qualified identity unresolved",()=>{
    expect(c3ReceivingBalance({...balance,batchCount:2})).toEqual({status:"unresolved",remaining:null});
    expect(c3ReceivingBalance({...balance,unqualifiedCount:1})).toEqual({status:"unresolved",remaining:null});
  });
});
