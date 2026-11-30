import {describe,expect,it} from 'vitest';
import {boardRevisionRoute} from '../../apps/api/src/production-platform/development-board-revision-route.js';
import type {DigitalTaskKind} from '../../apps/api/src/production-platform/task-access-repository.js';
const normal:DigitalTaskKind[]=['development_pattern','development_cutting','development_craft_dispatch','development_printing','development_craft_confirmation','development_craft_dispatch','development_printing','development_craft_confirmation','development_sewing_transfer','development_sewing','development_tail_check','development_confirmation'];
describe('isolated board revision routing',()=>{
 it('retains exactly the board process instead of starting two old craft steps',()=>{
  expect(boardRevisionRoute(normal,false)).toEqual(['development_pattern','development_cutting','development_sewing','development_tail_check','development_confirmation']);
 });
 it('keeps a genuine material prerequisite but does not invent missing board work',()=>{
  expect(boardRevisionRoute(normal,true)[0]).toBe('development_materials');
  expect(()=>boardRevisionRoute(normal.filter(kind=>kind!=='development_cutting'),false)).toThrow('原纸样、裁板或车板');
 });
});
