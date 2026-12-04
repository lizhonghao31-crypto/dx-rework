import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {afterAll,beforeAll,describe,it,expect,vi} from 'vitest';
import type {DevelopmentWorkspaceResult} from '@dx-rework/contracts/digital-development-workspace';
import {testExecutionConfig} from '../../scripts/test-execution-config.mjs';
import {cockpitHomeBrowser} from '../acceptance/m01-cockpit-home-native-browser.js';
vi.setConfig({testTimeout:testExecutionConfig.correctnessTimeoutMs,hookTimeout:testExecutionConfig.correctnessTimeoutMs});
const url=process.env.ACCEPTANCE_CLOCK_TEST_DATABASE_URL??process.env.TEST_DATABASE_URL;
(url?describe.sequential:describe.skip)('PERF07 full production application workspace pages',()=>{
 let h:Awaited<ReturnType<typeof cockpitHomeBrowser>>;
 beforeAll(async()=>{h=await cockpitHomeBrowser({databaseUrl:url!,indexed:true,workbenchKpis:true,productionAssets:true,mixedNative:true,orderCount:31,evidence:join(process.env.M01_SETTINGS_NATIVE_EVIDENCE??tmpdir(),'workspace-pages-'+randomUUID()),...(process.env.M01_SETTINGS_BROWSER_EXECUTABLE?{executablePath:process.env.M01_SETTINGS_BROWSER_EXECUTABLE}:{})});});
 afterAll(async()=>{await h?.dispose();});
 // Besides the scale cohort the original homepage creates one real shortage order.
 const expectedOrdered=()=>new Set([...h.orders,h.shortage.productionOrderId]).size;
 it('shows15 current native designer rows with the original complete app and correct later page',async()=>{
  const {context,page}=await h.open();try{
   const workspaceReads:string[]=[],optionReads:string[]=[];
   page.on('request',request=>{const url=new URL(request.url());if(request.method()!=='GET')return;
    if(url.pathname.endsWith('/workspaces/designer'))workspaceReads.push('designer:'+Number(url.searchParams.get('page')??'1'));
    if(url.pathname.endsWith('/workspaces/pattern'))workspaceReads.push('pattern:'+Number(url.searchParams.get('page')??'1'));
    if(['/api/digital-production/options','/api/digital-production/access/options'].includes(url.pathname))optionReads.push(url.pathname);
   });
   const search=new URLSearchParams({workspace:'designer',businessView:'ordered',customer:'PD',search:h.prefix});
   const response=page.waitForResponse(value=>value.url().includes('/workspaces/designer?')&&value.request().method()==='GET');await page.goto(h.base+'/ui/digital-production?'+search);const first=await response;expect(first.status()).toBe(200);
   const firstPage=await first.json();
   await expect.poll(()=>page.locator('.development-list-panel tbody tr').count(),{timeout:12000}).toBe(15);
   expect(await page.getByRole('alert').count()).toBe(0);
   await expect.poll(()=>new Set(optionReads).size).toBe(2);
   const initialOptionReads=[...optionReads];
   const next=page.getByRole('button',{name:'下一页',exact:true});
   const nextResponse=page.waitForResponse(value=>value.url().includes('/workspaces/designer?')&&value.request().method()==='GET'&&new URL(value.url()).searchParams.get('page')==='2');
   for(let attempt=0;attempt<8;attempt++){try{await next.click({timeout:1500});break;}catch(error){const notice=page.locator('[aria-label="站内提醒"]');if(!await notice.isVisible()||attempt===7)throw error;await notice.getByRole('button',{name:'我知道了',exact:true}).click();}}
   await expect.poll(()=>new URL(page.url()).searchParams.get('page')).toBe('2');
   const later=await nextResponse;expect(later.status()).toBe(200);const secondPage=await later.json();expect(secondPage).toMatchObject({page:2,total:31,counts:firstPage.counts});
   expect(new Set([...firstPage.items,...secondPage.items].map(item=>item.journey.id)).size).toBe(30);
   await expect.poll(()=>page.locator('.development-list-panel tbody tr').count(),{timeout:12000}).toBe(15);
   expect(optionReads).toEqual(initialOptionReads);
   await page.screenshot({path:join(h.evidence,'designer-page2.png'),fullPage:true});
   const previousResponse=page.waitForResponse(value=>value.url().includes('/workspaces/designer?')&&new URL(value.url()).searchParams.get('page')==='1');
   await page.getByRole('button',{name:'上一页',exact:true}).click();expect((await previousResponse).status()).toBe(200);
   for(const key of ['customer','search','businessView'])expect(new URL(page.url()).searchParams.get(key)).toBe(search.get(key));
   const patternResponse=page.waitForResponse(value=>value.url().includes('/workspaces/pattern?'));await page.goto(h.base+'/ui/digital-pattern-room?scope=all&state=all');const patternReply=await patternResponse;expect(patternReply.status()).toBe(200);const pattern=await patternReply.json();await page.locator('.pattern-board-columns').waitFor();await expect.poll(()=>page.locator('.pattern-task-card').count(),{timeout:12000}).toBe((pattern.boardPreview??[]).length);
   expect(workspaceReads).toEqual(['designer:1','designer:2','designer:1','pattern:1']);
   await page.screenshot({path:join(h.evidence,'pattern-current-board.png'),fullPage:true});
  }finally{await context.close();}
 });
 it('keeps available rows and original controls when one order fails, without false totals or empty states',async()=>{
  const {context,page}=await h.open(),target=h.orders[0]!;try{
   await h.corruptProjection(target);const response=page.waitForResponse(value=>value.url().includes('/workspaces/designer?')&&value.request().method()==='GET');await page.goto(h.base+'/ui/digital-production?workspace=designer&view=ordered');const read=await response;expect(read.status()).toBe(200);
   expect(await read.json()).toMatchObject({total:null,freshness:{failed:1},businessCounts:{ordered:expectedOrdered()}});
   await page.getByRole('status').filter({hasText:'当前筛选结果不完整，数量待核对'}).waitFor();
   expect(await page.locator('.development-list-panel tbody tr').count()).toBe(15);
   expect(await page.getByRole('navigation',{name:'分页',exact:true}).count()).toBe(0);
   expect(await page.getByText('当前视图暂无档案',{exact:true}).count()).toBe(0);
   expect(await page.locator('.development-kpi-2').innerText()).toContain(String(expectedOrdered()));
   expect(await page.getByText('部分订单信息尚未更新，数量暂不显示。',{exact:true}).count()).toBe(0);
   await page.screenshot({path:join(h.evidence,'designer-one-failure.png'),fullPage:true});
   // The actual development board excludes this bulk-only failed mother.
   const unaffected=page.waitForResponse(value=>value.url().includes('/workspaces/pattern?'));await page.goto(h.base+'/ui/digital-pattern-room?scope=all&state=all');const boardReply=await unaffected;expect(boardReply.status()).toBe(200);const board=await boardReply.json();expect(board.freshness).toBeUndefined();expect(board.total).not.toBeNull();
  }finally{await h.repairProjection(target);await context.close();}
 });
 it('keeps reliable totals and page2 controls after a display-only detail failure, then rereads that page',async()=>{
  const {context,page}=await h.open();let fail=true,total:number|undefined,ordered:number|undefined,failedStyle:string|undefined;
  try{
   // Inject only the display failure response; identity, selection and counts
   // still come from the original signed full application's actual API.
   await page.route('**/workspaces/designer?**',async route=>{const response=await route.fetch(),body=await response.json();total=body.total;ordered=body.businessCounts?.ordered;
    if(fail&&body.items.length){const {journey,business}=body.items.splice(0,1)[0];failedStyle=journey.designStyleNo;
     body.detailFailures=[{journeyId:journey.id,designStyleNo:failedStyle}];body.unavailableRows=[{position:0,journeyId:journey.id,sourceId:journey.sourceId,orderId:journey.orderId,designStyleNo:failedStyle,styleName:journey.styleName,customer:journey.customer,designer:journey.designer,createdAt:journey.createdAt,businessKind:business?.kind}];}
    await route.fulfill({response,json:body});
   });
   const response=page.waitForResponse(value=>value.url().includes('/workspaces/designer?'));await page.goto(h.base+'/ui/digital-production?workspace=designer&view=ordered&page=2');expect((await response).status()).toBe(200);
   await page.getByRole('status').filter({hasText:'的详情读取失败'}).waitFor();const rows=page.locator('.development-list-panel tbody tr');expect(await rows.count()).toBe(15);
   expect(await rows.first().locator('td').first().innerText()).toBe('16');expect(await rows.first().getByText(failedStyle!,{exact:true}).isVisible()).toBe(true);expect(await rows.first().getByText('明细读取失败',{exact:true}).isVisible()).toBe(true);
   const unavailable=rows.first();
   expect(await unavailable.getByRole('cell').count()).toBe(11);
   const placeholder=unavailable.locator('.development-list-thumbnail').getByText('暂无款图',{exact:true});
   expect(await placeholder.boundingBox()).toMatchObject({width:36,height:36});
   const originalLink=unavailable.getByRole('link',{name:failedStyle,exact:true});
   expect(new URL((await originalLink.getAttribute('href'))!,h.base).searchParams.get('returnTo')).toContain('page=2');
   expect(await page.getByRole('navigation',{name:'分页',exact:true}).count()).toBe(1);expect(new URL(page.url()).searchParams.get('page')).toBe('2');expect(total).toBe(expectedOrdered());expect(ordered).toBe(expectedOrdered());expect(await page.locator('.development-kpi-2').innerText()).toContain(String(ordered));expect(await page.getByText('部分订单信息尚未更新，数量暂不显示。',{exact:true}).count()).toBe(0);
   fail=false;const restored=page.waitForResponse(value=>value.url().includes('/workspaces/designer?'));await page.getByRole('button',{name:'重新读取本页',exact:true}).click();expect((await restored).status()).toBe(200);await expect.poll(()=>page.locator('.development-list-panel tbody tr').count(),{timeout:12000}).toBe(15);expect(new URL(page.url()).searchParams.get('page')).toBe('2');
  }finally{await context.close();}
 });
 it('lays out original workspace identities and retains style and PO search, entry, and return',async()=>{
  const {context,page}=await h.open();
  const list=page.getByRole('region',{name:'开发工作区列表，可横向查看全部列'});
  const row=(number:string)=>list.getByRole('row').filter({has:page.getByText(number,{exact:true})});
  const equal='PDMLH2027P02-101',different='PDMLH2027P02-102';
  let legacy:{id:string;style:string}|undefined,alternateStyle:string|undefined;
  try{
   // Only vary the presentation facts against the original signed listing.
   // Pagination, searches, row keys, links and the opened detail are native.
   await page.route('**/workspaces/designer?**',async route=>{
    const response=await route.fetch(),body=await response.json() as DevelopmentWorkspaceResult;
    const query=new URL(route.request().url()).searchParams;
    if(query.get('search')===h.prefix&&body.page===1){
     const original=body.items.find(item=>item.journey.sourceId&&item.journey.designStyleNo.length>33);
     expect(original).toBeDefined();
     const journey=original!.journey;
     expect(journey.identity?.businessNumber??null).toBeNull();
     legacy={id:journey.sourceId!,style:journey.designStyleNo};
     journey.styleImageUrl=null;
     const [same,alternate]=body.items.filter(item=>item!==original);
     expect(same&&alternate).toBeTruthy();
     same!.journey.designStyleNo=equal;
     same!.journey.identity={kind:'production',businessNumber:equal,reason:null};
     same!.journey.styleImageUrl='/api/test-identity-thumbnail/available.svg';
     same!.orderRush=true;
     alternateStyle=alternate!.journey.designStyleNo;
     alternate!.journey.identity={kind:'production',businessNumber:different,reason:null};
     alternate!.journey.styleImageUrl='/api/test-identity-thumbnail/missing.svg';
    }
    await route.fulfill({response,json:body});
   });
   await page.route('**/api/test-identity-thumbnail/*',route=>route.request().url().endsWith('/available.svg')
    ?route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="80" height="40"><rect width="80" height="40" fill="#275976"/></svg>'})
    :route.fulfill({status:404}));
   const searchResponse=(keyword:string)=>page.waitForResponse(response=>{
    const url=new URL(response.url());
    return url.pathname.endsWith('/workspaces/designer')&&url.searchParams.get('search')===keyword&&!url.searchParams.has('selected');
   });
   const initial=searchResponse(h.prefix);
   await page.goto(h.base+'/ui/digital-production?'+new URLSearchParams({workspace:'designer',section:'workspace',search:h.prefix}));
   expect((await initial).ok()).toBe(true);
   await row(equal).getByText('急单',{exact:true}).waitFor();
   expect(await list.getByRole('columnheader').allTextContents()).toEqual(['序号','款图 / 订单ID','款式（品名）','品牌','设计师','订单类型','当前轮次','当前待办理 / 状态','样衣寄出','要求完成','创建日期']);
   expect(await row(equal).getByText(equal,{exact:true}).count()).toBe(1);
   expect(await row(equal).locator('.development-list-style-number').count()).toBe(0);
   expect(await row(different).locator('.development-list-style-number').innerText()).toBe('款号：'+alternateStyle);
   await row(different).getByText('款图不可用',{exact:true}).waitFor();
   const long=row(legacy!.style);
   expect(await long.locator('.development-list-style-number').count()).toBe(0);
   await long.getByText('暂无款图',{exact:true}).waitFor();
   const image=row(equal).locator('img');
   await image.scrollIntoViewIfNeeded();
   await expect.poll(()=>image.evaluate((node:HTMLImageElement)=>node.naturalWidth)).toBe(80);
   expect(await image.evaluate(node=>getComputedStyle(node).objectFit)).toBe('contain');
   for(const width of [1366,1165,390]){
    await page.setViewportSize({width,height:900});
    for(const item of [row(equal),row(different),long]){
     const thumb=(await item.locator('.development-list-thumbnail').boundingBox())!;
     const ids=(await item.locator('.development-list-identifiers').boundingBox())!;
     expect(thumb).toMatchObject({width:36,height:36});
     expect(ids.x-thumb.x-thumb.width).toBeCloseTo(12,0);
    }
    for(const number of [equal,different]){
     const primary=row(number).locator('.development-list-primary-number strong');
     const dimensions=await primary.evaluate(node=>({whiteSpace:getComputedStyle(node).whiteSpace,needed:node.scrollWidth,available:node.clientWidth}));
     expect(dimensions.whiteSpace).toBe('nowrap');
     expect(dimensions.available,`viewport ${width}, order ${number}`).toBeGreaterThanOrEqual(dimensions.needed);
    }
    for(const longStyle of [long.locator('.development-list-legacy-number'),row(different).locator('.development-list-style-number')]){
     const fits=await longStyle.evaluate(node=>node.scrollWidth<=node.clientWidth&&getComputedStyle(node).whiteSpace==='normal');
     if(width>800)expect(fits,`full style number at ${width}px`).toBe(true);
    }
   }
   const longNumber=await long.locator('.development-list-primary-number strong').evaluate(node=>({
    length:node.textContent?.length,overflow:getComputedStyle(node).textOverflow,
    needed:node.scrollWidth,available:node.clientWidth,table:node.closest('table')!.clientWidth,
   }));
   expect(longNumber.overflow).toBe('ellipsis');
   expect(longNumber.needed,JSON.stringify(longNumber)).toBeGreaterThan(longNumber.available);
   await row(equal).locator('.development-list-order-number').hover();
   await page.mouse.wheel(1600,0);
   await expect.poll(()=>list.evaluate(node=>node.scrollLeft+node.clientWidth)).toBeGreaterThanOrEqual(await list.evaluate(node=>node.scrollWidth-1));
   const lastHeader=(await list.getByRole('columnheader',{name:'创建日期',exact:true}).boundingBox())!;
   const viewport=(await list.boundingBox())!;
   expect(lastHeader.x+lastHeader.width).toBeLessThanOrEqual(viewport.x+viewport.width+1);
   await page.mouse.wheel(-1600,0);
   await expect.poll(()=>list.evaluate(node=>node.scrollLeft)).toBe(0);
   await page.screenshot({path:join(h.evidence,'designer-order-id-narrow.png')});
   const columnWidth=async(width:number)=>{
    await page.setViewportSize({width,height:720});
    return (await list.getByRole('columnheader',{name:'款图 / 订单ID',exact:true}).boundingBox())!.width;
   };
   const compact=await columnWidth(1366);
   await page.screenshot({path:join(h.evidence,'designer-order-id-wide.png')});
   const expanded=await columnWidth(1800);
   expect.soft(expanded,'identity width does not grow with empty window space').toBeCloseTo(compact,0);
   await page.setViewportSize({width:1366,height:720});
   const pageScroll=()=>list.evaluate(node=>{
    let total=window.scrollY;
    for(let parent=node.parentElement;parent&&parent!==document.scrollingElement;parent=parent.parentElement)total+=parent.scrollTop;
    return total;
   });
   for(const index of [1,7,3]){
    await row(equal).getByRole('cell').nth(index).hover();
    const before=await pageScroll();
    await page.mouse.wheel(0,160);
    await expect.poll(pageScroll,{timeout:3000}).toBeGreaterThan(before);
    await page.mouse.wheel(0,-160);
    await expect.poll(pageScroll,{timeout:3000}).toBeLessThanOrEqual(before);
   }
   const search=page.getByRole('textbox',{name:'款号 / PO',exact:true});
   const queried=searchResponse(legacy!.style);
   await search.fill(legacy!.style);
   expect((await queried).ok()).toBe(true);
   const link=list.getByRole('link',{name:legacy!.style,exact:true});
   await page.setViewportSize({width:390,height:900});
   await link.focus();
   await page.keyboard.press('Enter');
   await expect.poll(()=>new URL(page.url()).searchParams.get('development')).toBe(legacy!.id);
   const identity=page.locator('.designer-order-identity');
   await identity.getByText('款号 '+legacy!.style,{exact:true}).waitFor();
   const orderNumber=identity.locator('dl > div').filter({has:page.getByText('订单ID',{exact:true})}).locator('dd');
   expect(await orderNumber.textContent()).toBe('—');
   await page.getByRole('button',{name:'返回来源',exact:true}).click();
   await link.waitFor();
   expect(await search.inputValue()).toBe(legacy!.style);
   await page.setViewportSize({width:1366,height:900});
   const po='TEST-PO-1-2';
   const poSearch=searchResponse(po);
   await search.fill(po);
   const matches=await (await poSearch).json() as DevelopmentWorkspaceResult;
   expect(matches.items.some(item=>item.journey.orderId===h.orders[0])).toBe(true);
  }finally{await context.close();}
 });
});
