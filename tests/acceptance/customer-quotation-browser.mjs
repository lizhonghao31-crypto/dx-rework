import assert from 'node:assert/strict';
import {build} from 'vite';
import {mkdtemp,readFile,readdir,rm,mkdir,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {createServer} from 'node:http';
const driver=await import(process.env.PLAYWRIGHT_IMPORT||'playwright');const {chromium}=driver.default??driver;
const output=await mkdtemp(join(tmpdir(),'dx-quotation-')),evidence=process.env.QUOTATION_EVIDENCE,results=[],errors=[];let server,browser;
try{
 await build({configFile:false,esbuild:{jsx:'automatic'},define:{'import.meta.env.BASE_URL':'"/"','process.env.NODE_ENV':'"production"'},build:{outDir:output,lib:{entry:resolve('tests/fixtures/customer-quotation.tsx'),name:'QuotationFixture',formats:['iife']}}});
 const names=await readdir(output),js=await readFile(join(output,names.find(n=>n.endsWith('.js'))),'utf8'),css=await readFile(join(output,names.find(n=>n.endsWith('.css'))),'utf8');
 server=createServer((_req,res)=>{res.writeHead(200,{'content-type':'text/html; charset=utf-8'});res.end(`<html lang="zh-CN"><meta charset="utf-8"><style>${css}</style><body><div id="root"></div><script>${js}</script></body></html>`);});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const url=`http://127.0.0.1:${server.address().port}`,path=process.env.CHROMIUM_PATH||'/usr/bin/chromium';browser=await chromium.launch({headless:true,executablePath:path,args:['--no-sandbox']});if(evidence)await mkdir(evidence,{recursive:true});
 for(const width of [1280,1440]){
  const page=await browser.newPage({viewport:{width,height:1000},locale:'zh-CN'});page.on('pageerror',e=>errors.push(e.message));
  // Confirmation/retry and role-specific editing run against the signed App in
  // automatic-quotation-native-browser-postgres. This fixture checks the frozen reader.
  await page.goto(url+'?mode=archive');
  await page.locator('#quote-rows').getByText(/TEST 很长的面料名称/).first().waitFor();
  assert.equal(await page.locator('#quote-own-fields, #quote-productCategory, [href*="digital-quotation"]').count(),0);
  assert.equal(await page.locator('input:enabled,textarea:enabled').count(),0);
  assert.deepEqual(await page.evaluate(()=>window.customerQuotationFixture.requests),[]);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  if(evidence)await page.screenshot({path:join(evidence,`quote-archive-${width}.png`),fullPage:true});
  results.push({width,mode:'archive',checks:['frozen original only','no second editor','no reload or write']});
  await page.close();
  const budget=await browser.newPage({viewport:{width,height:1000},locale:'zh-CN'});budget.on('pageerror',e=>errors.push(e.message));await budget.goto(url+'?mode=budget');await budget.locator('.quotation-delta-down').filter({hasText:'↓ 10.00%'}).waitFor();const price=budget.locator('#budget-00000000-0000-4000-8000-000000000010-unitPrice');await price.fill('11');await budget.locator('.quotation-delta-up').filter({hasText:'↑ 10.00%'}).waitFor();
  await budget.getByRole('button',{name:'最终发布',exact:true}).dblclick();await budget.getByRole('status').filter({hasText:'已发布预算'}).waitFor();const requests=await budget.evaluate(()=>window.customerQuotationFixture.requests);assert.equal(requests.filter(r=>r.path.endsWith('/budget/publish')).length,1);assert.equal(requests.find(r=>r.path.endsWith('/budget/publish')).body.sourceQuoteVersion,2);assert.ok(await budget.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  const viewport=budget.getByRole('region',{name:'主料预算明细，可左右滚动查看报价差异',exact:true});await viewport.focus();if(await viewport.evaluate(el=>el.scrollWidth>el.clientWidth)){await budget.keyboard.press('ArrowRight');await budget.waitForFunction(()=>document.activeElement.scrollLeft>0);}await viewport.evaluate(el=>{el.scrollLeft=el.scrollWidth;});const bounds=await budget.locator('.quotation-delta-up').filter({hasText:'↑ 10.00%'}).boundingBox();assert.ok(bounds&&bounds.x>=0&&bounds.x+bounds.width<=width);assert.equal(await viewport.evaluate(el=>document.activeElement===el),true);
  if(evidence)await budget.screenshot({path:join(evidence,`budget-difference-${width}.png`),fullPage:true});results.push({width,mode:'budget',checks:['reference arrows update','original budget fields and actions','quote version sent','double click one publication','no page overflow']});await budget.close();
 }
 assert.deepEqual(errors,[]);
}finally{if(evidence)await writeFile(join(evidence,'result.json'),JSON.stringify({results,errors,limits:['Actual React editors and styles with isolated synthetic HTTP; backend authorization/transaction invariants tested separately in PostgreSQL. No site or Acceptance deployment.']},null,2));await browser?.close();if(server)await new Promise(resolve=>server.close(resolve));await rm(output,{recursive:true,force:true});}
console.log(JSON.stringify({passed:results.length,results,errors}));
