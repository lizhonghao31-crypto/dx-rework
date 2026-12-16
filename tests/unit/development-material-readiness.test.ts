import {describe,it,expect} from 'vitest';
import {DevelopmentMaterialSchema,isEarlyMaterialException,type DevelopmentDocument,type DevelopmentMaterial} from '@dx-rework/contracts/digital-development';
import {effectiveMaterials,materialBlockerReason,materialCheckError} from '../../apps/api/src/production-platform/development-material-readiness.js';
const material=(patch:Partial<DevelopmentMaterial>={}):DevelopmentMaterial=>({materialId:'00000000-0000-4000-8000-000000000001',category:'主布',label:'主布A',supplier:'',name:'棉布',width:'',weight:'',composition:'',consumption:'',color:'黑',specification:'',quantity:'1',requiredThisRound:true,available:false,expectedDate:null,...patch});
const doc=(row:DevelopmentMaterial)=>({materials:[row]} as DevelopmentDocument);
const checked=(row:DevelopmentMaterial,physical=true)=>({materialId:row.materialId,physical,quantity:true,color:true,specification:true});
describe('R2 material evidence',()=>{
  it('requires submitted clerk receipt for new-model accessories; designer arrival never releases sewing',()=>{
    const row=material({category:'辅料',name:'纽扣',available:true,expectedDate:'2026-10-16'}),items=[checked(row,false)];
    const check={id:'check',kind:'核配通过',items,at:'2026-10-15T01:00:00Z'};
    const waiting=effectiveMaterials(doc(row),[check],true)[0]!;
    expect(materialBlockerReason(waiting,'development_sewing')).toBe('辅料尚未确认实收，车板暂不能开工（实物未核实）');
    expect(materialBlockerReason(waiting,'development_cutting')).toBe('实物未核实');
    expect(materialBlockerReason(effectiveMaterials(doc(row),[],true)[0]!,'development_sewing')).toBe('尚未逐项核验');
    expect(materialCheckError(row,items[0],'辅料待到，由设计师跟进',row.expectedDate,true)).toBeNull();
    for(const kind of ['到货','确认代用'])expect(effectiveMaterials(doc(row),[check,{id:'arrival',kind,materialId:row.materialId,at:'2026-10-15T02:00:00Z'}],true)[0]).toMatchObject({earlyAllowed:true,available:false,supplyAvailable:false,evidenceId:'check'});
    expect(effectiveMaterials(doc(row),[check,{id:'clerk',kind:'核配通过',items:[checked(row)],at:'2026-10-15T03:00:00Z'}],true)[0]).toMatchObject({available:true,supplyAvailable:true,evidenceId:'clerk'});
    const cloth=material();expect(materialCheckError(cloth,checked(cloth,false),'缺主布','2026-10-16',true)).toContain('实物');
    expect(effectiveMaterials(doc(cloth),[{...check,items:[checked(cloth,false)]}],true)[0]?.earlyAllowed).toBe(false);
  });
  it('uses a complete check despite no published physical stock or arrival event',()=>{
    const row=material();expect(effectiveMaterials(doc(row),[{id:'check',kind:'核配通过',items:[checked(row)],at:'2026-10-15T00:00:00Z'}])[0]).toMatchObject({available:true,verified:true,evidenceId:'check',missing:[]});
  });
  it('does not invent checks from published stock or an arrival',()=>{
    const row=material({available:true});expect(effectiveMaterials(doc(row),[{id:'arrival',kind:'到货',materialId:row.materialId,at:'2026-10-15T00:00:00Z'}])[0]).toMatchObject({available:false,verified:false,missing:['尚未逐项核验']});
  });
  it('lets a new-model designer delivery reach clerk recheck without releasing sewing or certifying receipt',()=>{
    const row=material({category:'辅料',name:'拉链'}),returned={id:'returned',kind:'缺项退回',items:[checked(row,false)],at:'2026-10-15T01:00:00Z'};
    expect(effectiveMaterials(doc(row),[returned],true)[0]).toMatchObject({supplyAvailable:false,available:false,verified:false});
    const delivered={id:'delivery',kind:'到货',materialId:row.materialId,at:'2026-10-15T02:00:00Z'};
    expect(effectiveMaterials(doc(row),[returned,delivered],true)[0]).toMatchObject({supplyAvailable:true,available:false,verified:false,earlyAllowed:false,evidenceId:'returned'});
  });
  it('never infers an exception from a free label or allows a cloth subtype',()=>{
    const row=material({category:'辅料',label:'拉链'});
    expect(isEarlyMaterialException(row)).toBe(false);
    expect(materialCheckError(row,checked(row,false),'缺料','2026-10-16')).toContain('实物');
    expect(DevelopmentMaterialSchema.safeParse(material({auxiliaryKind:'拉链'})).success).toBe(false);
  });
  it.each(['拉链','扁机'] as const)('records missing %s and waits for a later authorized arrival/substitution',auxiliaryKind=>{
    const row=material({category:'辅料',auxiliaryKind,expectedDate:'2026-10-16'}),items=[checked(row,false)];
    expect(materialCheckError(row,items[0],'缺料由设计师跟进',row.expectedDate)).toBeNull();
    expect(materialCheckError(row,items[0],'',row.expectedDate)).toContain('缺项说明');
    const check={id:'check',kind:'核配通过',items,at:'2026-10-15T01:00:00Z'};
    expect(effectiveMaterials(doc(row),[check])[0]).toMatchObject({earlyAllowed:true,available:false});
    expect(effectiveMaterials(doc(row),[check,{id:'old',kind:'到货',materialId:row.materialId,at:'2026-10-15T00:00:00Z'}])[0]?.available).toBe(false);
    for(const kind of ['到货','确认代用'])expect(effectiveMaterials(doc(row),[check,{id:'new',kind,materialId:row.materialId,at:'2026-10-15T02:00:00Z'}])[0]).toMatchObject({available:true,evidenceId:'new'});
  });
  it('does not let a later arrival erase a known specification defect',()=>{
    const row=material({category:'辅料',auxiliaryKind:'拉链'}),items=[{...checked(row),specification:false}];
    expect(materialCheckError(row,items[0],'规格不符',null)).toContain('规格');
    expect(effectiveMaterials(doc(row),[{id:'check',kind:'缺项退回',items,at:'2026-10-15T01:00:00Z'},{id:'arrival',kind:'到货',materialId:row.materialId,at:'2026-10-15T02:00:00Z'}])[0]).toMatchObject({available:false,evidenceId:'check',missing:['规格未核实','核料已退回，尚未复核通过；设计师处理本单补正／补料待办后，由开发文员在我的待办复核']});
  });
  it('does not treat all checked returned data as an approved check',()=>{
    const row=material({available:true}),returned={id:'returned',kind:'缺项退回',items:[checked(row)],at:'2026-10-15T01:00:00Z'};
    expect(effectiveMaterials(doc(row),[returned])[0]).toMatchObject({verified:false,available:false,supplyAvailable:true,earlyAllowed:false});
    const rechecked={id:'recheck',kind:'核配通过',items:[checked(row)],at:'2026-10-15T03:00:00Z'};
    expect(effectiveMaterials(doc(row),[returned,rechecked])[0]).toMatchObject({verified:true,available:true,evidenceId:'recheck',missing:[]});
  });
  it.each(['拉链','扁机'] as const)('keeps a returned missing %s blocked after arrival until the existing clerk recheck',auxiliaryKind=>{
    const row=material({category:'辅料',auxiliaryKind}),returned={id:'returned',kind:'缺项退回',items:[{...checked(row,false),color:false}],at:'2026-10-15T01:00:00Z'},arrival={id:'arrival',kind:'到货',materialId:row.materialId,at:'2026-10-15T02:00:00Z'};
    expect(effectiveMaterials(doc(row),[returned,arrival])[0]).toMatchObject({available:false,verified:false,earlyAllowed:false,supplyAvailable:true,evidenceId:'returned'});
  });
  it('matches stable IDs rather than identical material names',()=>{
    const old=material(),current=material({materialId:'00000000-0000-4000-8000-000000000002'});
    expect(effectiveMaterials(doc(current),[{id:'check',kind:'核配通过',items:[checked(old)],at:'2026-10-15T01:00:00Z'}])[0]?.available).toBe(false);
  });
});
