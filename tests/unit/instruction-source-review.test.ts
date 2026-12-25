import {describe,it,expect} from "vitest";
import {randomUUID} from "node:crypto";
import {initialInstruction,changedInstructionSourceGroups,applyInstructionSourceReview,ReviewInstructionSourceSchema,instructionErrors} from "@dx-rework/contracts/production-instruction";
describe("instruction source decisions",()=>{
 it("compares source values rather than regenerated row IDs or unrelated remarks",()=>{
  const before={...initialInstruction(),measurements:[{id:randomUUID(),name:"胸围",tolerance:"",method:"",values:["20"]}],sizes:["M"]};
  const after={...before,remarks:"本单备注",measurements:[{...before.measurements[0]!,id:randomUUID()}]};
  expect(changedInstructionSourceGroups(before,after)).toEqual([]);
  expect(changedInstructionSourceGroups(before,{...after,comments:"新技术",measurements:[{...after.measurements[0]!,values:["21"]}]})).toEqual(["comments","measurements"]);
 });
 it("adopts only explicit groups, retains bulk differences and appends images without deleting originals",()=>{
  const oldImage={attachmentId:randomUUID(),kind:"款图" as const,description:"本单专用说明"},newImage={attachmentId:randomUUID(),kind:"其它工艺" as const,description:"新图"};
  const current={...initialInstruction(),comments:"本单大货差异",remarks:"人工备注",process:"人工工艺",images:[oldImage]};
  const proposed={...initialInstruction(),comments:"开发新技术",process:"开发新工艺",images:[{...oldImage,description:""},newImage]};
  const result=applyInstructionSourceReview(current,proposed,[{group:"comments",action:"retain"},{group:"craft",action:"adopt"},{group:"images",action:"adopt"}]);
  expect(result.comments).toBe("本单大货差异");expect(result.remarks).toBe("人工备注");expect(result.process).toBe("开发新工艺");expect(result.images).toEqual([oldImage,newImage]);expect(current.images).toEqual([oldImage]);
  expect(()=>applyInstructionSourceReview(current,{...proposed,images:Array.from({length:60},()=>({...newImage,attachmentId:randomUUID()}))},[{group:"images",action:"adopt"}])).toThrow();
 });
 it("rejects ambiguous duplicate decisions and unknown scopes",()=>{
  const value={expectedVersion:1,orderVersion:1,sourceRound:2,sourceVersion:1,document:initialInstruction(),decisions:[{group:"comments",action:"retain"}]};
  expect(ReviewInstructionSourceSchema.safeParse(value).success).toBe(true);
  expect(ReviewInstructionSourceSchema.safeParse({...value,decisions:[...value.decisions,...value.decisions]}).success).toBe(false);
  expect(ReviewInstructionSourceSchema.safeParse({...value,decisions:[{group:"price",action:"adopt"}]}).success).toBe(false);
  expect(ReviewInstructionSourceSchema.safeParse({...value,sourceRound:0}).success).toBe(false);
 });
 it("adopts measurements while keeping bulk tolerances, methods and added measurement rows",()=>{
  const row={id:randomUUID(),name:"胸围",tolerance:"1/4",method:"大货量法",values:["20"]};
  const custom={id:randomUUID(),name:"自定义腰围",tolerance:"",method:"自定义",values:["18"]};
  const current={...initialInstruction(),sizes:["M"],measurements:[row,custom]},proposed={...initialInstruction(),sizes:["M","L"],measurements:[{...row,id:randomUUID(),tolerance:"",method:"",values:["21","22"]}]};
  const reviewed=applyInstructionSourceReview(current,proposed,[{group:"measurements",action:"adopt"}]);
  expect(reviewed.measurements).toEqual([{...row,values:["21","22"]},{...custom,values:["18",""]}]);expect(reviewed.sizes).toEqual(["M","L"]);
 });
 it('clears preserved measurements and unit-dependent tolerances when adopting another unit',()=>{
  const base={...initialInstruction(),unit:'inch' as const,sizes:['M'],measurements:[{id:randomUUID(),name:'胸围',tolerance:'1/4',method:'平量',values:['20']}]};
  const manual={id:randomUUID(),name:'人工腰围',tolerance:'1/8',method:'人工量法',values:['18']},current={...base,measurements:[...base.measurements,manual]};
  const proposed={...base,unit:'cm' as const,measurements:[{...base.measurements[0]!,id:randomUUID(),values:['50.8']}]};
  const adopted=applyInstructionSourceReview(current,proposed,[{group:'measurements',action:'adopt'}],base);
  expect(adopted.unit).toBe('cm');expect(adopted.measurements[0]).toMatchObject({values:['50.8'],tolerance:'',method:'平量'});
  expect(adopted.measurements[1]).toEqual({...manual,tolerance:'',values:['']});
  expect(instructionErrors(adopted,{lines:[]} as never)).toContain('每个尺寸项目须有名称，所有尺码须填写尺寸值');
  expect(applyInstructionSourceReview(current,proposed,[{group:'measurements',action:'retain'}],base)).toEqual(current);
 });
 it('retains all ambiguous same-named manual rows and gives proposed duplicates distinct IDs',()=>{
  const first={id:randomUUID(),name:'胸围',tolerance:'1/4',method:'原量法',values:['20']},manual={...first,id:randomUUID(),method:'人工新增量法',values:['19']};
  const base={...initialInstruction(),sizes:['M'],measurements:[first]},current={...base,measurements:[first,manual]};
  const proposed={...base,measurements:[{...first,id:randomUUID(),values:['21']},{...first,id:randomUUID(),values:['22']}]};
  const adopted=applyInstructionSourceReview(current,proposed,[{group:'measurements',action:'adopt'}],base);
  expect(adopted.measurements).toHaveLength(4);expect(adopted.measurements).toContainEqual(first);expect(adopted.measurements).toContainEqual(manual);
  expect(new Set(adopted.measurements.map(row=>row.id)).size).toBe(4);expect(current.measurements).toEqual([first,manual]);
  const unique=applyInstructionSourceReview(base,proposed,[{group:'measurements',action:'adopt'}],base);
  expect(unique.measurements).toHaveLength(2);expect(new Set(unique.measurements.map(row=>row.id)).size).toBe(2);
 });

});

