import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { WholeOrderReviewResponse, WorkTaskResponse } from "@dx-rework/contracts";
import { ActiveReportCorrection, individualReports } from "../../apps/web/src/active-report-correction.js";
import { WholeOrderReviewPanel } from "../../apps/web/src/whole-order-review-panel.js";

const task: WorkTaskResponse = {
  workTaskId: "task", reworkOrderId: "order", configurationItemId: "process", processName: "修袖",
  pricingUnit: "piece", executionKind: "worker", plannedQuantity: 10, unitPrice: 1, mode: "individual",
  version: 1, status: "active", canSubmitReport: false, members: [{ personId: "a", displayName: "甲", personType: "internal" }],
  submittedQuantity: 50, remainingQuantity: 0,
};
const report: WholeOrderReviewResponse["reports"][number] = {
  workReportId: "report", workTaskId: "task", configurationItemId: "process", actualQuantity: 50,
  effectiveQuantity: 45, corrected: true, correctionVersion: 1, correctedBy: "tail", correctedAt: "2026-12-31T07:30:45Z",
  completedAt: "2026-12-31T07:30:00Z", submittedBy: "a", assignmentMode: "individual", executionKind: "worker",
  members: task.members, rejected: false, rejectedPersonId: null, rejectionReason: null, resubmitsWorkReportId: null,
};
const review: WholeOrderReviewResponse = {
  reworkOrderId: "order", reworkStatus: "in_progress", orderVersion: 5, canReview: true, canCorrectDuringReporting: true,
  canIeReview: false, canAdjustQuantity: false, canConfirmQuantity: false, canReviewQuantityIncrease: false,
  unifiedExecutionRequired: true, tailInspectionRequired: false, processes: [], reports: [report], adjustments: [],
  temporaryWorkers: [], reviewId: null, finalConfirmation: null,
};

it("edits only the active personal report from the current garment receipt review", () => {
  expect(individualReports(task, review)).toEqual([report]);
  for (const patch of [{ canCorrectDuringReporting: false }, { canReview: false }, { reworkOrderId: "other" },
    { reworkStatus: "pending_order_review" as const }, { reports: [{ ...report, rejected: true }] },
    { reports: [{ ...report, assignmentMode: "collective" as const }] },
    { reports: [{ ...report, configurationItemId: "other" }] },
    { reports: [{ ...report, workTaskId: "other" }] },
    { reports: [{ ...report, members: [{ personId: "b", displayName: "乙" }] }] }])
    expect(individualReports(task, { ...review, ...patch })).toEqual([]);
  expect(individualReports({ ...task, status: "superseded" }, review)).toEqual([]);
  expect(individualReports({ ...task, remainingQuantity: 10 }, review)).toEqual([]);
  expect(individualReports({ ...task, mode: "collective" }, review)).toEqual([]);
  const html = renderToStaticMarkup(createElement(ActiveReportCorrection, { report, busy: false, save: vi.fn() }));
  expect(html).toContain("原报 50 件 · 有效 45 件");
  expect(html).toContain("保存修正");
  expect(html).not.toMatch(/单价|驳回|提交 IE/);
});

it("keeps other craft counts independent while actual whole inspection keeps its ceiling", () => {
  const render = (other: boolean) => {
    const data: WholeOrderReviewResponse = {
      ...review, canReview: false, canCorrectDuringReporting: false, reworkStatus: "pending_final_quantity_ie_review",
      specialProcessType: other ? "other_craft" : "inspection", otherCraftDescription: other ? "包边" : null, tailInspectionRequired: true,
      processes: [{ configurationItemId: "process", processName: "修袖", pricingUnit: "piece", plannedQuantity: 10,
        completedQuantity: 10, originalCompletedQuantity: 10, tailCheckedQuantity: 6, originalTailCheckedQuantity: 6,
        countGap: other ? 0 : 4, complete: other, finalUnitPrice: 1 }],
      reports: [{ ...report, executionKind: "tail_inspection", actualQuantity: 6, effectiveQuantity: 6, configurationItemId: "special" }],
    };
    return renderToStaticMarkup(createElement(WholeOrderReviewPanel, { reworkOrderId: "order", onChanged: vi.fn(),
      history: { data, node: "final_quantity_ie_review" } }));
  };
  const craft = render(true), inspection = render(false);
  expect(craft).toContain("其他工艺：包边报数");
  expect(craft).toContain("6 件");
  expect(craft).not.toMatch(/工艺余量|工序超数|保存修正/);
  expect(inspection).toContain("整查余量");
  expect(inspection).toContain("工序超数");
});
