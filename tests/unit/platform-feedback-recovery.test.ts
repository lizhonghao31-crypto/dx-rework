import {afterEach,describe,it,expect,vi} from 'vitest';
import {downloadReportExport} from '../../apps/web/src/reporting/reporting-client.js';
import {instructionRequest} from '../../apps/web/src/production-instruction-panel.js';
import {readReceiptFacts} from '../../apps/web/src/order-receipt-facts.js';
import {initialInstruction} from '@dx-rework/contracts/production-instruction';
import {buildWorkbook} from '../../apps/api/src/reporting/xlsx-workbook.js';
const id='00000000-0000-4000-8000-000000000001';
afterEach(()=>vi.unstubAllGlobals());
describe('actual synchronous export feedback',()=>{
 it('uses the original filtered GET and actual XLSX without claiming browser persistence',async()=>{
  const bytes=buildWorkbook([{name:'TEST',rows:[['TEST',0]]}]);const fetch=vi.fn().mockResolvedValue(new Response(new Uint8Array(bytes),{headers:{'content-type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','content-disposition':`attachment; filename*=UTF-8''${encodeURIComponent('TEST 导出.xlsx')}`}}));vi.stubGlobal('fetch',fetch);
  const file=await downloadReportExport('rework_overview',{from:'2026-10-01',to:'2026-10-20',q:'TEST',limit:'100'});expect(file.filename).toBe('TEST 导出.xlsx');expect(new Uint8Array(await file.blob.arrayBuffer())).toEqual(new Uint8Array(bytes));expect(fetch).toHaveBeenCalledTimes(1);expect(fetch.mock.calls[0]![0]).toBe('/api/management/reports/rework_overview/export.xlsx?from=2026-10-01&to=2026-10-20&q=TEST&limit=100');expect(fetch.mock.calls[0]![1]).toMatchObject({credentials:'include'});expect(fetch.mock.calls[0]![1].method).toBeUndefined();
 });
 it.each(['wrong-type','wrong-file','refused','network'])('does not treat %s as a received export or create a task',async mode=>{
  const fetch=vi.fn();vi.stubGlobal('fetch',fetch);
  if(mode==='network')fetch.mockRejectedValue(new TypeError('TEST unreachable'));
  else if(mode==='refused')fetch.mockResolvedValue(Response.json({error:{code:'FORBIDDEN',message:'TEST当前身份无报表导出权限'}},{status:403}));
  else fetch.mockResolvedValue(new Response('TEST invalid',{headers:{'content-type':mode==='wrong-type'?'text/html':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}}));
  await expect(downloadReportExport('rework_overview',{})).rejects.toThrow();expect(fetch).toHaveBeenCalledTimes(1);
 });
 it('keeps a cancelled GET distinct from an uncertain write',async()=>{const controller=new AbortController();controller.abort();const fetch=vi.fn();vi.stubGlobal('fetch',fetch);await expect(downloadReportExport('rework_overview',{},controller.signal)).rejects.toMatchObject({name:'AbortError'});expect(fetch).not.toHaveBeenCalled();});
});
describe('actual instruction and receipt boundaries',()=>{
 const instruction={order:{productionOrderId:id,lines:[]},document:initialInstruction(),version:1,canEdit:true,cutStarted:false};
 const facts={orderId:id,lines:[],outstanding:[],canOpenReceiving:false,canOpenWages:false,closed:null};
 it('preserves a historical instruction extension and rejects an incomplete successful write',async()=>{
  const historical={...instruction,document:{...instruction.document,legacyNote:'TEST保留旧扩展'}};vi.stubGlobal('fetch',vi.fn().mockResolvedValueOnce(Response.json(historical)).mockResolvedValueOnce(Response.json({})));
  expect(await instructionRequest(`orders/${id}/instruction?version=1`)).toEqual(historical);
  await expect(instructionRequest(`orders/${id}/instruction`,'PUT',{expectedVersion:0,document:instruction.document},'TEST-original')).rejects.toMatchObject({status:200,code:'INVALID_RESPONSE',resultUnknown:true});
 });
 it('reads only the exact order receipt history, including frozen records, rejecting incomplete facts',async()=>{
  const history={...facts,closed:{closedAt:'2026-10-20T12:00:00Z',closedBy:'TEST原主管',reason:'TEST原原因',outstanding:['TEST未完']}};
  const fetch=vi.fn().mockResolvedValueOnce(Response.json(facts)).mockResolvedValueOnce(Response.json(history))
   .mockResolvedValueOnce(Response.json({...facts,orderId:'00000000-0000-4000-8000-000000000002'}))
   .mockResolvedValueOnce(Response.json({...facts,closed:{reason:'TEST缺时间'}}));
  vi.stubGlobal('fetch',fetch);
  expect(await readReceiptFacts(id)).toEqual(facts);
  expect(await readReceiptFacts(id)).toEqual(history);
  await expect(readReceiptFacts(id)).rejects.toMatchObject({code:'INVALID_RESPONSE'});
  await expect(readReceiptFacts(id)).rejects.toMatchObject({code:'INVALID_RESPONSE'});
  for(const [url,init] of fetch.mock.calls){
   expect(url).toBe(`/api/digital-production/orders/${id}/receipt-facts`);
   expect(init.method).toBe('GET');
  }
 });
});