import {instructionColorMatch,InstructionDocumentSchema} from '@dx-rework/contracts/production-instruction';
it('pairs fabric colors by order line independent of PO order and leaves ambiguous colors blank',()=>{
 const red={lineId:randomUUID(),color:'红'},blue={lineId:randomUUID(),color:'蓝'},repeat={...red,lineId:randomUUID()};
 expect(instructionColorMatch([red,blue,repeat],'红','酒红')).toEqual({[red.lineId]:'酒红',[repeat.lineId]:'酒红'});
 expect(instructionColorMatch([blue,red],'','白')).toEqual({});
 expect(instructionColorMatch([red],'蓝','白')).toEqual({});
 expect(instructionColorMatch([repeat,red],undefined,'白')).toEqual({[repeat.lineId]:'白',[red.lineId]:'白'});
});
it('retains proof pictures and pending classification without changing old documents',()=>{
 const old=initialInstruction(),doc={...old,accessories:[{id:randomUUID(),group:'待分类',name:'扣',category:'',materialColor:'',part:'',specification:'',garmentColors:'',consumption:'',remarks:''}],images:[{attachmentId:randomUUID(),description:'',kind:'款图',placements:['front'],proofOnly:true}]};
 expect(InstructionDocumentSchema.parse(old)).toEqual(old);
 expect(InstructionDocumentSchema.parse(doc)).toEqual(doc);
 expect(InstructionDocumentSchema.safeParse({...doc,images:[{...doc.images[0],placements:['unknown']}]}).success).toBe(false);
});

import {prunePositions,setPosition} from '../../apps/web/src/factory-instruction-grid.js';
it('removes only the selected placement of a shared proof image and preserves historic images',()=>{
 const a=randomUUID(),b=randomUUID(),id=randomUUID(),position='accessory:'+id;
 const doc={...initialInstruction(),images:[{attachmentId:a,kind:'其它工艺' as const,description:'',placements:[position,'tag'],proofOnly:true as const},{attachmentId:b,kind:'款图' as const,description:''}]};
 const next=setPosition(doc.images,{kind:'吊牌',position:'tag',replace:a},b);
 expect(next[1]?.placements).toEqual(['front','tag']);
 expect(prunePositions({...doc,images:next}).images.map(im=>im.attachmentId)).toEqual([b]);
 expect(doc.images[0]?.placements).toEqual([position,'tag']);
});

