import {describe,it,expect} from 'vitest';
import {developmentFabricReportScope as scope} from '@dx-rework/contracts/digital-development-execution';
describe('S11 production report history',()=>{
 const report={scope:{roundNumber:5},materialIds:['fabric-A']};
 const material=new Set(['fabric-A']);
 it('never attributes a later report to an earlier round on the same material',()=>{
  expect(scope(report,3,material)).toBe('outside');
  expect(scope(report,4,material,5)).toBe('outside');
  expect(scope(report,5,material)).toBe('own');
 });
 it('requires both an explicit adoption and the same material for a later round',()=>{
  expect(scope(report,6,material)).toBe('outside');
  expect(scope(report,6,new Set(['fabric-B']),5)).toBe('outside');
  expect(scope(report,6,material,5)).toBe('inherited');
 });
 it('keeps historical holds with no reliable round visible for verification',()=>{
  expect(scope({scope:null},4,material)).toBe('unknown');
  expect(scope({scope:{roundNumber:0}},5,material)).toBe('unknown');
 });
});
