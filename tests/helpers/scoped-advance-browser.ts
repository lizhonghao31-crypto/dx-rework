import {expect} from 'vitest';
import {join} from 'node:path';
import type {ProductionReadinessState} from '@dx-rework/contracts/production-readiness';
import type {supplychainSettingsBrowser} from '../acceptance/supplychain-settings-browser.js';
import {selectReceiptImage} from './warehouse-receipt-file.js';

export async function scopedAdvanceBrowser(h:Awaited<ReturnType<typeof supplychainSettingsBrowser>>,style:string,blue:string){
 const merch=h.f.people.merchandiser!,warehouse=h.f.people.warehouse!;
 const finance=await h.dedicated('finance_director');
 const buyer=await h.open(merch.actorId,1363,{},'/ui/digital-production?workspace=merchandiser&kind=preparation&search='+style);
 const p=buyer.page;
 p.setDefaultTimeout(18000);
 const enter=async()=>{
  await p.getByRole('button',{name:'办理本单投面辅料',exact:true}).click();
  await p.getByRole('region',{name:'采购清单'}).waitFor();
 };
 const write=async(path:string,name:string)=>{
  const [r]=await Promise.all([p.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/'+path)),
   p.getByRole('button',{name,exact:true}).click()]);
  expect(r.status(),await r.text()).toBe(200);
  return await r.json() as ProductionReadinessState;
 };
 try{
  await enter();
  await p.getByRole('button',{name:'申请预投料'}).click();
  for(const [name,quantity] of [['TEST 斜纹棉','120'],['TEST 里布','15']] as const){
   await p.getByRole('checkbox',{name:new RegExp(name)}).check();
   await p.getByLabel('申请数量 · '+name).fill(quantity);
  }
  await p.getByLabel('提前投料原因').fill('TEST 蓝色专用配布与共用主布');
  const requested=await write('advance-purchases','提交财务');
  expect(requested.purchasePlan?.requests[0]).toMatchObject({total:'1575',status:'pending'});
  const review=await h.open(finance.id,390,{},'/ui/my-tasks'),fp=review.page;
  try{
   await fp.locator('.my-todo-row').filter({hasText:'预投料联系单'}).getByText('审核预投料联系单',{exact:false}).first().click();
   await fp.locator('.pp').getByText(/TEST 蓝色专用配布/).waitFor();
   const [r]=await Promise.all([fp.waitForResponse(r=>r.url().endsWith('/decision')),
    fp.getByRole('button',{name:'审核通过',exact:true}).click()]);
   expect(r.status(),await r.text()).toBe(200);
  }finally{await review.close();}
  await p.getByRole('button',{name:'返回跟单列表'}).click();
  await enter();
  const main=p.getByLabel('TEST 斜纹棉 · 本次采购量'),extra=p.getByLabel('TEST 里布 · 本次采购量');
  const fill=p.getByRole('button',{name:'一键填入余量',exact:true});
  await fill.click();
  expect(await main.inputValue()).toBe('120');
  await p.screenshot({path:join(h.evidence,'advance-desktop.png'),fullPage:true});
  console.log('009',h.evidence,'配布输入',await extra.inputValue(),'禁用',await extra.isDisabled());
  expect(await extra.inputValue()).toBe('15');
  expect(await extra.isEnabled()).toBe(true);
  await extra.fill('6');
  await main.fill('');
  await fill.click();
  expect(await extra.inputValue()).toBe('6');
  await extra.fill('');
  const first=await write('materials','登记本次投料');
  expect(first.purchasePlan).toMatchObject({mode:'advance',remainingCost:'135',rows:[{remaining:'0'},{remaining:'15'}]});
  for(const [amount,remainder] of [['6','9'],['9','0']] as const){
   await p.setViewportSize({width:390,height:844});
   await fill.click();
   expect(await extra.inputValue()).toBe(amount==='6'?'15':'9');
   if(amount==='6'){
    await extra.fill('16');
    await p.getByText('超出已批数量',{exact:true}).waitFor();
    await extra.fill(amount);
    await p.screenshot({path:join(h.evidence,'advance-mobile.png'),fullPage:true});
    expect(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
   }
   const paid=await write('materials','登记本次投料');
   expect(paid.purchasePlan?.rows[1]).toMatchObject({advanceLineIds:[blue],remaining:remainder,amount:'135'});
   expect(paid.facts.find(x=>x.kind==='material_investment')?.state).toBe(remainder==='0'?'ready':'partial');
   expect(paid.facts.find(x=>x.kind==='material_investment')?.quantities).toEqual(expect.arrayContaining([
    expect.objectContaining({lineId:null,quantity:120}),expect.objectContaining({lineId:blue,quantity:remainder==='0'?15:6})]));
  }
 }catch(e){console.log('009 buyer',p.url(),(await p.locator('body').innerText()).slice(-590));throw e;}
 finally{await buyer.close();}
 const tab=await h.open(warehouse.actorId,1165,{},'/ui/digital-production?workspace=warehouse&tab=receive'),wp=tab.page;
 try{
  wp.setDefaultTimeout(15000);
  const queue=wp.getByRole('region',{name:'待收料',exact:true});
  await queue.getByRole('textbox',{name:'搜索订单ID、PO 或物料',exact:true}).fill(style+'-2');
  await queue.getByRole('button',{name:'搜索',exact:true}).click();
  await queue.getByRole('row').filter({hasText:'TEST 里布'}).getByRole('link',{name:'实际收料'}).click();
  const form=wp.getByRole('region',{name:'仓库实际收料',exact:true});
  await form.getByRole('textbox',{name:'本次数量（米）',exact:true}).waitFor();
  expect.soft(await form.innerText()).toMatch(/已实收：0 米\s*·\s*采购待收：15 米/);
  await wp.screenshot({path:join(h.evidence,'before-receipt.png'),fullPage:true});
  await form.getByRole('textbox',{name:'本次数量（米）',exact:true}).fill('15');
  await selectReceiptImage(wp,h);
  const [r]=await Promise.all([wp.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/warehouse-receipts')),
   form.getByRole('button',{name:'保存实际收料',exact:true}).click()]);
  expect(r.status(),await r.text()).toBe(200);
  expect(r.request().postDataJSON()).toMatchObject({quantity:'15',lineId:blue});
  await form.getByText(/已实收：15 米\s*·\s*采购待收：0 米/).waitFor();
 }catch(e){console.log('009 warehouse',(await wp.locator('body').innerText()).slice(-600));throw e;}
 finally{await tab.close();}
}