import {captureWarehouseInstructionDemand,sourcedInstructionMaterialId,demandForWarehouseReceipt} from '../../apps/api/src/production-platform/warehouse-instruction-demand.js';
it('keeps exact legacy whole-order demand across a multi-color republication without accepting arbitrary substitutions',()=>{
 type Input=Parameters<typeof captureWarehouseInstructionDemand>[0];
 const productionOrderId=randomUUID(),sourceId=randomUUID(),materialId=randomUUID(),id=sourcedInstructionMaterialId(productionOrderId,sourceId,materialId);
 const order={productionOrderId,sourceId,lines:['红','蓝','红'].map(color=>({lineId:randomUUID(),color,sizes:[{size:'M',quantity:2}]}))} as Input['order'];
 const material={materialId,category:'辅料',name:'纽扣',label:'原标记',part:'前襟',quantity:'10',color:'白',specification:'',supplier:''} as Input['materials'][number];
 const artifact={sourceId,roundNumber:1,scopeRef:'整款',status:'published',body:{consumptionRows:[{materialId,unit:'粒',consumption:'2'}]}} as Input['artifact'];
 const row={id,group:'待分类' as const,name:material.name,part:'前襟',garmentColors:'',materialColor:'白',category:'',specification:'',consumption:'2',remarks:''};
 const inherited={...initialInstruction(),accessories:[row]};
 const check=(garmentColors:string,consumption='2',part='原标记')=>captureWarehouseInstructionDemand({order,round:1,inherited,document:{...inherited,accessories:[{...row,group:'包装',garmentColors,part,consumption}]},materials:[material],artifact})!.rows;
 expect(check('红、蓝')).toHaveLength(1);
 const authored={...inherited,accessories:[{...row,consumption:'4'}]};
 const designerDemand=captureWarehouseInstructionDemand({order,round:1,inherited:authored,document:authored,
  materials:[{...material,designerUsage:'4',quantityUnit:'粒',pricingUnit:'粒'}],artifact,scopes:{[materialId]:[order.lines[0]!.lineId]}});
 expect(designerDemand?.rows).toMatchObject([{perPiece:'4',unit:'粒',lineIds:[order.lines[0]!.lineId]}]);
 expect(check('','2','前襟')).toHaveLength(1);
 expect(check('红')).toHaveLength(0);expect(check('红、蓝','4')).toHaveLength(0);expect(check('红、蓝','2','后背')).toHaveLength(0);
});
it('keeps a newly uploaded proof back image off the front and removes its old position on replacement',()=>{
 const id=randomUUID(),next=randomUUID(),image={attachmentId:id,kind:'款图' as const,description:'',proofOnly:true as const};
 const saved=setPosition([image],{kind:'款图',position:'back'},id);
 expect(saved[0]?.placements).toEqual(['back']);
 const replaced=setPosition([...saved,{...image,attachmentId:next}],{kind:'款图',position:'back',replace:id},next);
 expect(replaced).toEqual([{...image,attachmentId:next,placements:['back']}]);
});

