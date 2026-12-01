import {createHash,randomUUID} from 'node:crypto';
import {mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {describe,expect,it} from 'vitest';
import {supplychainSettingsBrowser} from '../acceptance/supplychain-settings-browser.js';
import {SampleCreateService} from '../../apps/api/src/samples/sample-create-service.js';
import {SampleCapabilitySchema} from '@dx-rework/contracts';

const url=process.env.ACCEPTANCE_CLOCK_TEST_DATABASE_URL??process.env.TEST_DATABASE_URL;
const deferred=()=>{let resolve!:()=>void;const promise=new Promise<void>(done=>{resolve=done;});return {resolve,promise};};
const photo=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
(url?describe:describe.skip)('original sample custody browser',()=>{
 it('discards the late photo after changing the batch and uses only the new sample photo for administrative handoff',async()=>{
  let handoff='';
  const h=await supplychainSettingsBrowser(url!,await mkdtemp(join(tmpdir(),'dx-sample-batch-return-')),{fullApp:true,sampleHandoffUrl:url=>{handoff=url;}});
  try{
   const holder=h.f.people['sample-designer']!,financeUser=await h.dedicated('sample_finance','TEST sample receipt finance'),admin=await h.dedicated('sample_administrative','TEST actual receipt administrative');
   const finance={actorId:financeUser.id,actorRoles:['sample_finance'],authorizationCapability:'sample:view_basic',authorizationCapabilities:[...SampleCapabilitySchema.options],requestId:'TEST sample bench'};
   await h.db.query("UPDATE sample_write_control SET enabled=true,changed_by=$1,changed_at=CURRENT_TIMESTAMP,reason='TEST isolated batch handoff'",[h.f.root.actorId]);
   const create=new SampleCreateService(h.db,'anchor-test');
   const sample=async(styleName:string)=>{
    const result=await create.create(finance,{items:[{brand:'TEST',styleName,color:'黑',department:'设计',purchaseDate:'2020-01-01',purchasePrice:'80.00',
     purchaserUserId:holder.actorId,receiptAttachmentIds:[await h.f.image(finance)]}]},randomUUID(),false);
    const id=result.items[0]!.sampleId;
    return {id,code:(await h.db.query('SELECT sample_code FROM sample_items WHERE sample_id=$1',[id])).rows[0]!.sample_code as string};
   };
   const a=await sample('TEST 样衣 A'),b=await sample('TEST 样衣 B');
   const tab=await h.open(holder.actorId,1165,{},'/ui/samples');
   const started=deferred(),release=deferred();
   try{
    const {page,context}=tab;
    await context.route('https://private.example.test/**',async route=>{
     const request=route.request();if(request.method()!=='POST')return route.abort();
     const payload=await new Response(request.postDataBuffer(),{headers:{'content-type':request.headers()['content-type']!}}).formData();
     const key=String(payload.get('key')),file=payload.get('file') as File,bytes=new Uint8Array(await file.arrayBuffer()),sha256=createHash('sha256').update(bytes).digest('hex');
     expect(h.f.storage.signed.some(grant=>grant.method==='POST'&&grant.objectKey===key)).toBe(true);
     await h.f.storage.writeImmutable(key,bytes,{mimeType:file.type,sha256});
     if(file.name.includes('discard')){started.resolve();await release.promise;}
     await route.fulfill({status:204,headers:{'access-control-allow-origin':'*'}});
    });
    const select=(code:string)=>page.getByRole('checkbox',{name:'选择 '+code,exact:true});
    const begin=()=>page.getByRole('button',{name:'申请批量归还',exact:true}).click();
    const form=page.locator('.sample-batch-form');
    const attach=(name:string)=>form.locator('input[type=file]').setInputFiles({name,mimeType:'image/png',buffer:photo});
    await select(a.code).check();await begin();await attach('TEST-discard-A.png');
    await started.promise;
    await page.getByRole('button',{name:'取消选择',exact:true}).click();
    await select(b.code).check();await begin();
    const oldFinal=page.waitForResponse(response=>response.request().method()==='POST'&&response.url().includes('/tools/attachments/')&&response.url().endsWith('/finalize'));
    release.resolve();expect((await oldFinal).status()).toBe(200);
    expect(await form.getByText('TEST-discard-A.png',{exact:false}).count()).toBe(0);
    expect(await form.getByRole('button',{name:'提交所选样衣归还'}).isDisabled()).toBe(true);
    await attach('TEST-original-B.png');await form.getByText('TEST-original-B.png',{exact:false}).waitFor();
    const response=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname==='/api/samples/returns/batch');
    await form.getByRole('button',{name:'提交所选样衣归还',exact:true}).click();
    const posted=await response;expect(posted.status(),await posted.text()).toBe(200);
    const [{sampleId,photoAttachmentIds}]=posted.request().postDataJSON().items;
    expect(sampleId).toBe(b.id);expect(photoAttachmentIds).toHaveLength(1);
    const [{result}]=(await posted.json()).items;
    const links=await h.db.query(`SELECT x.attachment_id,p.original_filename,b.sample_id FROM sample_request_attachments x
     JOIN attachments p USING(attachment_id) JOIN sample_attachment_bindings b USING(attachment_id) WHERE x.request_id=$1`,[result.requestId]);
    expect(links.rows).toEqual([{attachment_id:photoAttachmentIds[0],original_filename:'TEST-original-B.png',sample_id:b.id}]);
    await page.goto(h.base+'/ui/samples/'+b.id);
    const shown=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/handoff-qr'));
    await page.getByRole('button',{name:'生成交接码',exact:true}).click();expect((await shown).status()).toBe(200);
    const adminTab=await h.open(admin.id,1165,{},'/ui/samples/handoff'+new URL(handoff).hash);
    try{
     await adminTab.page.getByLabel('在库位置').fill('TEST B 实收架');
     await adminTab.page.getByRole('button',{name:'确认收到实物',exact:true}).click();
     await adminTab.page.getByText('交接已完成，同一事项的其他行政待办已结束。',{exact:true}).waitFor();
    }finally{await adminTab.close();}
    const live=await h.db.query('SELECT sample_id,status,holder_user_id FROM sample_items WHERE sample_id=ANY($1::uuid[])',[[a.id,b.id]]);
    expect(live.rows).toEqual(expect.arrayContaining([{sample_id:a.id,status:'borrowed',holder_user_id:holder.actorId},{sample_id:b.id,status:'in_stock',holder_user_id:null}]));
    expect(await h.db.query('SELECT 1 FROM sample_custody_records WHERE sample_id=$1 AND returned_at IS NULL',[b.id]).then(r=>r.rowCount)).toBe(0);
   }finally{release.resolve();await tab.close();}
  }finally{await h.dispose();}
 });
});
