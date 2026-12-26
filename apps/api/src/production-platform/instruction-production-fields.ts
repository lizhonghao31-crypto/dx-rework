import {isDeepStrictEqual as equal} from 'node:util';
import type {InstructionDocument as Doc, InstructionSheet, InstructionSourceGroup} from '@dx-rework/contracts/production-instruction';
import {ApplicationError} from '../platform/errors.js';

const reject=(field:string):never=>{throw new ApplicationError('INSTRUCTION_CONFLICT',field+'须沿用原单有效资料，请核对来源后重试',409);};
const byId=<T extends {id:string}>(items:T[])=>[...items].sort((a,b)=>a.id.localeCompare(b.id));
const materials=(doc:Doc)=>({
 fabrics:byId(doc.fabrics).map(({id,name,part,colors,sourceColor,fabricType})=>({id,name,part,colors,sourceColor,fabricType})),
 accessories:byId(doc.accessories).map(({id,name,part,garmentColors,materialColor,category,specification,consumption,patternRevision})=>
  ({id,name,part,garmentColors,materialColor,category,specification,consumption,patternRevision})),
 fabricType:doc.fabrics.some(row=>row.fabricType)?doc.fabricType:undefined,
 composition:doc.composition
});
// On an instruction-only handover these columns carry procurement specs.
// They are not presentation-only notes like the corresponding source form.
const directSpecs=(doc:Doc)=>[doc.fabricType,byId(doc.fabrics).map(r=>[r.id,r.remarks]),byId(doc.accessories).map(r=>[r.id,r.group])];
const craft=(doc:Doc)=>[doc.secondaryCraft,doc.craftSteps??[],doc.process];
type Sizes=Pick<Doc,'sizes'|'unit'> & {measurements:Omit<Doc['measurements'][number],'id'>[]};
// Row order and generated layout IDs are not technical facts. Compare the
// entire multiset so an extra row cannot shadow a genuine measurement.
const sizes=(doc:Sizes)=>[doc.unit,doc.sizes,doc.measurements.map(row=>
 JSON.stringify([row.name,row.values,row.method,row.tolerance])).sort()];

// Preserve the existing authorized bulk-only special step. It never
// substitutes for, removes or reorders an original step.
export function bulkAppend(doc:Doc,base:Doc){
 const prior=base.craftSteps??(base.secondaryCraft==='印花'?[{craftKind:'printing',sequence:1}]:
  base.secondaryCraft==='绣花'?[{craftKind:'embroidery',sequence:1}]:base.secondaryCraft==='印绣花'?
   [{craftKind:'embroidery',sequence:1},{craftKind:'printing',sequence:2}]:[]),next=doc.craftSteps??[];
 return doc.process===base.process&&doc.secondaryCraft==='特殊工艺'&&next.length>prior.length&&
  (prior.length>0||base.secondaryCraft==='无')&&equal(next.slice(0,prior.length),prior)&&
  next.slice(prior.length).every(step=>step.craftKind==='special'&&step.specialCraft);
}

export function productionDifferences(doc:Doc,source:Doc,allowBulkAppend=false){
 const groups:InstructionSourceGroup[]=[];
 if(!equal(craft(doc),craft(source))&&!(allowBulkAppend&&bulkAppend(doc,source)))groups.push('craft');
 const a=materials(doc),b=materials(source);
 if(!equal(a.fabrics,b.fabrics)||a.fabricType!==b.fabricType)groups.push('fabrics');
 if(!equal(a.accessories,b.accessories))groups.push('accessories');
 if(a.composition!==b.composition)groups.push('composition');
 if(!equal(sizes(doc),sizes(source)))groups.push('measurements');
 return groups;
}

export function assertInstructionEdit(sheet:InstructionSheet,doc:Doc,admin=false){
 if(!sheet.productionFieldsLocked)return;
 if(!equal(craft(doc),craft(sheet.document))&&!(admin&&bulkAppend(doc,sheet.document)))reject('工艺');
 if(sheet.sourceRound===null&&!equal(directSpecs(doc),directSpecs(sheet.document)))reject('交接规格');
 if(!equal(materials(doc),materials(sheet.document)))reject('面辅料和单件用量');
 if(!sheet.legacyManualSizes&&!equal(sizes(doc),sizes(sheet.document))&&!(sheet.technicalSizeTable&&equal(sizes(doc),sizes(sheet.technicalSizeTable))))reject('技术尺寸');
}

export function assertInstructionRelease(doc:Doc,source:Doc,technical:InstructionSheet['technicalSizeTable'],previous?:Doc,admin=false){
 if(!equal(craft(doc),craft(source))&&!(bulkAppend(doc,source)&&(admin||previous&&equal(craft(doc),craft(previous)))))reject('工艺');
 if(!equal(materials(doc),materials(source)))reject('面辅料和单件用量');
 if(technical){
  if(!equal(sizes(doc),sizes(technical)))reject('技术尺寸');
 }else if(!equal(sizes(doc),sizes(source))&&!(previous&&equal(sizes(doc),sizes(previous))))reject('技术尺寸');
}
