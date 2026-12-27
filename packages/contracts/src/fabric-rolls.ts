import {z} from "zod";

export const fabricDefects=["粗纱","抽纱","色纱","粒头","色痕","色点","横纱/色档","污渍","段色","驳口","破洞/破边","刮痕","折痕","擦伤","压痕"] as const;
const reading=z.number().nonnegative().max(Number.MAX_SAFE_INTEGER);
export const inspectedRollSchema=z.object({
 number:z.string().trim().max(100),weight:reading.nullable(),expected:reading.positive(),measured:reading.positive(),
 width:reading.nullable(),points:z.partialRecord(z.enum(fabricDefects),reading),remark:z.string().trim().max(1000),
}).strict();
// A worksheet describes the sampled rolls. Never substitute these measurements
// for warehouse receipts or infer the total number of rolls from deliveries.
export const inspectionSheetSchema=z.object({
 fabricNo:z.string().trim().max(200),factoryNo:z.string().trim().max(200),
 total:z.number().int().positive().nullable(),rolls:z.array(inspectedRollSchema).min(1),
}).strict().refine(x=>x.total===null||x.total>=x.rolls.length,"总匹数不能小于检验匹数");
export type InspectedRoll=z.infer<typeof inspectedRollSchema>;
export type InspectionSheet=z.infer<typeof inspectionSheetSchema>;
export type InspectionReport={worksheet?:InspectionSheet;reportHeader?:{
  inspector:string;styles:string[];supplier:string;arrival:string|null;
}};
export const rollScore=(roll:InspectedRoll)=>fabricDefects.reduce((total,key)=>total+(roll.points[key]??0),0);
export const fabricLoss=(score:number,metres:number)=>metres>0?score*0.9144*1.5/(5*metres):null;
export function rollTotals(rows:InspectedRoll[]){
 const sum=(key:"expected"|"measured"|"weight")=>rows.reduce((n,row)=>n+(row[key]??0),0);
 const score=rows.reduce((n,row)=>n+rollScore(row),0);
 const expected=sum("expected"),measured=sum("measured");
 return {weight:rows.every(row=>row.weight!=null)&&rows.length?sum("weight"):null,expected,measured,difference:measured-expected,score,average:fabricLoss(score,expected)};
}
