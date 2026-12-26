import {afterEach,expect,it,vi} from 'vitest';
import {budgetRequest} from '../../apps/web/src/digital-budget-panel.js';
const document={fabricType:'TEST',productCategory:'TEST',monthSeries:'',date:'2026-10-20',currency:'人民币',rows:[],freight:'',cm:'',salePrice:'',outsourcingScope:'TEST车缝',outsourcingUnitPrice:'1',imageAttachmentIds:[]};
const sheet={productionOrderId:'TEST-order',version:1,status:'draft',document,canEdit:true,canSubmitSourcing:false,designerName:'TEST设计师',merchandiserName:null};
afterEach(()=>vi.unstubAllGlobals());
const original={...sheet,status:'published',canEdit:false};
const envelope=(sheet:unknown)=>({order:{productionOrderId:'TEST-order'},sheet});
const path='orders/TEST-order/budget/original-versions/1';
it.each([{...original,productionOrderId:'wrong'},{...original,version:'1'},{...original,document:{rows:[null]}},{...original,document:null},{...original,version:8},{...original,status:'draft'},{...original,canEdit:true},{...original,canSubmitSourcing:true}])('refuses mismatched historical receipts',async value=>{
 vi.stubGlobal('fetch',vi.fn().mockResolvedValue(Response.json(envelope(value))));
 await expect(budgetRequest(path,'TEST-order',1)).rejects.toMatchObject({code:'INVALID_RESPONSE',status:200});
});
it('reads only the pinned original and preserves explicit errors',async()=>{
 const fetch=vi.fn().mockResolvedValue(Response.json(envelope(original)));vi.stubGlobal('fetch',fetch);
 await expect(budgetRequest(path,'TEST-order',1)).resolves.toEqual(original);
 expect(fetch.mock.calls[0]![1].method).toBe('GET');
 expect(fetch.mock.calls[0]![1].body).toBeUndefined();
 fetch.mockResolvedValue(Response.json({error:{code:'FORBIDDEN',message:'TEST 当前身份不可查历史'}},{status:403}));
 await expect(budgetRequest(path,'TEST-order',1)).rejects.toMatchObject({code:'FORBIDDEN',status:403,resultUnknown:false});
});
it('preserves readable historical extra data without enforcing a new write format on reads',async()=>{const legacy={...original,document:{...document,outsourcingScope:undefined,legacyNote:'TEST原历史备注'}};vi.stubGlobal('fetch',vi.fn().mockResolvedValue(Response.json(envelope(legacy))));await expect(budgetRequest(path,'TEST-order',1)).resolves.toMatchObject({document:{legacyNote:'TEST原历史备注'}});});

it.each([original,{order:{productionOrderId:'wrong'},sheet:original},envelope({...original,reviewId:'v1'})])('does not treat another order or a cost review as a pinned original',async response=>{
 vi.stubGlobal('fetch',vi.fn().mockResolvedValue(Response.json(response)));
 await expect(budgetRequest(path,'TEST-order',1)).rejects.toMatchObject({code:'INVALID_RESPONSE'});
});
it('uses current cost handoff directly for a task without a historical version',async()=>{
 const current={...original,reviewId:'review',version:3};
 const fetch=vi.fn().mockResolvedValue(Response.json(current));vi.stubGlobal('fetch',fetch);
 await expect(budgetRequest('orders/TEST-order/cost-handoff','TEST-order')).resolves.toEqual(current);
 expect(fetch.mock.calls[0]![0]).toContain('orders/TEST-order/cost-handoff');
});
