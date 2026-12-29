import {expect,it} from 'vitest';
import {factoryCompletionOccurrence,factoryCompletionTimeQuality} from '../../apps/api/src/production-platform/factory-completion-occurrence.js';
const at='2026-11-15T19:39:00.123Z';
const task={task_id:'TEST-task',task_kind:'warehouse_dispatch',route_instance_id:'TEST-prep',completed_at:'2026-11-15T19:41:46.479Z'};
const factory={preparationId:'TEST-prep',craftKey:null,facts:{warehouse_dispatch:{businessCompleted:true,batchCoverageComplete:true}},windows:[{kind:'warehouse_dispatch',stepRef:null,lineIds:['TEST-po1'],complete:true,completedAt:'2026-11-15T18:00:00.000Z'},{kind:'warehouse_dispatch',stepRef:null,lineIds:['TEST-po2'],complete:true,completedAt:at}]};
it('uses the last real complete dispatch in its original scope, never a generic administration timestamp',()=>{
 const before=structuredClone(factory);
 expect(factoryCompletionOccurrence(task,factory)).toEqual({kind:'known',at});
 expect(factory).toEqual(before);
});
it('cannot complete a physical scope with missing quantity, missing actual time or a different route',()=>{
 for(const change of [{...factory,facts:{warehouse_dispatch:{businessCompleted:false,batchCoverageComplete:false}}},{...factory,windows:factory.windows.map((w,i)=>i?{...w,completedAt:null}:w)},{...factory,windows:[]}])expect(factoryCompletionOccurrence(task,change)).toEqual({kind:'unknown'});
 expect(factoryCompletionOccurrence({...task,route_instance_id:'TEST-other'},factory)).toEqual({kind:'not_applicable'});
});

it('never upgrades an old reported batch by completing another physical step now',()=>{
 const older=[{kind:'工艺回仓',step_ref:'first'}];
 expect(factoryCompletionTimeQuality('process_logistics','first',at,older)).toBe('补报未核实');
 expect(factoryCompletionTimeQuality('process_logistics','second',at,older)).toBe('现场登记');
 expect(factoryCompletionTimeQuality('process_logistics',null,at,older)).toBe('补报未核实');
 expect(factoryCompletionTimeQuality('bulk_qc','first',at,older)).toBe('现场登记');
 expect(factoryCompletionTimeQuality('warehouse_dispatch',null,at,older)).toBe('现场登记');
 expect(factoryCompletionTimeQuality('warehouse_dispatch',null,at,[...older,{kind:'仓库实际发厂',step_ref:null}])).toBe('补报未核实');
 expect(factoryCompletionTimeQuality('warehouse_dispatch',null,null,[])).toBe('缺失');
});
