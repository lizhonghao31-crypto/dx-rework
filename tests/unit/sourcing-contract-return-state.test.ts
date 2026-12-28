import { describe, expect, it } from "vitest";
import { contractReturnState } from "../../apps/api/src/sourcing/contract-return-state.js";
import { sourcingContractReturnBadgeLabel, sourcingContractReturnLabel, sourcingReturnCycleLabel } from "../../apps/web/src/sourcing-contract-return-presentation.js";

const generated = "2026-09-23T02:00:00.000Z";
const due = "2026-09-25T02:00:00.000Z";
const facts = {
  contract_return_monitor_enabled: true,contract_generated_at: generated,
  contract_return_due_at: due,contract_returned_at: null,
  contract_return_overdue_seconds: 0,
};

describe("contract return 48-hour clock", () => {
  it("includes every approved order even while the PDF is pending", () => {
    expect(contractReturnState({ ...facts,contract_return_monitor_enabled: false }, due).contractReturnStatus).toBeNull();
    expect(contractReturnState({ ...facts,contract_generated_at: null,contract_return_due_at: null }, due))
      .toMatchObject({contractReturnMonitoring:true,contractReturnStatus:"pending",contractReturnDueAt:null});
    expect(contractReturnState({ ...facts,contract_generated_at: null,contract_return_due_at: null,
      contract_returned_at:"2026-09-23T01:00:00Z" }, due))
      .toMatchObject({contractReturnMonitoring:true,contractReturnStatus:"returned_on_time",
        contractReturnedAt:"2026-09-23T01:00:00.000Z"});
  });

  it("preserves the original deadline and overdue state on orders first included after their PDF", () => {
    const historic = {...facts,contract_return_catchup:true,contract_return_overdue_seconds:1_000_000};
    expect(contractReturnState(historic, "2026-10-10T00:00:00Z"))
      .toMatchObject({contractReturnStatus:"overdue_pending",contractGeneratedAt:generated,
        contractReturnDueAt:due,contractReturnOverdueHours:277});
    expect(contractReturnState({...historic,contract_returned_at:"2026-10-11T00:00:00Z"}, "2026-10-12T00:00:00Z"))
      .toMatchObject({contractReturnStatus:"returned_late",contractReturnOverdueHours:277});
  });

  it("uses an inclusive deadline and the SQL-calculated Sunday-free overdue duration", () => {
    expect(contractReturnState(facts, due).contractReturnStatus).toBe("pending");
    expect(contractReturnState(facts, "2026-09-25T02:00:01Z")).toMatchObject({
      contractReturnStatus: "overdue_pending",contractReturnOverdueHours: 0,
    });
    expect(contractReturnState({ ...facts,contract_return_overdue_seconds: 21_600 }, "2026-09-25T08:00:00Z").contractReturnOverdueHours).toBe(6);
    expect(contractReturnState({ ...facts,contract_return_overdue_seconds: 21_601 }, "2026-09-25T08:00:01Z").contractReturnOverdueHours).toBe(6);
  });

  it("freezes lateness at the first persisted return, including when checked the next day", () => {
    const returned = { ...facts,contract_returned_at: "2026-09-25T09:00:00Z",contract_return_overdue_seconds:25_200 };
    expect(contractReturnState(returned, "2026-09-26T10:00:00Z")).toMatchObject({
      contractReturnStatus: "returned_late",contractReturnOverdueHours: 7,
      contractReturnedAt: "2026-09-25T09:00:00.000Z",
    });
    expect(contractReturnState({ ...facts,contract_returned_at: due }, "2026-09-26T10:00:00Z").contractReturnStatus).toBe("returned_on_time");
  });

  it("does not include a paused Sunday in a late return's displayed hours", () => {
    const weekend = { ...facts,contract_return_due_at:"2026-09-26T15:00:00Z",
      contract_returned_at:"2026-09-27T08:00:00Z",contract_return_overdue_seconds:3600 };
    expect(contractReturnState(weekend,"2026-09-29T10:00:00Z")).toMatchObject({
      contractReturnStatus:"returned_late",contractReturnOverdueHours:1,
    });
  });
});

