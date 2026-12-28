import {describe,it,expect} from 'vitest';
import {mkdtemp,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {materialRequirement} from '@dx-rework/contracts/auxiliary-catalog';
import {CreateSupplierSchema} from '@dx-rework/contracts';
import {supplychainSettingsBrowser} from '../acceptance/supplychain-settings-browser.js';
import {chooseDevelopmentCreation} from './development-creation-browser-steps.js';

const url=process.env.ACCEPTANCE_CLOCK_TEST_DATABASE_URL??process.env.TEST_DATABASE_URL;
(url?describe:describe.skip)('B1 物料资料库 → 原设计建单',()=>{
 it('建档、按供货范围选商、建包与复制、带入不覆盖、保存重开换价',async()=>{
  const dir=process.env.B1_EVIDENCE??await mkdtemp(join(tmpdir(),'b1-catalog-'));
  await mkdir(dir,{recursive:true});
  const h=await supplychainSettingsBrowser(url!,dir,{fullApp:true,auxiliaryCatalog:true,workbenchNumberedCreation:true,orderTimeFlow:true,orderTimeModel:true});
  try{
   await h.db.query("INSERT INTO digital_production_customers(code,name,product_groups) VALUES('TESTB1A','TEST 甲',ARRAY['男装']),('TESTB1B','TEST 乙',ARRAY['男装'])");
   for(const [code,type,supplyScope] of [['BOTH','fabric',['面料','辅料']],['FAB','fabric',['面料']],['ACC','fabric',['辅料']],['OLD','fabric',null],['OTHER','other',null],['OFF','fabric',null],['WASH','embroidery_washing',null],['FACT','factory',null]] as const){
    await h.f.access.createSupplier(h.f.root,CreateSupplierSchema.parse({supplierName:'TEST-B1 '+code,supplierCode:'TEST-B1-'+code,supplierType:type,
     ...(supplyScope?{supplyScope}:{}),active:code!=='OFF',changeReason:'TEST B1 供应范围'}));
   }
   const tab=await h.open(h.f.people['sample-designer']!.actorId,1165,{},'/ui/auxiliary-catalog');
   const {page}=tab;
   const buckleName='TEST-B1 滑扣 春夏双面针织衫专用环保哑黑调节扣-'+ 'ZX104'.repeat(6)+'-A';
   const button=(name:string)=>page.getByRole('button',{name,exact:true});
   const shot=(file:string)=>page.screenshot({path:join(dir,file+'.png')});
   async function views(name:string,area:ReturnType<typeof page.locator>){
    for(const width of [390,1165]){
     await page.setViewportSize({width,height:844});
     await area.evaluate(el=>el.scrollIntoView({block:'center'}));
     await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
     await shot(name+'-'+width);
     if(name==='picker'){
      const active=area.locator(width===390?'article':'tbody tr').filter({hasText:buckleName});
      const select=active.getByRole('button',{name:'选择此辅料'});
      await select.waitFor();
      const label=active.getByText(buckleName,{exact:true});
      expect(await label.evaluate(e=>e.scrollHeight-e.clientHeight)).toBeLessThanOrEqual(1);
      expect(await label.evaluate(e=>e.scrollWidth-e.clientWidth)).toBeLessThanOrEqual(1);
      const bounds=await select.boundingBox();
      expect(bounds!.x+bounds!.width).toBeLessThanOrEqual(width);
      expect((await label.boundingBox())!.x).toBeGreaterThanOrEqual(0);
      const inactive=area.getByRole('checkbox',{name:'显示停用及已合并记录'});
      expect((await inactive.boundingBox())!.width).toBeLessThanOrEqual(24);
      expect((await area.locator('.auxiliary-include-inactive').boundingBox())!.height).toBeLessThanOrEqual(48);
      expect(await area.getByRole('textbox',{name:'搜索品名或规格'}).evaluate(el=>el===document.activeElement)).toBe(true);
     }
     expect(await area.evaluate(el=>el.scrollWidth-el.clientWidth),name+' '+width).toBeLessThanOrEqual(1);
    }
   }
   try{
    const supplier=page.getByRole('dialog',{name:'选择面辅料供应商'});
    async function select(code:string,fabric:boolean){
     await supplier.getByRole('textbox').fill('TEST-B1');
     const result=supplier.getByRole('button',{name:'TEST-B1 '+code+' · TEST-B1-'+code,exact:true});
     await result.waitFor();
     const names=await supplier.locator('li').allTextContents();
     expect(names).toHaveLength(3);expect(names.join()).toContain('范围未细分');
     expect(names.join()).toContain(fabric?'TEST-B1 FAB':'TEST-B1 ACC');
     await shot('supplier-'+code);await result.click();await supplier.waitFor({state:'hidden'});
    }
    for(const name of ['滑扣','纽扣','主布']){
     const fabric=name==='主布',kind=fabric?'面料':'辅料';
     if(fabric)await button('面料库').click();
     await button('新增'+kind).click();
     const editor=page.getByRole('dialog',{name:'新增'+kind});
     const field=editor.getByRole('textbox',{name:kind+'品名',exact:true});
     const fullName=name==='滑扣'?buckleName:'TEST-B1 '+name;
     await field.fill(fullName);
     const save=editor.getByRole('button',{name:'保存共享目录'});
     await save.click();
     const weave=editor.getByLabel('面料类型',{exact:true});
     if(fabric){
      expect(await weave.evaluate(e=>e===document.activeElement)).toBe(true);
      await weave.selectOption('针织');await save.click();
     }else expect(await weave.count()).toBe(0);
     expect(await field.inputValue()).toBe(fullName);
     expect(await editor.getByLabel('未税单价',{exact:true}).evaluate(e=>e===document.activeElement)).toBe(true);
     await editor.getByText('请填写未税单价',{exact:true}).waitFor();
     await shot('required-'+name);
     if(name!=='纽扣')await views('required-'+name,editor);
     if(name==='纽扣'){
      const amount=editor.getByLabel('未税单价',{exact:true});
      await amount.fill('1.001');await save.click();
      expect(await amount.evaluate(e=>e===document.activeElement)).toBe(true);
      expect(await field.inputValue()).toBe('TEST-B1 纽扣');
      await editor.getByText('更多资料（选填）').click();
      const picture=await page.screenshot({clip:{x:1,y:1,width:32,height:32}});
      await editor.locator('input[type=file]').setInputFiles({name:'TEST.png',mimeType:'image/png',buffer:picture});
      await editor.getByAltText('物料预览').waitFor();
     }
     if(fabric){
      for(const [code,price] of [['FAB','12.50'],['BOTH','12.80']] as const){
       await editor.getByRole('button',{name:/选择供应商/}).click();await select(code,true);
       await editor.getByLabel('未税单价',{exact:true}).last().fill(price);
      }
     }else if(name==='滑扣'){
      for(const [code,count] of [['ACC','100'],['BOTH','80']] as const){
       await editor.getByRole('button',{name:/选择供应商/}).click();await select(code,false);
       const offer=editor.locator('fieldset section').filter({hasText:'TEST-B1 '+code});
       await offer.getByLabel('计价单位',{exact:true}).selectOption('包');
       await offer.locator('summary').click();
       await offer.getByLabel('库存单位',{exact:true}).selectOption('粒');
       await offer.getByLabel(/每包含多少粒/).fill(count);
       await offer.getByLabel('未税单价',{exact:true}).fill('35');
       if(code==='ACC')await views('pack-units',offer);
      }
     }else{
      await editor.getByLabel('计价单位',{exact:true}).selectOption('粒');
      await editor.getByLabel('未税单价',{exact:true}).fill('0.35');
     }
     const saved=page.waitForResponse(r=>r.url().endsWith('/master-data/auxiliaries')&&r.request().method()==='POST');
     await save.click();const response=await saved;expect(response.status(),await response.text()).toBe(200);
     await editor.waitFor({state:'hidden'});
    }
    await page.setViewportSize({width:390,height:844});await page.reload();
    await page.getByText(buckleName,{exact:true}).first().waitFor();await shot('mobile');
    await page.getByAltText('物料图片').first().waitFor();
    await button('面料库').click();
    await page.getByText('TEST-B1 主布',{exact:true}).first().waitFor();await shot('mobile-fabric');
    await button('辅料库').click();
    await page.getByText(buckleName,{exact:true}).first().waitFor();
    await views('directory',page.locator('.auxiliary-catalog-page').first());
    await button('客户辅料包').click();
    const customer=page.getByRole('combobox',{name:'客户',exact:true});
    await customer.selectOption('TESTB1A');
    for(const pack of ['A','B']){
     await button(pack==='A'?'新建辅料包':'复制').click();
     await page.getByLabel('包名 *').fill(pack);
     await button('选择辅料').click();
     const picker=page.getByRole('dialog',{name:'辅料选择'});
     if(pack==='A'){
      const search=picker.getByRole('textbox',{name:'搜索品名或规格'});
      await search.fill('TEST-B1');
      await picker.getByText(buckleName,{exact:true}).first().waitFor();
      await views('picker',picker);
     }
     await picker.getByRole('row').filter({hasText:pack==='A'?'滑扣':'纽扣'}).getByRole('button',{name:'选择此辅料'}).click();
     await page.getByLabel('单件用量',{exact:true}).last().fill('2');
     const saved=page.waitForResponse(r=>r.url().endsWith('/packs')&&r.request().method()==='POST');
     await button('保存辅料包').click();const response=await saved;expect(response.status(),await response.text()).toBe(200);
     await page.getByText(pack+' 已保存').waitFor();
    }
    await page.getByText('B',{exact:true}).waitFor();await shot('packs');
    await customer.selectOption('TESTB1B');await page.getByText('该客户尚未建立辅料包').waitFor();
    expect(await button('编辑').count()).toBe(0);
    await page.goto(new URL('/ui/digital-production?workspace=designer&section=create',page.url()).href);
    await button('新建开发订单').click();await chooseDevelopmentCreation(page,'纯开发');
    await page.locator('#development-create-customer').getByRole('button',{name:/^客户/}).click();
    await page.getByRole('option',{name:/^TESTB1A ·/}).click();
    await page.getByText('带入客户辅料包',{exact:true}).click();
    await button('带入A').click();
    const usages=page.getByLabel('辅料每件用量');
    await usages.first().fill('4');
    await button('带入客户辅料包').click();
    await button('带入A').waitFor();
    expect(await button('带入A').isDisabled()).toBe(true);
    expect(await button('带入B').innerText()).toContain('加入 1 项');
    const packDialog=page.getByRole('dialog',{name:/选择辅料包/});
    expect(await packDialog.innerText()).toContain(buckleName);
    await views('pack',packDialog);
    await button('带入B').click();
    expect(await usages.count()).toBe(2);expect(await usages.first().inputValue()).toBe('4');
    expect(await usages.last().inputValue()).toBe('2');
    const buckle=page.locator('.development-material-inline-row').filter({has:page.getByLabel('辅料每件用量')}).first();
    const changePack=async(code:string)=>{await buckle.getByRole('button',{name:/供应商/}).click();await select(code,false);};
    await changePack('BOTH');
    expect(await usages.first().inputValue()).toBe('4');
    await button('选择面料 1').click();
    const fabrics=page.getByRole('dialog',{name:'面料选择'});
    await fabrics.getByRole('row').filter({hasText:'TEST-B1 主布'}).getByRole('button',{name:'选择此面料'}).click();
    const row=page.locator('.development-material-inline-row').first();
    expect(await row.getByRole('combobox',{name:/面料类型/}).inputValue()).toBe('针织');
    const price=row.getByRole('textbox',{name:/单价/});
    expect(await price.inputValue()).toBe('12.50');
    await views('select',row);
    const choose=async(code:string)=>{await row.getByRole('button',{name:/供应商/}).click();await select(code,true);};
    await price.fill('13');await choose('FAB');expect(await price.inputValue()).toBe('13');
    await choose('BOTH');expect(await price.inputValue()).toBe('12.80');
    await choose('OLD');expect(await price.inputValue()).toBe('');
    await row.getByText('请填写此供应商的单价').waitFor();
    await views('no-price',row);
    const saved=page.waitForResponse(r=>r.request().method()==='PUT'&&r.url().endsWith('/development'));
    await button('保存开发资料草稿').click();const response=await saved;expect(response.status(),await response.text()).toBe(200);
    await page.getByText(/^开发资料与订购草稿已保存/).waitFor();
    const body=await response.json();
    await page.reload();await price.waitFor();expect(await price.inputValue()).toBe('');
    expect(await usages.first().inputValue()).toBe('4');await shot('order');
    const rows=(await h.db.query('SELECT document FROM digital_development_documents WHERE source_id=$1',[body.sourceId])).rows[0].document.materials;
    expect(rows[0]).toMatchObject({supplier:'TEST-B1 OLD',unitPrice:''});
    expect(rows.filter((m:{designerUsage?:string})=>m.designerUsage)).toMatchObject([{name:buckleName,designerUsage:'4'},{name:'TEST-B1 纽扣',designerUsage:'2'}]);
    expect((await h.db.query("SELECT lines->0->>'usage' AS usage FROM material_pack_versions WHERE name='A'")).rows).toEqual([{usage:'2'}]);
    const buckleRow=rows.find((m:{name:string})=>m.name===buckleName);
    expect(buckleRow.unitBasis.stockPerPurchase).toBe('80');
    const profile=(await h.db.query('SELECT material_profile FROM auxiliary_catalog_versions WHERE auxiliary_id=$1 AND version=$2',[buckleRow.auxiliaryCatalog.id,buckleRow.auxiliaryCatalog.version])).rows[0].material_profile;
    expect(profile.units.stockPerPurchase).toBe('100');
    for(const [basis,count] of [[profile.units,'4'],[buckleRow.unitBasis,'5']] as const)
     expect(materialRequirement(basis,buckleRow.designerUsage,'100',buckleRow.unitPrice)).toMatchObject({stock:'400',purchase:count});
    await changePack('OLD');await buckle.getByText(/缺少该供应商的换算/).waitFor();
    expect(await usages.first().inputValue()).toBe('4');
    expect(await buckle.getByRole('textbox',{name:/单价/}).inputValue()).toBe('');
    await shot('no-conversion');
    const draft=page.waitForResponse(r=>r.request().method()==='PUT'&&r.url().endsWith('/development'));
    await button('保存开发资料草稿').click();
    const stored=await draft;expect(stored.status(),await stored.text()).toBe(200);
    const third=(await h.db.query('SELECT document FROM digital_development_documents WHERE source_id=$1',[body.sourceId])).rows[0].document.materials.find((m:{name:string})=>m.name===buckleName);
    expect(third.unitBasis).toBeUndefined();expect(third.unitPrice).toBe('');expect(third.designerUsage).toBe('4');
    await page.reload();await buckle.getByText(/缺少该供应商的换算/).waitFor();
    await button('选择面料 1').click();
    await fabrics.getByRole('button',{name:'新增并带入'}).click();
    const popup=page.getByRole('dialog',{name:'新增面料'});
    await popup.getByRole('textbox',{name:'面料品名',exact:true}).fill('TEST-B1 新建并带入');
    await popup.getByLabel('面料类型',{exact:true}).selectOption('梭织');
    const quickSave=popup.getByRole('button',{name:'保存并带入'});
    await quickSave.click();
    const quickPrice=popup.getByLabel('未税单价',{exact:true});
    expect(await quickPrice.evaluate(e=>e===document.activeElement)).toBe(true);
    await quickPrice.fill('12.34');await quickSave.click();
    const adopt=page.getByRole('alertdialog',{name:'确认操作',exact:true});
    await adopt.waitFor();expect(await adopt.innerText()).toContain('采用所选面料版本');
    await shot('pick-version');await adopt.getByRole('button',{name:'确认',exact:true}).click();
    await popup.waitFor({state:'hidden'});await fabrics.waitFor({state:'hidden'});
    expect(await row.getByRole('textbox',{name:/品名/}).inputValue()).toBe('TEST-B1 新建并带入');
    // No supplier price is known for this row's existing supplier.
    expect(await price.inputValue()).toBe('');
    expect((await h.db.query("SELECT reference_unit_price::text AS amount FROM auxiliary_catalog_items WHERE name='TEST-B1 新建并带入'")).rows.map(r=>Number(r.amount))).toEqual([12.34]);
    await shot('quick');
    expect(h.errors).toEqual([]);
   }catch(e){await shot('failed');console.log((await page.locator('body').innerText()).slice(-550),h.errors);throw e;}
   finally{await tab.close();}
  }finally{await h.writeEvidence();await h.dispose();}
 },420000);
});
