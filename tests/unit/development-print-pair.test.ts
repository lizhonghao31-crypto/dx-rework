import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {describe,expect,it} from 'vitest';
import type {DevelopmentSheet} from '@dx-rework/contracts/digital-development';
import {initialDevelopmentDocument} from '../../apps/web/src/digital-development-editing.js';
import {DevelopmentPrint} from '../../apps/web/src/digital-development-print.js';

const sheet=(garment:'上衣'|'裤子'):DevelopmentSheet=>{
 const document={...initialDevelopmentDocument(garment),templateConfirmed:true as const,
  sizes:['实际尺码'],sizeQuantities:[2],quantity:2,measurements:[{name:'原自定义尺寸',values:['3 1/2']}],orderDate:'2026-11-02',returnDate:'2026-11-28'};
 return {sourceId:'source-exact',designStyleNo:'DX-原款号',numberedIdentity:{orderNumber:'DX-母单身份'},temporaryStyleNo:'不当款号',
  customerCode:'原客户',designerName:'原设计师',developmentType:'头版',version:4,roundNumber:1,status:'published',
  document,publishedAt:'2026-11-20T07:00:00Z',taskId:null,canEdit:false,materialEvents:[]};
};
const html=(value:DevelopmentSheet)=>renderToStaticMarkup(createElement(DevelopmentPrint,{sheet:value,document:value.document!,imageUrl:id=>`/original/${id}`}));

describe('single A4 development board',()=>{
 it('retains the original style and saved measurements, with distinct trustworthy dates',()=>{
  for(const garment of ['上衣','裤子'] as const){
   const value=sheet(garment);
   value.printTiming={executionRoundId:'own-native-round',dispatchedOn:'2026-11-21',returnedOn:'2026-11-24',dispatchedDocumentVersion:3};
   value.printRevision={sourceRound:2,revisionNumber:6};
   const markup=html(value);
   expect(markup).toContain(garment==='上衣'?'data-garment-layout="top"':'data-garment-layout="trousers"');
   for(const item of ['DX-母单身份','DX-原款号','原自定义尺寸','实际尺码','3 1/2','复版6 · 本单第1轮','2026-11-21','发板依据 v3','2026-11-24','2026-11-28'])expect(markup).toContain(item);
   expect(markup).not.toMatch(/2026-11-02|2026-11-20|data-print-document="客户评语单"/);
  }
 });
 it('does not render the former adopted feedback in a development board',()=>{
  const value=sheet('裤子');
  const markup=html(Object.assign(value,{printFeedback:{text:'原评语不随版单打印',sourceRound:3,version:2,images:[
   {attachmentId:'legacy-feedback',url:'/original/legacy-feedback.png'},
  ]}}));
  expect(markup).not.toMatch(/原评语不随版单打印|legacy-feedback|客户评语单/);
  expect(markup.match(/data-print-document=/g)).toHaveLength(1);
 });
 it('prints every original auxiliary row including duplicate names and long specifications',()=>{
  const value=sheet('上衣');
  const base={category:'辅料' as const,supplier:'',label:'',width:'',weight:'',composition:'',color:'',quantity:'',requiredThisRound:false,available:false,expectedDate:null};
  const specification='聚酯纤维百分之九十八及氨纶百分之二，浅色衬布内侧采用防滑处理保留完整说明';
  value.document!.materials=Array.from({length:5},(_,index)=>({...base,materialId:'row-'+index,
   name:index===4?'末行辅料':'重复车缝辅料',specification:index===3?specification:'原规格'+index,consumption:index+1+'件'}));
  const markup=html(value);
  expect(markup.match(/重复车缝辅料/g)).toHaveLength(4);
  expect(markup).toContain(specification);
  expect(markup).toContain('末行辅料');
  expect(markup.indexOf(specification)).toBeLessThan(markup.indexOf('末行辅料'));
  expect(markup).toContain('5件');
 });
 it('does not print execution dates or an urgent marker on unpublished versions',()=>{
  const value=sheet('上衣');
  value.document!.rush=true;
  expect(html(value)).toContain('development-paper-rush');
  value.status='draft';value.printTiming={executionRoundId:'not-this-draft',dispatchedOn:'2026-11-26'};
  expect(html(value)).not.toMatch(/2026-11-26|development-paper-rush|data-print-document="客户评语单"/);
 });
 it('does not pass a generated identity through as a separately recorded style',()=>{
  const value=sheet('上衣');
  value.designStyleNo=value.numberedIdentity!.orderNumber!;
  expect(html(value)).toContain('<dt>款号</dt><dd>—</dd>');
  expect(html(value)).toContain('<dt>订单ID</dt><dd>DX-母单身份</dd>');
 });
});
