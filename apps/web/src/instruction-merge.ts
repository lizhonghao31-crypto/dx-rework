import type {InstructionDocument as Doc,InstructionSheet} from '@dx-rework/contracts/production-instruction';
import {instructionAccessoryLabels,instructionLabels} from './production-instruction-validation.js';

export type Choice='local'|'remote';
export type Conflict={key:string;label:string;was:unknown;local:unknown;remote:unknown};
const labels:Record<string,string>={...instructionLabels,...instructionAccessoryLabels,measurements:'尺寸',fabrics:'面料',accessories:'辅料',images:'附图',factoryNotes:'核对说明',sizes:'尺码',unit:'尺寸单位',colors:'配色',values:'尺寸值',group:'分类',placements:'图片位置',description:'图片说明',method:'量法',tolerance:'公差',craftNote:'工艺评语',sizeNote:'尺寸评语',accessoryNote:'辅料评语',print:'印花',packing:'包装',tag:'吊牌',wash:'洗水唛',heat:'烫唛',name:'名称'};
type Dict=Record<string,unknown>;
const object=(x:unknown):x is Dict=>!!x&&typeof x==='object'&&!Array.isArray(x);
const keys=(...objects:Dict[])=>Array.from(new Set(objects.flatMap(o=>Object.keys(o))));
export function equal(a:unknown,b:unknown):boolean {
 if(a===b)return true;
 if(Array.isArray(a)&&Array.isArray(b))return a.length===b.length&&a.every((v,i)=>equal(v,b[i]));
 return object(a)&&object(b)&&keys(a,b).every(k=>equal(a[k],b[k]));
}
export function basis(sheet:InstructionSheet){
 return [sheet.order.productionOrderId,sheet.order.version,sheet.version,sheet.publishedVersion,sheet.canEdit,sheet.cutStarted,
  sheet.customerPoDates,sheet.dateRequests,sheet.sourceRevision,sheet.sourceRound,sheet.latestSourceRound,sheet.sourceComparison?.sourceVersion,sheet.developmentBasis,sheet.patternRevision,sheet.readiness?.revision,sheet.technicalSizeTable];
}

/** Base is the document seen before typing, never the current server draft.
 * Missing rows are deletions, keyed rows never match on position or name. */
export function mergeInstruction(before:Doc,local:Doc,remote:Doc,choices:Record<string,Choice>={},sheet?:InstructionSheet){
 const conflicts:Conflict[]=[];
 function decide(key:string,label:string,was:unknown,l:unknown,r:unknown){
  conflicts.push({key,label,was,local:l,remote:r});
  return choices[key]==='remote'?r:l;
 }
 function visit(key:string,label:string,was:unknown,l:unknown,r:unknown):unknown {
  if(equal(was,l)||equal(l,r))return r;
  if(equal(was,r))return l;
  if(key==='factoryNotes'&&!was)was={};
  if(object(was)&&object(l)&&object(r)){
   const out:Dict={};
   for(const k of keys(was,l,r)){
    const line=sheet?.order.lines.find(row=>row.lineId===k);
    const title=line?[line.poNumber,line.color].filter(Boolean).join(' / '):labels[k]??k;
    const v=visit(key+'.'+k,label+' · '+title,was[k],l[k],r[k]);
    if(v!==undefined)out[k]=v;
   }
   return out;
  }
  if(Array.isArray(was)&&Array.isArray(l)&&Array.isArray(r)){
   if(key.endsWith('.values')&&was.length===l.length&&was.length===r.length)
    return was.map((v,i)=>visit(key+'.'+i,label+' · '+before.sizes[i],v,l[i],r[i]));
   if(['fabrics','accessories','measurements','images'].includes(key)){
    const map=(rows:Dict[])=>new Map(rows.map(row=>[String(row.id??row.attachmentId),row]));
    const base=map(was),mine=map(l),theirs=map(r);
    const common=(m:Map<string,Dict>)=>[...m.keys()].filter(id=>mine.has(id)&&theirs.has(id));
    const original=common(base),a=common(mine),b=common(theirs);
    // Insert rows from the other sequence immediately before their next
    // shared neighbour. Preserve each editor's order inside a gap.
    const weave=(primary:Map<string,Dict>,other:Map<string,Dict>)=>{
     const ids=[...primary.keys()];
     let gap:string[]=[];
     for(const id of other.keys()){
      if(!primary.has(id)){gap.push(id);continue;}
      if(gap.length){ids.splice(ids.indexOf(id),0,...gap);gap=[];}
     }
     return ids.concat(gap);
    };
    const names=(ids:string[])=>ids.map(id=>{
     const row=mine.get(id)??theirs.get(id)??base.get(id);
     return row?.name||row?.kind||id.slice(0,6);
    });
    const newRows=(m:Map<string,Dict>)=>[...m.keys()].some(id=>!base.has(id));
    const remoteOrder=weave(theirs,mine),localOrder=weave(mine,theirs);
    let order=remoteOrder;
    if(!equal(a,b)){
     if(equal(b,original)&&!newRows(theirs))order=localOrder;
     else if(!equal(a,original)||newRows(mine)){
      const alternative=names(remoteOrder);
      if(decide(key+'.order',label+' · 行序',names([...base.keys()]),names(localOrder),alternative)!==alternative)order=localOrder;
     }
    }
    const result:unknown[]=[];
    for(const id of order){
     const row=mine.get(id)??theirs.get(id);
     const value=visit(key+'.'+id,label+' · '+String(row?.name||row?.kind||id.slice(0,6)),base.get(id),mine.get(id),theirs.get(id));
     if(value!==undefined)result.push(value);
    }
    return result;
   }
  }
  return decide(key,label,was,l,r);
 }
 const out:Dict={};
 const separate=new Set<string>();
 // Dimensions are in one unit and column order. Applying an independent value
 // across a changed column layout would put it on the wrong size.
 const block=(fields:(keyof Doc)[],label:string)=>{
  const pick=(doc:Doc)=>Object.fromEntries(fields.map(k=>[k,doc[k]]));
  const base=pick(before),a=pick(local),b=pick(remote);
  const result=equal(base,a)||equal(a,b)?b:equal(base,b)?a:decide(fields[0]!,label,base,a,b);
  Object.assign(out,result);fields.forEach(k=>separate.add(k));
 };
 if([local,remote].some(doc=>doc.unit!==before.unit||!equal(doc.sizes,before.sizes)))block(['unit','sizes','measurements'],'尺寸单位、尺码与尺寸');
 block(['secondaryCraft','craftSteps'],'工艺路线');
 // A row removal and an attachment added to that row must not combine into
 // a detached photo. Let the editor pick the consistent material set.
 const pictures=(d:Doc,id:string)=>d.images.filter(image=>image.placements?.some(slot=>slot.split(':')[1]===id));
 const detached=(a:Doc,b:Doc)=>[...before.fabrics,...before.accessories].some(row=>
  ![...a.fabrics,...a.accessories].some(r=>r.id===row.id)&&
  [...b.fabrics,...b.accessories].some(r=>r.id===row.id)&&!equal(pictures(before,row.id),pictures(b,row.id)));
 if(detached(local,remote)||detached(remote,local))block(['fabrics','accessories','images'],'物料行与关联图片');
 for(const key of keys(before,local,remote)){
  if(separate.has(key))continue;
  const k=key as keyof Doc;
  const v=visit(key,labels[key]??key,before[k],local[k],remote[k]);
  if(v!==undefined)out[k]=v;
 }
 return {document:out as Doc,conflicts};
}
