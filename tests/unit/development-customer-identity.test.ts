import {describe,it,expect} from 'vitest';
import {developmentCustomerIdentity as identity} from '../../apps/api/src/production-platform/development-customer-identity.js';
describe('S10 customer identity',()=>{
 it('uses one code and no duplicate when the master and published snapshot agree',()=>{
  expect(identity({source:'PD',published:'PD',order:'PD',original:'原客户',directoryName:'原客户'})).toEqual({customerCode:'PD',customerLabel:'PD · 原客户'});
 });
 it('recognizes an original noncommercial source without binding a name',()=>{
  expect(identity({source:null,generic:true})).toEqual({customerCode:null,customerLabel:'通用开发'});
  expect(identity({source:null,original:'同名',generic:true})).toEqual({customerCode:null,customerLabel:'同名 · 客户待核'});
  expect(identity({source:null,order:'AB',directoryName:'原客户'})).toEqual({customerCode:'AB',customerLabel:'AB · 原客户'});
 });
 it('preserves ambiguous historical text without converting it to a code',()=>{
  expect(identity({source:'PD',original:'原样文字',directoryName:'另一公司'})).toEqual({customerCode:'PD',customerLabel:'原样文字 · PD · 客户待核'});
  expect(identity({source:null,original:'原样文字'})).toEqual({customerCode:null,customerLabel:'原样文字 · 客户待核'});
 });
 it('shows conflicting or retired bindings without using them as a new customer',()=>{
  expect(identity({source:'PD',order:'AB',directoryName:'甲厂',original:'乙厂'})).toEqual({customerCode:'AB',customerLabel:'乙厂 · AB · PD · 客户待核'});
  expect(identity({source:'PD',preorder:'AB',order:'AB',directoryName:'原客户'}).customerLabel).toBe('AB · PD · 客户待核');
  expect(identity({source:'PD',published:'AB',directoryName:'原客户'}).customerLabel).toBe('PD · AB · 客户待核');
  expect(identity({source:'PD',directoryName:null}).customerLabel).toBe('PD · 客户待核');
 });
});