describe("contract return evidence quality", () => {
  it("keeps proven endpoints but excludes an unproven interval from status and overdue metrics", () => {
    const unknown=contractReturnState({...facts,time_quality:"unknown",time_reason:"缺原起点",contract_return_overdue_seconds:99999},due);
    expect(unknown).toMatchObject({contractReturnMonitoring:true,contractReturnStatus:null,contractReturnOverdueHours:null,contractReturnTimeQuality:"unknown",contractReturnTimeReason:"缺原起点",contractReturnAsOf:due,contractGeneratedAt:generated});
    expect(sourcingContractReturnBadgeLabel(unknown)).toBe("回签时效未知");
    expect(sourcingContractReturnLabel(unknown)).toBe("回签时效未知");
  });
  it("preserves the complete ordinary audit response without adding a volatile observation field",()=>{
    expect(contractReturnState({...facts,time_quality:"legacy_audit"},due)).toEqual(contractReturnState(facts,due));
  });
  it("does not expose current timing or evidence on the pre-existing hidden history path", () => {
    expect(contractReturnState({...facts,time_quality:"unknown",time_reason:"current scene",contract_return_monitor_enabled:false},due)).toEqual({contractReturnMonitoring:false,contractReturnStatus:null,contractGeneratedAt:null,contractReturnDueAt:null,contractReturnedAt:null,contractReturnOverdueHours:null});
  });
});

describe("contract return wording", () => {
  it("distinguishes unreturned lateness from a late signed contract", () => {
    expect(sourcingContractReturnBadgeLabel({contractReturnStatus:"overdue_pending",contractReturnOverdueHours:0})).toBe("逾期 <1 小时");
    expect(sourcingContractReturnBadgeLabel({contractReturnStatus:"returned_late",contractReturnOverdueHours:7})).toBe("逾期回签 7 小时");
    expect(sourcingContractReturnLabel({contractReturnStatus:"returned_late",contractReturnOverdueHours:7})).toBe("逾期回签 7 小时");
  });
});

describe("contract return cycle and document scope",()=>{
  const row=(signedContractVersion:number|null,submittedAt=due)=>({signedContractVersion,submittedAt,revision:1,uploadedByName:"TEST",signedContractDocumentId:null,signedContractNumber:null,attachments:[]});
  const state={contractReturnedAt:due,contractReturnStatus:"returned_on_time" as const,contractReturnOverdueHours:0};
  it("attributes the cycle to its first signed version, never the latest upload",()=>{
    const first=row(2);
    expect(sourcingContractReturnBadgeLabel(state)).toBe("按时回签");
    expect(sourcingReturnCycleLabel({...state,contractReturnCycleId:"test",contractReturnedAt:null,contractReturnStatus:"pending"})).toBe("本次合同回签时效 · 合同待回签");
    expect(sourcingReturnCycleLabel({...state,versions:[row(3,"2026-09-26T02:00:00.000Z"),first]})).toBe("本轮首次回签 · V2 · 按时");
    expect(sourcingReturnCycleLabel({...state,contractReturnStatus:"returned_late",contractReturnOverdueHours:2,versions:[first]}))
      .toBe("本轮首次回签 · V2 · 逾期回签 2 小时");
  });
  it("does not guess a version from unbound, hidden, ambiguous or projected times",()=>{
    for(const versions of [[],[row(null)],[row(3,generated)],[row(2),row(3)]]){
      expect(sourcingReturnCycleLabel({...state,versions})).toBe("本轮首次回签 · 按时");
    }
    expect(sourcingReturnCycleLabel({...state,versions:[row(2)],contractReturnTimeQuality:"business_projection"})).not.toContain("V2");
    expect(sourcingReturnCycleLabel({...state,versions:[row(2)],contractReturnStatus:null,contractReturnTimeQuality:"unknown"})).toContain("时效未知");
  });
});
