import {secondaryCraftHref} from '../../apps/web/src/secondary-craft-quotation-page.js';
import {randomUUID as key} from 'node:crypto';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {expect,it} from 'vitest';
import {beijingCalendarDate,DigitalOrderCreateSchema,minimumInitialCustomerDate} from '@dx-rework/contracts/digital-production';
import {calculateBudget,type BudgetDocument} from '@dx-rework/contracts/digital-budget';
import {QuotationConfirmationSchema} from '@dx-rework/contracts/digital-quotation';
import {DigitalProductionIdentityService} from '../../apps/api/src/production-platform/identity-service.js';
import {DigitalQuotationService} from '../../apps/api/src/production-platform/quotation-service.js';
import {DigitalBudgetService} from '../../apps/api/src/production-platform/budget-service.js';
import {supplychainSettingsBrowser} from '../acceptance/supplychain-settings-browser.js';
import {bindFixtureCraftApprover} from '../helpers/secondary-craft-approval-fixture.js';

const url=process.env.ACCEPTANCE_CLOCK_TEST_DATABASE_URL??process.env.TEST_DATABASE_URL;
(url?it:it.skip)('S03 binds two PO prices to the assigned washing decision, customer confirmation and original budget',async()=>{
 const h=await supplychainSettingsBrowser(url!,join(process.env.RUNNER_TEMP??tmpdir(),'wash-po-'+key()),{fullApp:true});
 try{
  const {f,db}=h,designer=f.people['sample-designer']!,maker=f.people['embroidery-washing-merchandiser']!,
   worker=f.people['pattern-room-worker']!,merch=f.people.merchandiser!;
  const owner=await bindFixtureCraftApprover(f);
  const identity=new DigitalProductionIdentityService(db,true),quotes=new DigitalQuotationService(db,true),budgets=new DigitalBudgetService(db,true);
  const date=beijingCalendarDate(new Date());
  const order=await identity.createOrder(designer,DigitalOrderCreateSchema.parse({customerCode:'PD',productGroup:'男装',
   designStyleNo:'TEST PO '+key(),orderDate:date,primaryMerchandiserId:merch.actorId,lines:['黑','蓝'].map((color,i)=>({
    formalPoNo:'TEST-PO-'+i,color,customerDeliveryDate:minimumInitialCustomerDate(),sizes:[{size:'M',quantity:i?60:40}],
   }))}),key());
  const id=order.productionOrderId,resource={kind:'order' as const,id},rowId=key();
  const document:BudgetDocument={fabricType:'针织',productCategory:'上衣',monthSeries:'',date,currency:'人民币',
   freight:'40',cm:'',salePrice:'',outsourcingScope:'车缝',outsourcingUnitPrice:'',imageAttachmentIds:[],
   rows:[{rowId,section:'外发工序',category:'洗水',name:'TEST 订单原洗水',specification:'',unit:'件',supplier:'',unitPrice:'',consumption:''}]};
  const saved=await quotes.save(designer,resource,{expectedVersion:0,document,assignments:[{
   rowId,technicalAssigneeId:worker.actorId,priceAssigneeId:maker.actorId,priceRole:'embroidery_washing_merchandiser'}]},key());
  await quotes.fillRow(worker,resource,rowId,{expectedVersion:saved.version,consumption:'1'},key());
  const detail=await quotes.readSecondaryCraft(maker,resource,rowId);
  expect(detail.poLines?.map(row=>row.quantity)).toEqual([40,60]);
  const body={expectedVersion:0,mode:'in_house' as const,supplierId:null,unit:'件',unitPrice:'2',applicableQuantity:null,note:'',attachmentIds:[],
   poPrices:detail.poLines!.map((line,i)=>({...line,unitPrice:i?'3':'2'}))};
  await expect(quotes.writeSecondaryCraft(maker,resource,rowId,'submit',{...body,poPrices:[body.poPrices[0]!,{...body.poPrices[1]!,quantity:59}]},key())).rejects.toMatchObject({statusCode:409});
  const tab=await h.open(maker.actorId,1165,{},'/ui/home');
  try{
   const page=tab.page;
   await page.goto(new URL(secondaryCraftHref(resource,rowId),h.base).href);
   const black=page.getByLabel(/TEST-PO-0 黑.*40 件单价/).first(),blue=page.getByLabel(/TEST-PO-1 蓝.*60 件单价/).first();
   await black.waitFor({timeout:12000});
   await black.pressSequentially('2.25');
   expect(await blue.inputValue()).toBe('2.25');
   await blue.fill('');
   await page.getByRole('button',{name:'提交工艺报价审批'}).click();
   await page.getByText('请填写每个 PO 单价，最多两位小数。',{exact:true}).waitFor({timeout:7000});
   const [partial]=await Promise.all([page.waitForResponse(r=>r.url().endsWith(rowId+'/draft')&&r.request().method()==='PUT',{timeout:10000}),
    page.getByRole('button',{name:'保存工艺报价草稿'}).click()]);
   expect(partial.status(),await partial.text()).toBe(200);
   await page.reload();await black.waitFor({timeout:12000});
   expect(await black.inputValue()).toBe('2.25');expect(await blue.inputValue()).toBe('');
   await blue.fill('3');await black.fill('2');expect(await blue.inputValue()).toBe('3');
   const [result]=await Promise.all([page.waitForResponse(r=>r.url().endsWith(rowId+'/submit')&&r.request().method()==='POST',{timeout:10000}),
    page.getByRole('button',{name:'提交工艺报价审批'}).click()]);
   expect(result.status(),await result.text()).toBe(200);
  }finally{await tab.context.close();}
  const decide=(expectedVersion:number,k:string)=>quotes.writeSecondaryCraft(owner,resource,rowId,'decision',{expectedVersion,decision:'approved',reason:''},k);
  const once=key();
  await decide(2,once);await decide(2,once);
  const quote=await quotes.read(designer,resource);
  expect(quote.document?.rows[0]?.poPrices).toEqual(body.poPrices);
  expect(calculateBudget(quote.document!).cost).toBe('42.6');
  const confirm=QuotationConfirmationSchema.parse({expectedVersion:quote.version,customerCode:'PD',customerConfirmedTotal:'50',
   amountScope:'per_piece',quantity:null,quantityUnit:'件',currency:'人民币',taxBasis:'excludes_tax',sourceKind:'explicit_customer_confirmation',
   sourceField:'customerConfirmedTotal',templateVersion:'online-quotation-v1',evidenceNote:'TEST original',confirmedAt:new Date().toISOString(),
   workbenchPricing:{field:'customerUnitPrice',value:'50'}});
  await quotes.confirm(designer,resource,confirm,key());
  const sheet=await budgets.read(merch,id);
  expect(sheet.document?.rows[0]?.poPrices).toEqual(body.poPrices);
  expect(sheet.totals).toMatchObject({cost:'42.6',orderCost:'4260'});
  await expect(budgets.save(merch,id,{expectedVersion:sheet.version,document:{...sheet.document!,salePrice:'56.50'}},key())).rejects.toMatchObject({statusCode:409});
  await expect(budgets.save(merch,id,{expectedVersion:sheet.version,document:{...sheet.document!,rows:[]}},key())).rejects.toMatchObject({statusCode:409});
  const original=await h.open(merch.actorId,1165,{},'/ui/digital-production?budget='+id);
  try{
   const print=original.page.locator('section.budget-print-only').filter({hasText:'成本预算表'});
   await print.waitFor({state:'attached',timeout:12000});
   await original.page.emulateMedia({media:'print'});
   await print.waitFor({timeout:7000});
   const text=await print.innerText();
   expect(text).toContain('TEST-PO-0 黑');
   expect(text).toContain('TEST-PO-1 蓝');
   expect(text).toMatch(/4,?260[.]00/);
   expect(text).toContain('42.60');
  }finally{await original.context.close();}
  const correction={...body,expectedVersion:2,poPrices:[body.poPrices[0]!,{...body.poPrices[1]!,unitPrice:'3.5'}]};
  const repeated=key();
  await quotes.writeSecondaryCraft(maker,resource,rowId,'submit',correction,repeated);
  await quotes.writeSecondaryCraft(maker,resource,rowId,'submit',correction,repeated);
  await expect(quotes.writeSecondaryCraft(maker,resource,rowId,'submit',correction,key())).rejects.toMatchObject({statusCode:409});
  await decide(3,key());
  const newer=await quotes.read(designer,resource);
  expect(newer.document?.rows[0]?.poPrices).toEqual(correction.poPrices);
  expect(calculateBudget(newer.document!).orderCost).toBe('4290');
  expect((await db.query('SELECT count(*)::int AS n FROM digital_secondary_craft_quote_revisions WHERE row_id=$1',[rowId])).rows[0].n).toBe(3);
  expect((await budgets.read(merch,id)).canPublish).toBe(false);
  await quotes.confirm(designer,resource,{...confirm,expectedVersion:newer.version},key());
  const adopted=await budgets.adoptQuotation(merch,id,{expectedVersion:sheet.version,sourceQuoteVersion:newer.version},key());
  expect(adopted.document?.rows.filter(row=>row.rowId===rowId)).toMatchObject([{poPrices:correction.poPrices}]);
  expect(adopted.totals).toMatchObject({cost:'42.9',orderCost:'4290'});
 }finally{await h.writeEvidence();await h.dispose();}
});
