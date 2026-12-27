import {describe,expect,it} from 'vitest';
import {BulkFabricReportSchema,fabricDefects,fabricLoss,rollScore,rollTotals,inspectionSheetSchema,type InspectedRoll} from '../../packages/contracts/src/bulk-preparation.js';
const inspected=(expected:number,measured:number,score:number):InspectedRoll=>({
 number:'',weight:0,width:null,expected,measured,points:{粗纱:score},remark:'',
});
describe('10-F 验布原样表',()=>{
 it('按本匹实收计算行损耗，平均按客来总长，不相加已显示的百分数',()=>{
  const a=inspected(46.2,46.2,28),b=inspected(392.1,391.1,170);
  expect((fabricLoss(rollScore(a),a.measured)!*100).toFixed(2)).toBe('16.63');
  expect(rollTotals([a,b]).difference).toBeCloseTo(-1);
  expect((rollTotals([a,b]).average!*100).toFixed(2)).toBe('12.39');
  expect(fabricLoss(90,0)).toBeNull();
 });
 it('保留未记录的重量与空疵点，十五种分值分别算一次',()=>{
  const r={...inspected(2,2,0),weight:null,points:{}};
  expect(rollTotals([r])).toMatchObject({average:0,weight:null,score:0});
  expect(fabricDefects).toHaveLength(15);
  expect(rollScore({...r,points:Object.fromEntries(fabricDefects.map(k=>[k,4]))})).toBe(60);
 });
 it('旧结论不要求逐匹资料，拒绝伪造的计算结果、签字及负长度',()=>{
  const original={expectedReportId:null,material:'原主布',arrivedAt:'2026-11-19T06:00:00Z',
   inspectedAt:'2026-11-19T06:02:00Z',result:'合格',note:'原报告'};
  expect(BulkFabricReportSchema.parse(original)).toEqual(original);
  const worksheet={total:20,fabricNo:'',factoryNo:'',rolls:[inspected(5,4,1)]};
  expect(BulkFabricReportSchema.parse({...original,worksheet}).worksheet).toEqual(worksheet);
  expect(BulkFabricReportSchema.safeParse({...original,worksheet,reportHeader:{inspector:'他人'}}).success).toBe(false);
  expect(inspectionSheetSchema.safeParse({...worksheet,score:10}).success).toBe(false);
  expect(inspectionSheetSchema.safeParse({...worksheet,rolls:[inspected(5,-1,0)]}).success).toBe(false);
 });
});
