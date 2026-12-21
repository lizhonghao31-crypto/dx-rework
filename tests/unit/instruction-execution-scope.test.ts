import {describe,expect,it} from 'vitest';
import {executionLines} from '../../apps/api/src/production-platform/instruction-execution-scope.js';

describe('S07 original work by PO and by craft',()=>{
 const lines=[{lineId:'black',ordered:40,cut:40},{lineId:'blue',ordered:60,cut:60}];
 const steps=[{ref:'print',label:'印花'},{ref:'embroidery',label:'绣花'}];
 const part=[{lineId:'blue',quantity:10}];
 const moves=[
  {kind:'工艺发出',fact_id:'a',payload:{stepRef:'print',lines:part}},
  {kind:'工艺回仓',fact_id:'b',payload:{stepRef:'print',sendFactId:'a',lines:part}},
 ];
 it('does not free returned pieces or count a repair as additional work',()=>{
  const actual=executionLines(lines,steps,[...moves,
   {kind:'工艺发出',fact_id:'c',payload:{stepRef:'print',fromReturnId:'b',lines:part}},
   {kind:'工艺回仓',fact_id:'d',payload:{stepRef:'print',sendFactId:'c',lines:part}},
   {kind:'工艺发出',fact_id:'e',payload:{stepRef:'embroidery',fromReturnId:'d',lines:part}}]);
  expect(actual).toMatchObject([{processes:[{sent:0,remaining:40},{sent:0,remaining:40}]},
   {processes:[{sent:10,remaining:50},{sent:10,remaining:50}]}]);
 });
 it('isolates missing evidence to the affected PO and step, without making a legacy amount zero',()=>{
  const actual=executionLines(lines,steps,[...moves,
   {kind:'工艺发出',fact_id:'c',payload:{stepRef:'embroidery',fromReturnId:'missing',lines:part}}]);
  expect(actual).toMatchObject([{processes:[{remaining:40},{remaining:40}]},{processes:[{remaining:50},{remaining:null}]}]);
  expect(executionLines(lines,steps,[{kind:'工艺发出',fact_id:'d',payload:{stepRef:'print'}}])[1]?.processes)
   .toMatchObject([{remaining:null},{remaining:60}]);
  expect(executionLines([{lineId:'legacy',ordered:60,cut:null}],steps,[])[0]).toMatchObject({uncut:null,dispatched:null});
 });
});