import {mergeInstruction} from '../../apps/web/src/instruction-merge.js';
it('merges independent PO color cells under stable IDs and asks on delete versus edit',()=>{
 const a=randomUUID(),b=randomUUID(),row={id:randomUUID(),name:'布',part:'',remarks:'',colors:{[a]:'红',[b]:'蓝'}};
 const before={...initialInstruction(),fabrics:[row]};
 const local={...before,fabrics:[{...row,colors:{...row.colors,[b]:'浅蓝'}}]};
 const remote={...before,fabrics:[{...row,colors:{...row.colors,[a]:'深红'}}]};
 expect(mergeInstruction(before,local,remote).document.fabrics[0]?.colors).toEqual({[a]:'深红',[b]:'浅蓝'});
 const deleted={...remote,fabrics:[]};
 const merge=mergeInstruction(before,local,deleted);expect(merge.conflicts).toHaveLength(1);
 expect(mergeInstruction(before,local,deleted,{[merge.conflicts[0]!.key]:'remote'}).document.fabrics).toEqual([]);
});
it('never shifts an edited size onto a different scale or silently drops a competing reorder',()=>{
 const row={id:randomUUID(),name:'腰围',method:'',tolerance:'',values:['8']};
 const before={...initialInstruction(),sizes:['M'],measurements:[row]};
 const local={...before,measurements:[{...row,values:['9']}]};
 expect(mergeInstruction(before,local,{...before,unit:'cm'}).conflicts.map(c=>c.key)).toEqual(['unit']);
 const rows=[1,2,3].map(n=>({...row,name:String(n),id:randomUUID()}));
 const reorder=(...indices:number[])=>({...before,measurements:indices.map(i=>rows[i]!)});
 expect(mergeInstruction(reorder(0,1,2),reorder(2,0,1),reorder(0,2,1)).conflicts.map(c=>c.key)).toEqual(['measurements.order']);
});
it('adopts a new specification without resetting the local group, manual row or unchanged per-PO overrides',()=>{
 const row={id:randomUUID(),group:'待分类' as const,garmentColors:'',materialColor:'',category:'',part:'袖口',specification:'小',name:'扣',consumption:'2',remarks:''};
 const a=randomUUID(),b=randomUUID(),fabric={id:randomUUID(),name:'布',part:'',remarks:'',colors:{[a]:'红',[b]:'蓝'}};
 const before={...initialInstruction(),accessories:[row],fabrics:[fabric]};
 const manual={...row,id:randomUUID(),name:'洗水唛'};
 const local={...before,accessories:[{...row,group:'包装' as const,remarks:'本单备注'},manual],fabrics:[{...fabric,colors:{...fabric.colors,[b]:'浅蓝'}}]};
 const proposed={...before,accessories:[{...row,specification:'大'}],fabrics:[{...fabric,colors:{...fabric.colors,[a]:'深红'}}]};
 const result=applyInstructionSourceReview(local,proposed,[{group:'accessories',action:'adopt'},{group:'fabrics',action:'adopt'}],before);
 expect(result.accessories).toEqual([{...local.accessories[0],specification:'大'},manual]);
 expect(result.fabrics[0]?.colors).toEqual({[a]:'深红',[b]:'浅蓝'});
});
it('does not silently detach a new image when another editor deletes its material',()=>{
 const id=randomUUID(),row={id,name:'主布',part:'',remarks:'',colors:{}};
 const base={...initialInstruction(),fabrics:[row]},local={...base,fabrics:[]};
 const remote={...base,images:[{attachmentId:randomUUID(),placements:['fabric:'+id],description:'',kind:'其它工艺' as const,proofOnly:true as const}]};
 const result=mergeInstruction(base,local,remote);expect(result.conflicts).toHaveLength(1);
 expect(mergeInstruction(base,local,remote,{[result.conflicts[0]!.key]:'remote'}).document).toEqual(remote);
});
it('weaves concurrent fabric insertions into their original gaps and flags incompatible orders',()=>{
 const [a,b,x,y,z]=['A','B','X','Y','Z'].map(name=>({id:randomUUID(),name,part:'',remarks:'',colors:{}}));
 const book=(...rows:typeof a[])=>({...initialInstruction(),fabrics:rows.map(row=>row!)});
 const base=book(a,b),left=book(a,x,b),right=book({...a!,remarks:'远端'},b);
 const combined=mergeInstruction(base,left,right);
 expect(combined.conflicts).toHaveLength(0);
 expect(combined.document.fabrics).toEqual([right.fabrics[0],x,b]);
 expect(mergeInstruction(base,right,left).document).toEqual(combined.document);
 const both=mergeInstruction(base,book(z,a,x,b),book(a,y,b));
 expect(both.document.fabrics.map(row=>row.name)).toEqual(['Z','A','Y','X','B']);
 const moved=mergeInstruction(base,left,book(b,a));
 expect(moved.conflicts.map(row=>row.key)).toEqual(['fabrics.order']);
 expect(mergeInstruction(base,left,book(b,a),{'fabrics.order':'local'}).document.fabrics).toEqual([a,x,b]);
});

