import type { SourcingCaseSummary, SourcingContractReturnResponse } from "@dx-rework/contracts";

export function sourcingContractReturnLabel(
  state: Pick<SourcingContractReturnResponse,"contractReturnStatus"|"contractReturnOverdueHours"|"contractReturnTimeQuality">,
): string {
  if(state.contractReturnTimeQuality==="unknown")return "回签时效未知";
  const hours=state.contractReturnOverdueHours;
  const suffix=hours === null ? "" : hours < 1 ? "<1 小时" : `${hours} 小时`;
  switch(state.contractReturnStatus) {
    case "pending": return "合同待回签";
    case "returned_on_time": return "按时回签";
    case "overdue_pending": return `逾期 ${suffix}`;
    case "returned_late": return `逾期回签 ${suffix}`;
    default: return "";
  }
}

// One short badge beside the style number; details retain the full wording.
export function sourcingContractReturnBadgeLabel(
  state: Pick<SourcingCaseSummary,"contractReturnStatus"|"contractReturnOverdueHours"|"contractReturnTimeQuality">,
): string | null {
  if(state.contractReturnTimeQuality==="unknown")return "回签时效未知";
  const hours=state.contractReturnOverdueHours;
  const elapsed=hours == null || hours < 1 ? "<1 小时" : `${hours} 小时`;
  switch(state.contractReturnStatus) {
    case "pending": return "待回签";
    case "returned_on_time": return "按时回签";
    case "overdue_pending": return `逾期 ${elapsed}`;
    case "returned_late": return `逾期回签 ${elapsed}`;
    default: return null;
  }
}

// The SLA is tied to the first valid return of the cycle, even after a style
// amendment. A projected business clock cannot identify an audit timestamp.
export function sourcingReturnCycleLabel(state: Pick<SourcingContractReturnResponse,
  "contractReturnStatus"|"contractReturnOverdueHours"|"contractReturnTimeQuality"|"contractReturnedAt"|"versions"|"contractReturnCycleId">): string {
  const label = sourcingContractReturnLabel(state);
  if (!state.contractReturnedAt || state.contractReturnTimeQuality === "unknown") {
    return `${state.contractReturnCycleId ? "本次合同回签时效" : "首次回签时效"} · ${label}`;
  }
  const matches = state.contractReturnTimeQuality && state.contractReturnTimeQuality !== "legacy_audit"
    ? [] : state.versions?.filter(row => row.submittedAt === state.contractReturnedAt) ?? [];
  const version = matches.length === 1 ? matches[0]?.signedContractVersion : null;
  return `本轮首次回签${version ? ` · V${version}` : ""} · ${state.contractReturnStatus === "returned_on_time" ? "按时" : label}`;
}
