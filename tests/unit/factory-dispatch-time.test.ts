import {describe,expect,it} from 'vitest';
import {FactoryDispatchSchema} from '@dx-rework/contracts/factory-flow';
import {BulkMaterialsDispatchSchema,BulkFabricReportSchema} from '@dx-rework/contracts/bulk-preparation';
import {PreparationMaterialSubmissionSchema,PreparationMaterialRecordSchema} from '@dx-rework/contracts/production-readiness';
describe('server-timed warehouse submissions',()=>{
 const id='00000000-0000-4000-8000-000000000001';
 it('uses the same untimed command for stock and ordinary issues and forbids clock injection',()=>{
  const issue={instructionVersion:1,supplierId:id,items:[{materialId:id,unit:'米',quantity:3}]};
  expect(BulkMaterialsDispatchSchema.parse(issue)).not.toHaveProperty('occurredAt');
  for(const extra of [{occurredAt:null},{occurredAt:'bad'},{businessNow:'2027-05-01T00:00:00Z'}])
   expect(BulkMaterialsDispatchSchema.safeParse({...issue,...extra}).success).toBe(false);
 });
 it('lets the server supply the completion time only for a report with a conclusion',()=>{
  const report={expectedReportId:null,material:'主布',arrivedAt:'2026-12-03T12:00:00Z',result:'合格',note:'TEST'};
  expect(BulkFabricReportSchema.parse(report)).not.toHaveProperty('inspectedAt');
  expect(BulkFabricReportSchema.safeParse({...report,result:null,inspectedAt:report.arrivedAt}).success).toBe(false);
 });
 it('distinguishes omitted submission time from an incomplete stored material record',()=>{
  const command={kind:'design_handover',scopeRef:'whole',state:'ready',expectedVersion:0,note:'TEST',quantities:[],evidenceIds:[],sourceDocumentVersion:1,recipientId:id};
  expect(PreparationMaterialSubmissionSchema.parse(command)).not.toHaveProperty('occurredAt');
  expect(PreparationMaterialRecordSchema.safeParse(command).success).toBe(false);
  expect(PreparationMaterialRecordSchema.safeParse({...command,occurredAt:'2026-12-10T19:56:17.915Z'}).success).toBe(true);
 });
 it('API permits omitted current time but retains null, invalid time and arbitrary clock override rejection',()=>{
  const base={expectedRevision:0,supplierId:'00000000-0000-4000-8000-000000000001'};
  expect(FactoryDispatchSchema.safeParse(base).success).toBe(true);
  for(const extra of [{occurredAt:null},{occurredAt:'not-a-time'},{businessNow:'2099-01-01T00:00:00Z'}])expect(FactoryDispatchSchema.safeParse({...base,...extra}).success).toBe(false);
 });
});