it('R05A binds warehouse demand to the exact designer PO set, independently of coincident colour labels or the receipt selection',()=>{
 type Input=Parameters<typeof captureWarehouseInstructionDemand>[0];
 const productionOrderId=randomUUID(),sourceId=randomUUID(),materialId=randomUUID(),black=randomUUID(),blue=randomUUID();
 const id=sourcedInstructionMaterialId(productionOrderId,sourceId,materialId);
 const lines=[{lineId:black,orderQuantity:40},{lineId:blue,orderQuantity:60}];
 const order={productionOrderId,sourceId,lines:lines.map(row=>({lineId:row.lineId,color:'黑',sizes:[{size:'M',quantity:row.orderQuantity}]}))} as Input['order'];
 const material={materialId,category:'配布',name:'配布',label:'配布',part:'袖口',quantity:'8',color:'白',specification:'',supplier:''} as Input['materials'][number];
 const artifact={sourceId,roundNumber:1,scopeRef:'整款',status:'published',body:{consumptionRows:[{materialId,unit:'米',consumption:'0.20'}]}} as Input['artifact'];
 const compute=(scope?:string[])=>{
  const document={...initialInstruction(),fabrics:[{id,name:'配布',part:'袖口',colors:Object.fromEntries((scope??[black,blue]).map(key=>[key,'白'])),remarks:''}]};
  const demand=captureWarehouseInstructionDemand({order,round:1,inherited:document,document,materials:[material],artifact,scopes:scope?{[materialId]:scope}:{}})!;
  return (lineId:string|null)=>demandForWarehouseReceipt({version:1,demand},{resource:{kind:'source',id:sourceId},kind:'fabric_receipt',
   scopeRef:'whole',materialId,adoptedRef:demand.rows[0]?.fingerprint??'',supplierId:null,lineId,unit:'米'},lines);
 };
 const restricted=compute([black]);
 expect(restricted(black)).toEqual({unit:'米',quantity:'8'});
 expect(restricted(blue)).toBeNull();
 expect(restricted(null)).toBeNull();
 expect(compute([black,black])(black)).toBeNull();
 expect(compute([black,randomUUID()])(black)).toBeNull();
 expect(compute()(null)).toEqual({unit:'米',quantity:'20'});
 expect(compute([black,blue])(blue)).toEqual({unit:'米',quantity:'12'});
});

it('034 keeps the verified pre-order fabric reference from receipt to the issued instruction and never reuses a different purchase',()=>{
 type Input=Parameters<typeof captureWarehouseInstructionDemand>[0];
 const productionOrderId=randomUUID(),sourceId=randomUUID(),materialId=randomUUID(),supplierId=randomUUID();
 const id=sourcedInstructionMaterialId(productionOrderId,sourceId,materialId);
 const lines=[{lineId:randomUUID(),orderQuantity:40},{lineId:randomUUID(),orderQuantity:60}];
 const order={productionOrderId,sourceId,lines:lines.map(line=>({lineId:line.lineId,sizes:[{size:'M',quantity:line.orderQuantity}]}))} as Input['order'];
 const original={materialId,category:'主布',name:'实际主布',quantity:'',color:'蓝',specification:'40支',width:'',weight:'',composition:'',
  supplier:'原供应商',supplierReference:{supplierId,version:1},quantityUnit:'米'} as Input['materials'][number];
 const material={...original,composition:'棉'};
 const artifact={sourceId,roundNumber:1,scopeRef:'整款',status:'published',body:{consumptionRows:[{materialId,unit:'米',consumption:'0.84'}]}} as Input['artifact'];
 const document={...initialInstruction(),fabrics:[{id,name:material.name,part:'衣身',colors:Object.fromEntries(lines.map(l=>[l.lineId,'蓝'])),remarks:''}]};
 const base={order,round:1,inherited:document,document,artifact};
 const adoptedRef=captureWarehouseInstructionDemand({...base,materials:[original]})!.rows[0]!.fingerprint;
 const demand=captureWarehouseInstructionDemand({...base,materials:[material],preorderReferences:{[materialId]:adoptedRef}})!;
 const receipt={resource:{kind:'source' as const,id:sourceId},kind:'fabric_receipt' as const,scopeRef:'whole',materialId,adoptedRef,supplierId,lineId:null,unit:'米'};
 expect(demandForWarehouseReceipt({version:1,demand},receipt,lines)).toEqual({unit:'米',quantity:'84'});
 expect(demandForWarehouseReceipt({version:1,demand},{...receipt,supplierId:randomUUID()},lines)).toBeNull();
 expect(demandForWarehouseReceipt({version:1,demand},{...receipt,adoptedRef:'other'},lines)).toBeNull();
});
