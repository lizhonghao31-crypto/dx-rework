import { type ReworkWorkTasksResponse, type WholeOrderReviewResponse } from "@dx-rework/contracts";
import { formatBusinessDecimal } from "@dx-rework/contracts/business-display";
import { Button, InsetField } from "@dx-rework/ui";
import { useState } from "react";

type Report = WholeOrderReviewResponse["reports"][number];
type Task = ReworkWorkTasksResponse["tasks"][number];

export function individualReports(task: Task, review: WholeOrderReviewResponse | null): Report[] {
  if (!review?.canCorrectDuringReporting || !review.canReview || review.reworkStatus !== "in_progress"
    || review.reworkOrderId !== task.reworkOrderId || task.status !== "active"
    || task.mode !== "individual" || task.members.length !== 1 || task.remainingQuantity !== 0) return [];
  return review.reports.filter(report => !report.rejected && report.assignmentMode === "individual"
    && report.workTaskId === task.workTaskId && report.configurationItemId === task.configurationItemId
    && report.executionKind === task.executionKind && report.members.length === 1
    && report.members[0]!.personId === task.members[0]!.personId);
}

export type ActiveCorrections = {
  review: WholeOrderReviewResponse;
  busy: boolean;
  save: (report: Report, quantity: number) => Promise<void>;
};

export function ActiveReportCorrection({ report, busy, save }: Pick<ActiveCorrections,"busy" | "save"> & { report: Report }) {
  const [value, setValue] = useState(String(report.effectiveQuantity));
  const valid = /^\d+$/.test(value) && Number.isSafeInteger(Number(value)) && Number(value) > 0;
  return <div className="n04-correction">
    <span>原报 {formatBusinessDecimal(report.actualQuantity)} 件 · 有效 {formatBusinessDecimal(report.effectiveQuantity)} 件</span>
    <InsetField label={`${report.members[0]!.displayName}有效数量`} type="number" inputMode="numeric" min="1" step="1"
      value={value} onChange={event => setValue(event.target.value)} disabled={busy} />
    <Button variant="primary" disabled={busy || !valid || Number(value) === report.effectiveQuantity}
      onClick={() => void save(report, Number(value))}>保存修正</Button>
    {!valid && <small role="status">有效数量须为正整数。</small>}
  </div>;
}
