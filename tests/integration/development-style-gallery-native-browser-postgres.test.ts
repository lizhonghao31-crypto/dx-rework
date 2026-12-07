import {createHash,randomUUID} from 'node:crypto';
import {mkdtemp,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {describe,expect,it} from 'vitest';
import sharp from 'sharp';
import {chooseDevelopmentCreation} from './development-creation-browser-steps.js';
import {supplychainSettingsBrowser} from '../acceptance/supplychain-settings-browser.js';
import {prepareRewashSettings} from '../helpers/order-time-rewash-fixture.js';
import {DigitalProductionIdentityService} from '../../apps/api/src/production-platform/identity-service.js';
import {DigitalDevelopmentService} from '../../apps/api/src/production-platform/development-service.js';
import {initialDevelopmentDocument} from '../../apps/web/src/digital-development-editing.js';

const database=process.env.ACCEPTANCE_CLOCK_TEST_DATABASE_URL??process.env.TEST_DATABASE_URL;
(database?describe:describe.skip)('original design style image gallery',()=>{
 it('replaces a selected image at the real preorder draft limit and preserves the published originals',async()=>{
  const evidence=await mkdtemp(join(tmpdir(),'dx-style-gallery-'));
  const h=await supplychainSettingsBrowser(database!,evidence,{fullApp:true,workbenchNumberedCreation:true,orderTimeFlow:true,orderTimeModel:true});
  try{
   await prepareRewashSettings(h.f);
   const designer=h.f.people['sample-designer']!,tab=await h.open(designer.actorId,1440,{},'/ui/digital-production?workspace=designer&section=create');
   const page=tab.page;
   try{
    let uploadFailure=false;
    await tab.context.route('https://private.example.test/**',async route=>{
     const req=route.request();if(req.method()!=='POST')return route.abort();
     if(uploadFailure){uploadFailure=false;return route.fulfill({status:503,headers:{'access-control-allow-origin':'*'}});}
     const form=await new Response(req.postDataBuffer(),{headers:{'content-type':req.headers()['content-type']!}}).formData();
     const objectKey=String(form.get('key')),file=form.get('file') as File,bytes=new Uint8Array(await file.arrayBuffer());
     const sha256=createHash('sha256').update(bytes).digest('hex');
     expect(h.f.storage.signed.some(grant=>grant.method==='POST'&&grant.objectKey===objectKey)).toBe(true);
     await h.f.storage.writeImmutable(objectKey,bytes,{mimeType:file.type,sha256});
     await route.fulfill({status:204,headers:{'access-control-allow-origin':'*'}});
    });
    await tab.context.route(/\/development\/(?:versions\/\d+\/)?attachments\/[0-9a-f-]{36}(?:\?[^#]*)?$/,async route=>{
     if(route.request().method()!=='GET')return route.fallback();
     const response=await route.fetch({maxRedirects:0});
     if(response.status()!==302)return route.fulfill({response});
     const placement=new URL(response.headers().location!);
     expect(placement.origin).toBe('https://private.example.test');
     const key=decodeURIComponent(placement.pathname.slice(1)),object=await h.f.storage.head(key);
     expect(h.f.storage.signed.some(grant=>grant.method==='GET'&&grant.objectKey===key)).toBe(true);
     return route.fulfill({status:200,contentType:object.mimeType,body:Buffer.from(await h.f.storage.readBytes(key,object.sizeBytes))});
    });
    await page.getByRole('button',{name:'新建开发订单',exact:true}).click();
    await chooseDevelopmentCreation(page,'预下单');
    await page.getByRole('textbox',{name:'代用款号（选填）',exact:true}).fill('TEST-GALLERY-'+randomUUID().slice(0,8));
    const region=page.locator('#development-images'),upload=region.locator('input[type=file]'),save=page.getByRole('button',{name:'保存预下单备料资料',exact:true});
    const sourceReceipt=(r:{url():string;request():{method():string};ok():boolean})=>r.ok()&&r.request().method()==='PUT'&&/\/sources\/[0-9a-f-]{36}\/development$/.test(r.url());
    const files=await Promise.all([[800,450],[360,600],[240,900],[640,475],[450,500]].map(async([width,height],i)=>({name:`TEST-gallery-${i+1}.png`,mimeType:'image/png',
     buffer:await sharp({create:{width:width!,height:height!,channels:3,background:['#309161','#24554a','#515395','#843b77','#41506f'][i]!}}).png().toBuffer()})));
    await upload.setInputFiles(files);await region.getByRole('button',{name:'主款图（5）',exact:true}).waitFor();
    const [firstWrite]=await Promise.all([page.waitForResponse(sourceReceipt),save.click()]);
    const first=await firstWrite.json();
    const sourceId=first.sourceId as string,original=first.document.files.map((f:{attachmentId:string})=>f.attachmentId) as string[];
    expect(original).toHaveLength(5);
    await page.reload();await region.getByRole('button',{name:'主款图（5）',exact:true}).waitFor();
    for(const [index,ratio] of [[1,800/450],[2,360/600],[3,240/900]] as const){
     await region.getByRole('button',{name:`查看主款图 ${index}`,exact:true}).click();
     const image=region.locator('.development-main-picture img');
     await expect.poll(()=>image.evaluate(img=>{const i=img as HTMLImageElement;return i.naturalWidth/i.naturalHeight;})).toBeCloseTo(ratio,1);
     const layout=await image.evaluate(img=>{
      const asset=img.getBoundingClientRect(),parent=img.closest('.development-main-picture')!.getBoundingClientRect(),rail=img.closest('.development-picture-layout')!.querySelector('.development-thumbnails')!.getBoundingClientRect();
      return {contained:getComputedStyle(img).objectFit==='contain'&&asset.height<=parent.height+1&&asset.width<=parent.width+1,right:rail.left>=parent.right-1,height:parent.height};
     });
     expect(layout).toMatchObject({contained:true,right:true});expect(layout.height).toBeGreaterThanOrEqual(360);
    }
    await region.getByRole('button',{name:'放大主款图',exact:true}).click();
    const zoom=page.getByRole('dialog',{name:/查看|原图|主款图/});
    await zoom.locator('img').waitFor();await page.keyboard.press('Escape');await zoom.waitFor({state:'hidden'});
    await region.screenshot({path:join(evidence,'gallery-edit-1440.png')});
    await page.setViewportSize({width:390,height:840});
    expect(await region.locator('.development-thumbnails').evaluate(rail=>rail.getBoundingClientRect().top>=rail.closest('.development-picture-layout')!.querySelector('.development-main-picture')!.getBoundingClientRect().bottom)).toBe(true);
    await region.screenshot({path:join(evidence,'gallery-edit-390.png')});
    await region.getByRole('button',{name:'删除此图',exact:true}).click();
    await region.getByRole('button',{name:'主款图（4）',exact:true}).waitFor();
    expect(await region.getByRole('button',{name:'查看主款图 3',exact:true}).getAttribute('aria-pressed')).toBe('true');
    await upload.setInputFiles(files[2]!);await region.getByRole('button',{name:'主款图（5）',exact:true}).waitFor();
    await region.getByRole('textbox',{name:'制作说明（选填）',exact:true}).fill('TEST 原预下单同笔替换与制作说明');
    const [replaced]=await Promise.all([page.waitForResponse(sourceReceipt),save.click()]);
    const updated=await replaced.json();
    expect(updated).toMatchObject({sourceId,document:{instructions:'TEST 原预下单同笔替换与制作说明'}});
    const kept=updated.document.files.map((f:{attachmentId:string;kind:string})=>{expect(f.kind).toBe('款图');return f.attachmentId;}) as string[];
    expect(kept.slice(0,4)).toEqual(original.filter((_,index)=>index!==2));expect(kept).toHaveLength(5);expect(kept[4]).not.toBe(original[2]);
    await page.reload();await region.getByRole('button',{name:'主款图（5）',exact:true}).waitFor();
    const reread=await page.request.get(`${h.base}/api/digital-production/sources/${sourceId}/development`);
    expect((await reread.json()).document.files.map((f:{attachmentId:string})=>f.attachmentId)).toEqual(kept);
    await region.getByRole('button',{name:'查看主款图 5',exact:true}).click();
    await region.getByRole('button',{name:'删除此图',exact:true}).click();
    await upload.setInputFiles({...files[2]!,name:'TEST-rejected-gallery.png'});
    await region.getByRole('button',{name:'主款图（5）',exact:true}).waitFor();
    uploadFailure=true;
    await save.click();
    await expect.poll(()=>uploadFailure).toBe(false);
    const errorDialog=page.locator('[data-system-dialog-kind=business-error]');
    await errorDialog.waitFor();
    await errorDialog.getByRole('button',{name:'关闭',exact:true}).click();
    const failedSave=await page.request.get(`${h.base}/api/digital-production/sources/${sourceId}/development`);
    expect((await failedSave.json()).document.files.map((f:{attachmentId:string})=>f.attachmentId)).toEqual(kept);
    const identity=new DigitalProductionIdentityService(h.db,true),forms=new DigitalDevelopmentService(h.db,true);
    const published=await identity.createSource(designer,{developmentType:'头版',designStyleNo:'TEST-GALLERY-LIVE-'+randomUUID().slice(0,8),temporaryStyleNo:null,customerCode:'PD'},randomUUID());
    const originalLive=await h.f.image(designer),doc=initialDevelopmentDocument();
    Object.assign(doc,{templateConfirmed:true,sizeTableInitialized:true,quantity:1,sampleSize:'M',sizes:['M'],sizeQuantities:[1],
     measurements:[{name:'袖长',values:['60']}],files:[{attachmentId:originalLive,kind:'款图'}]});
    doc.materials=[{...doc.materials[0]!,name:'TEST 主布',supplier:'TEST 来源',quantity:'100',quantityUnit:'米',width:'150',color:'黑',specification:'40支',composition:'棉'}];
    const saved=await forms.save(designer,published.sourceId,{expectedVersion:0,document:doc},randomUUID());
    await forms.publish(designer,published.sourceId,saved.version,randomUUID());
    await page.goto(`${h.base}/ui/digital-production?workspace=designer&section=workspace&development=${published.sourceId}&round=1`);
    const live=page.locator('#development-images');await live.waitFor();
    expect(await live.getByRole('button',{name:'删除此图',exact:true}).count()).toBe(0);
    const img=live.locator('.development-main-picture img');
    await expect.poll(()=>img.evaluate(node=>(node as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    const storedOriginal=await page.request.get(`${h.base}/api/digital-production/sources/${published.sourceId}/development`,{params:{round:1}});
    expect((await storedOriginal.json()).document.files).toEqual([{attachmentId:originalLive,kind:'款图'}]);
    await writeFile(join(evidence,'same-preorder-gallery-save.json'),JSON.stringify({sourceId,original,kept,published:published.sourceId},null,2));
   }catch(error){await page.screenshot({path:join(evidence,'gallery-failure.png')}).catch(()=>undefined);throw error;}
   finally{await tab.close();}
  }finally{await h.writeEvidence();await h.dispose();}
 },240_000);
});
