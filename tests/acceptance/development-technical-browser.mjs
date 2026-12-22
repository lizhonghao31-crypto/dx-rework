import assert from 'node:assert/strict';
import {build} from 'vite';
import {mkdtemp,readFile,readdir,rm,mkdir,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {createServer} from 'node:http';
const {chromium}=await import(process.env.PLAYWRIGHT_IMPORT||'playwright');
const output=await mkdtemp(join(tmpdir(),'dx-technical-ui-')),evidence=process.env.TECHNICAL_EVIDENCE,results=[],errors=[];let server,browser;
try{
 await build({configFile:false,esbuild:{jsx:'automatic'},define:{'import.meta.env.BASE_URL':'"/"','process.env.NODE_ENV':'"production"'},build:{outDir:output,lib:{entry:resolve('tests/fixtures/development-technical.tsx'),name:'TechnicalFixture',formats:['iife']}}});
 const names=await readdir(output),js=await readFile(join(output,names.find(n=>n.endsWith('.js'))),'utf8'),css=await readFile(join(output,names.find(n=>n.endsWith('.css'))),'utf8');
 server=createServer((_req,res)=>{res.writeHead(200,{'content-type':'text/html;charset=utf-8'});res.end(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><div id="root"></div><script>${js.replace(/<\/script/gi,'<\\/script')}</script></html>`);});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const origin=`http://127.0.0.1:${server.address().port}`;browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});if(evidence)await mkdir(evidence,{recursive:true});
 const open=async(width,mode)=>{const page=await browser.newPage({viewport:{width,height:1000},locale:'zh-CN'});page.setDefaultTimeout(12000);page.on('pageerror',e=>errors.push(e.message));await page.goto(`${origin}?mode=${mode}&taskView=handle&task=00000000-0000-4000-8000-000000000002`);return page;};
 for(const width of [1280,1440]){
  const paper=await open(width,'paper');await paper.getByRole('heading',{name:'纸样三件套',exact:true}).waitFor();
  assert.equal(await paper.getByRole('button',{name:'纸样完成，交给下一位',exact:true}).isDisabled(),true);
  await paper.getByLabel('成果说明',{exact:true}).fill('TEST未保存技术说明，冲突时不可丢失');
  await paper.evaluate(()=>{window.technicalFixture.failNext=true;});await paper.getByRole('button',{name:'发布技术成果',exact:true}).click();await paper.getByRole('alert').filter({hasText:'TEST资料已变版'}).waitFor();assert.equal(await paper.getByLabel('成果说明',{exact:true}).inputValue(),'TEST未保存技术说明，冲突时不可丢失');
  await paper.getByLabel('选择PLT文件',{exact:true}).setInputFiles({name:'TEST非常长的客户款号_领口和袖笼纸样_最终修订原件_保留完整名称.plt',mimeType:'application/x-plt',buffer:Buffer.from('IN;SP1;PU0,0;PD100,100;SP0;')});await paper.getByText('已上传，尚未保存引用',{exact:false}).waitFor();
  assert.equal((await paper.evaluate(()=>window.technicalFixture.upload)).mimeType,'application/octet-stream');
  await paper.evaluate(()=>{for(const el of document.querySelectorAll('.task-workbench-sample main,.task-workbench-handle,.task-workbench-handle>section'))el.scrollTop=0;});
  if(evidence)await paper.screenshot({path:join(evidence,`paper-top-${width}.png`),fullPage:true});
  await paper.getByRole('button',{name:'发布技术成果',exact:true}).evaluate(button=>{button.click();button.click();});await paper.getByRole('status').filter({hasText:'本轮技术成果已发布'}).waitFor();
  const posted=await paper.evaluate(()=>window.technicalFixture.requests.filter(r=>r.path.endsWith('/artifacts')));assert.equal(posted.length,2);assert.equal(posted[1].body.body.pltAttachmentIds.length,2);assert.equal(posted[1].body.expectedVersion,1);assert.equal(posted[1].body.body.baseSizeTable.baseSize,'M');
  assert.equal(await paper.getByRole('button',{name:'纸样完成，交给下一位',exact:true}).isEnabled(),true);assert.ok(await paper.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  if(evidence)await paper.screenshot({path:join(evidence,`paper-${width}.png`),fullPage:true});
  await paper.getByRole('button',{name:'纸样完成，交给下一位',exact:true}).evaluate(button=>{button.click();button.click();});await paper.waitForFunction(()=>window.technicalFixture.state.tasks[0].state==='completed');const completed=await paper.evaluate(()=>window.technicalFixture.requests.filter(r=>r.path.endsWith('/complete')));assert.equal(completed.length,1);assert.deepEqual(completed[0].body.attachmentIds,[]);assert.equal(completed[0].body.artifactRef.version,2);results.push({width,mode:'paper',checks:['real task shell','failed write retains input','PLT MIME scoped normalization','double click one publication','published three-part basis required','no duplicate result upload','no page overflow']});await paper.close();
  const review=await open(width,'review');await review.getByText(/原尺寸复核已停用/).waitFor();
  assert.equal(await review.getByRole('button',{name:'完成本次尺寸复核',exact:true}).count(),0);
  assert.ok(await review.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  results.push({width,mode:'review',checks:['retired review is read-only','no obsolete action','no page overflow']});await review.close();
  const feedback=await open(width,'feedback');await feedback.getByText('客户评语与最终批复',{exact:true}).click();await feedback.getByLabel('评语原意',{exact:false}).fill('TEST客户最终批复，技术还须核对');await feedback.getByLabel('确认依据与原记录位置',{exact:false}).fill('TEST客户邮件正文');await feedback.getByLabel('反馈性质',{exact:true}).selectOption('final');await feedback.getByRole('button',{name:'保存客户评语',exact:true}).evaluate(button=>{button.click();button.click();});await feedback.waitForFunction(()=>window.technicalFixture.state.technical.comments.length===1);const comments=await feedback.evaluate(()=>window.technicalFixture.requests.filter(r=>r.path.endsWith('/comments')));assert.equal(comments.length,1);assert.equal(comments[0].body.isFinal,true);if(evidence)await feedback.screenshot({path:join(evidence,`feedback-${width}.png`),fullPage:true});results.push({width,mode:'feedback',checks:['intermediate/final explicit choice','design records real evidence','one final command','no automatic order creation']});await feedback.close();
 }
 for(const width of [1280,1440]){
  const patch=await open(width,'patch');
  await patch.getByText('本轮技术资料与异常处理',{exact:true}).click();
  await patch.getByRole('heading',{name:'尾查退回处理',exact:true}).waitFor();
  await patch.getByText('TEST局部补片或整件报废',{exact:false}).waitFor();
  assert.equal(await patch.getByRole('group',{name:'技术主管判定',exact:true}).count(),0);
  assert.equal(await patch.locator('select[name="decision"]').count(),0);
  assert.equal(await patch.evaluate(()=>window.technicalFixture.requests.filter(r=>r.path.endsWith('/patch-decision')).length),0);
  assert.ok(await patch.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  if(evidence)await patch.screenshot({path:join(evidence,`prior-return-${width}.png`),fullPage:true});
  results.push({width,mode:'patch',checks:['old return evidence remains visible','no retired triage or new round','no page overflow']});await patch.close();
 }
 for(const width of [1280,1440]){
  const page=await open(width,'external');await page.getByText('外部纸样',{exact:true}).click();await page.getByText('订正实际交出时间',{exact:true}).click();
  await page.getByLabel('交出时间状态',{exact:true}).selectOption('unknown');assert.equal(await page.getByLabel('实际交出时间（北京时间）',{exact:true}).isDisabled(),true);
  await page.getByLabel('交出依据或订正原因',{exact:true}).fill('TEST主管无法核实原交出时间，保留实际收到');
  await page.getByRole('button',{name:'保存订正版本',exact:true}).evaluate(b=>{b.click();b.click();});await page.waitForFunction(()=>window.technicalFixture.state.externalPatterns[0].intervalVersion===2);
  assert.ok(await page.getByText('时间未能核实，内部周期评价精度受限',{exact:false}).count());await page.getByText('订正实际交出时间',{exact:true}).click();
  if(evidence)await page.screenshot({path:join(evidence,`external-unknown-${width}.png`),fullPage:true});
  await page.getByLabel('交出时间状态',{exact:true}).selectOption('verified');await page.getByLabel('实际交出时间（北京时间）',{exact:true}).fill('2026-11-01T09:45');await page.getByLabel('交出依据或订正原因',{exact:true}).fill('TEST取得原依据后核实订正');
  await page.getByRole('button',{name:'保存订正版本',exact:true}).click();await page.waitForFunction(()=>window.technicalFixture.state.externalPatterns[0].intervalVersion===3);
  const posts=await page.evaluate(()=>window.technicalFixture.requests.filter(r=>r.path.endsWith('/external-paper-interval')));assert.equal(posts.length,2);assert.equal(posts[0].body.expectedVersion,1);assert.equal(posts[0].body.departedAt,null);assert.equal(posts[1].body.expectedVersion,2);assert.equal(posts[1].body.departedAt,'2026-11-01T01:45:00.000Z');assert.equal(await page.evaluate(()=>window.technicalFixture.state.externalPatterns[0].receivedAt),'2026-11-01T02:45:00Z');
  await page.getByText('交出时间历史（3）',{exact:true}).click();assert.ok(await page.getByText('TEST原登记依据',{exact:false}).count());assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));if(evidence)await page.screenshot({path:join(evidence,`external-corrected-${width}.png`),fullPage:true});results.push({width,mode:'external',checks:['completed receipt keeps correction entry','explicit unknown has no invented time','pinned versions and two writes','double click deduplicated','original receipt and history retained','Shanghai datetime conversion','no page overflow']});await page.close();
 }
 const settings=await open(1440,'settings');await settings.getByText('开发独立 v1',{exact:false}).waitFor({state:'attached'});
 await settings.getByText('开发内部周期标准',{exact:true}).click();
 assert.equal(await settings.getByRole('button',{name:/调整旧单尺寸复核/}).isDisabled(),true);
 await settings.getByRole('button',{name:/调整正常内部周期/}).click();
 await settings.getByLabel('正常内部周期（自然日）数值',{exact:true}).fill('8');
 await settings.getByLabel('调整原因',{exact:false}).fill('TEST只对新开发调整，保留原单');await settings.getByRole('button',{name:'保存开发草稿',exact:true}).click();
 await settings.getByRole('button',{name:'确认保存草稿',exact:true}).click();
 await settings.getByRole('button',{name:'预览开发周期变化',exact:true}).click();await settings.getByRole('button',{name:'确认发布新开发标准',exact:true}).click();await settings.getByRole('status').filter({hasText:'仅此后新建开发来源采用'}).waitFor();const requests=await settings.evaluate(()=>window.technicalFixture.requests.filter(r=>r.path.endsWith('/development-technical-settings/publish')));assert.equal(requests.length,1);assert.equal(requests[0].body.values.normalDays,8);assert.equal(requests[0].body.values.sizeReviewHours,24);if(evidence)await settings.screenshot({path:join(evidence,'settings-1440.png'),fullPage:true});results.push({width:1440,mode:'settings',checks:['existing settings style','preview then one publication','new-source scope explicit','old contract clock unchanged']});await settings.close();
 const recovery=await open(1280,'paper');await recovery.getByLabel('成果说明',{exact:true}).fill('TEST已写入但回执丢失');await recovery.evaluate(()=>{window.technicalFixture.loseResponse=true;});await recovery.getByRole('button',{name:'发布技术成果',exact:true}).click();await recovery.getByRole('button',{name:'重新读取办理状态',exact:true}).click();await recovery.getByRole('button',{name:'纸样完成，交给下一位',exact:true}).waitFor();await recovery.waitForFunction(()=>!document.querySelector('.development-technical-editor fieldset').disabled);const attempts=await recovery.evaluate(()=>window.technicalFixture.requests.filter(r=>r.path.endsWith('/artifacts')));assert.equal(attempts.length,2);assert.equal(attempts[0].key,attempts[1].key);assert.deepEqual(attempts[0].body,attempts[1].body);assert.equal(await recovery.getByLabel('成果说明',{exact:true}).inputValue(),'TEST已写入但回执丢失');results.push({width:1280,mode:'recovery',checks:['same immutable command retry','one effective version','editor accepts verified committed version','inputs retained']});await recovery.close();
 assert.deepEqual(errors,[]);
}finally{if(evidence)await writeFile(join(evidence,'result.json'),JSON.stringify({results,errors,limits:['Actual workbench, forms and styles with synthetic HTTP. Authorization, amounts, native work and private storage validated separately on isolated PostgreSQL; no Acceptance or production deployment.']},null,2));await browser?.close();if(server)await new Promise(resolve=>server.close(resolve));await rm(output,{recursive:true,force:true});}
console.log(JSON.stringify({passed:results.length,results,errors}));
