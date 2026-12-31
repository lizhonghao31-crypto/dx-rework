import assert from 'node:assert/strict';
import {build} from 'vite';
import {mkdtemp,readFile,readdir,rm,mkdir,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {createServer} from 'node:http';
const input=JSON.parse(await readFile(process.env.SLA_CLOSURE_UI_INPUT,'utf8'));
const {chromium}=await import(process.env.PLAYWRIGHT_IMPORT||'playwright');
const out=await mkdtemp(join(tmpdir(),'dx-factory-qc-ui-')),evidence=process.env.SLA_CLOSURE_UI_EVIDENCE,results=[],errors=[];
let browser,server;
try{
 await build({configFile:false,esbuild:{jsx:'automatic'},define:{'import.meta.env.BASE_URL':'"/"','process.env.NODE_ENV':'"production"'},build:{outDir:out,lib:{entry:resolve('tests/fixtures/receiving-summary-ui.tsx'),name:'SampleUi',formats:['iife']}}});
 const names=await readdir(out),js=await readFile(join(out,names.find(n=>n.endsWith('.js'))),'utf8'),css=await readFile(join(out,names.find(n=>n.endsWith('.css'))),'utf8');
 const html=`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><div id="root"></div><script>window.factoryInput=${JSON.stringify(input).replace(/</g,'\\u003c')};${js.replace(/<\/script/gi,'<\\/script')}</script></html>`;
 server=createServer((_req,res)=>{res.setHeader('content-type','text/html;charset=utf-8');res.end(html);});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 browser=await chromium.launch({headless:true,executablePath:'/usr/bin/chromium',args:['--no-sandbox']});await mkdir(evidence,{recursive:true});
 for(const width of [1440,390]){
  const page=await browser.newPage({viewport:{width,height:960}});page.setDefaultTimeout(10000);page.on('pageerror',e=>errors.push(e.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/?mode=productionQc&factoryAction=productionQc`);
  await page.getByText(/待收齐 · 应收 200/).waitFor();
  await page.getByText('原收货事实',{exact:true}).first().click();
  const dateOnlyReceipt=input.lines.flatMap(line=>line.receipts).find(receipt=>receipt.receivedAt===null&&receipt.receivedDate);
  assert.ok(dateOnlyReceipt,'real fixture must retain an explicitly date-only receipt');
  await page.getByText(`${dateOnlyReceipt.receivedDate}（仅日期）`,{exact:false}).first().waitFor();
  assert.equal(await page.getByRole('button',{name:/出货|寄样/}).count(),0);
  const prior=input.quality.find(row=>!row.inspected&&row.priorInspection);
  assert.ok(prior,'real fixture must retain a corrected batch with an earlier inspection');
  const scope=page.locator('#receipt-'+prior.receiptId);
  await scope.getByText('本批数量已更正，需核对原检查范围',{exact:false}).waitFor();
  const link=await scope.getByRole('link',{name:'去检查'}).getAttribute('href');
  const target=new URL(link,page.url()).searchParams;
  assert.equal(target.get('kind'),'garment');assert.equal(target.get('workspace'),'quality');
  assert.equal(target.get('qualityReceipt'),prior.receiptId);
  assert.equal(target.get('qualityQuantityVersion'),prior.quantityVersion);
  assert.equal(target.get('orderId'),input.orderId);
  assert.equal(await scope.locator('input[name=qualified]').count(),0);
  assert.equal(await page.evaluate(()=>window.qualityRequests.length),0);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  await page.screenshot({path:join(evidence,`receiving-summary-${width}.png`),fullPage:true});results.push({width,read:true,overflow:false});await page.close();
 }
 assert.deepEqual(errors,[]);await writeFile(join(evidence,'results.json'),JSON.stringify(results,null,2));console.log(JSON.stringify(results));
}finally{await browser?.close();if(server)await new Promise(resolve=>server.close(resolve));await rm(out,{recursive:true,force:true});}
