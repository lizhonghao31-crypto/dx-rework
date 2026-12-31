import { randomUUID } from "node:crypto";
import { expect } from "vitest";
import { WorkReportingService } from "../../apps/api/src/rework/work-reporting-service.js";
import { WholeOrderReviewService } from "../../apps/api/src/rework/whole-order-review-service.js";
import { ReceivingService } from "../../apps/api/src/receiving/receiving-service.js";
import { ProductionClosureService } from "../../apps/api/src/sourcing/production-closure-service.js";
import { start } from "./garment-rework-report-browser.js";

export async function verifyGarmentCounts(h: Parameters<typeof start>[0]) {
  const {db,f} = h;
  const reports = new WorkReportingService(db);
  const review = new WholeOrderReviewService(db);
  const tail = () => ({...f.people["tail-supervisor"]!, authorizationCapability:"submission:audit",
    authorizationCapabilities:["submission:audit"], requestId:randomUUID()});
  async function order() {
    const id = await start(h,false);
    const counts = async () => (await db.query(`
       SELECT rework_receipt_identity(w) receipt_id,b.version, rework_good_limit(w.rework_order_id)::int ceiling,
              (SELECT sum(rework_work_report_effective_quantity(r.work_report_id))::int
               FROM rework_work_reports r WHERE r.rework_order_id=w.rework_order_id) reported
       FROM rework_orders w JOIN receiving_batches b ON w.source_receiving_batch_id=b.receiving_batch_id
       WHERE w.rework_order_id=$1`,[id])).rows[0];
    const correct = async (defectiveQuantity: number) => {
      const source = await counts();
      await new ReceivingService(db,undefined,undefined,new ProductionClosureService(db)).correctReceipt(
        {...f.root, authorizationCapability:"receiving:correct",authorizationCapabilities:["receiving:correct"],requestId:randomUUID()},
        source.receipt_id,{expectedVersion:source.version,actualQuantity:60,documentQuantity:60,defectiveQuantity});
    };
    const report = async (who:string,quantity:number) => {
      const user = {...f.people[who]!,authorizationCapability:"work:report",authorizationCapabilities:["work:report"],requestId:randomUUID()};
      const task = (await db.query(`SELECT t.work_task_id,w.version FROM rework_work_tasks t
         JOIN rework_orders w USING(rework_order_id) JOIN rework_work_task_members m USING(work_task_id)
         JOIN business_people p ON p.person_id=m.person_id
         WHERE t.rework_order_id=$1 AND p.app_user_id=$2 AND t.status='active'`,[id,user.actorId])).rows[0];
      return reports.submitReport(user,task.work_task_id,{expectedOrderVersion:task.version, actualQuantity:quantity,completedAt:new Date().toISOString()},randomUUID());
    };
    return {id,counts,correct,report};
  }
  const original = await order();
  await original.correct(0);
  expect((await original.counts()).ceiling).toBe(60);
  await original.report("worker-a",30);
  await original.report("worker-b",28);
  await original.correct(5);
  expect(await original.counts()).toMatchObject({ceiling:60,reported:58});
  const n05 = await review.get(tail(),original.id);
  const expectedReportVersions = n05.reports.map(item=>({workReportId:item.workReportId,version:item.correctionVersion??0}));
  const proposal = {expectedOrderVersion:n05.orderVersion,temporaryCoefficients:[],expectedReportVersions};
  const adjust = {expectedOrderVersion:n05.orderVersion,effectiveQuantity:29,expectedCorrectionVersion:0};
  const first = n05.reports.find(item=>item.actualQuantity===30)!;
  await review.correctReportQuantity(tail(),first.workReportId,adjust,randomUUID());
  await expect(review.correctReportQuantity(tail(),first.workReportId,{...adjust,effectiveQuantity:26},randomUUID())).rejects.toMatchObject({code:"CONFLICT"});
  await expect(review.approve(tail(),original.id,proposal,randomUUID())).rejects.toMatchObject({code:"CONFLICT"});
  expect((await original.counts()).reported).toBe(57);
  const competing = await order();
  await competing.correct(0);
  const outcomes = await Promise.allSettled([competing.report("worker-a",30),competing.report("worker-b",31)]);
  expect(outcomes.filter(row=>row.status==="fulfilled")).toHaveLength(1);
  expect(outcomes.find(row=>row.status==="rejected")).toMatchObject({reason:{code:"VALIDATION_ERROR"}});
  expect([30,31]).toContain((await competing.counts()).reported);
  expect(await original.counts()).toMatchObject({ceiling:60,reported:57});
}
