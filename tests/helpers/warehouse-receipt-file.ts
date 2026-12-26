import {createHash} from 'node:crypto';
import {expect} from 'vitest';
import type {supplychainSettingsBrowser} from '../acceptance/supplychain-settings-browser.js';
import type {Page} from 'playwright-core';
import sharp from 'sharp';

export async function serveTestStyleUpload(page:Page,h:Awaited<ReturnType<typeof supplychainSettingsBrowser>>){
await page.context().route('https://private.example.test/**',async route=>{
  const request=route.request();
  if(request.method()!=='POST')return route.abort();
  const form=await new Response(request.postDataBuffer(),{headers:{'content-type':request.headers()['content-type']!}}).formData();
  const key=String(form.get('key')),file=form.get('file') as File,bytes=new Uint8Array(await file.arrayBuffer());
  const sha256=createHash('sha256').update(bytes).digest('hex');
  expect(h.f.storage.signed.some(grant=>grant.method==='POST'&&grant.objectKey===key)).toBe(true);
  expect(sha256).toBe(form.get('x-oss-meta-sha256'));
  await h.f.storage.writeImmutable(key,bytes,{mimeType:file.type,sha256});
  await route.fulfill({status:204,headers:{'access-control-allow-origin':'*'}});
 });
}

/** Use the same attachment request and finalization as the warehouse clerk. */
export async function selectReceiptImage(work:Page,h:Awaited<ReturnType<typeof supplychainSettingsBrowser>>){
 await serveTestStyleUpload(work,h);
 const file=work.locator('#warehouse-delivery-note');
 const name='TEST-warehouse-receipt.png';
 const buffer=await sharp({create:{width:58,height:46,channels:3,background:'#bcd7ef'}}).png().toBuffer();
 await file.setInputFiles({name,mimeType:'image/png',buffer});
 await work.getByText(name+' · 已就绪',{exact:true}).waitFor();
}
