import {useState} from 'react';
import {Button} from '@astryxdesign/core/Button';
import {Surface} from '@dx-rework/ui';
import type {BulkPreparationSheet} from '@dx-rework/contracts/bulk-preparation';
import {designerAstryxCss} from './designer-astryx.js';
import {BulkMaterialsPanel} from './bulk-materials-panel.js';
import {lazyBusinessPage} from './lazy-business-page.js';
import './warehouse-shipping.css';

const FactoryFlowPanel=lazyBusinessPage(()=>import('./factory-flow-panel.js').then(m=>({default:m.FactoryFlowPanel})),{shellOnError:false});

type Props={
 sheet:BulkPreparationSheet|null;busy:boolean;error:string;readonly:boolean;
 onClose:()=>void;save:(path:string,input:unknown)=>Promise<boolean>;
};
export function WarehouseShipping({sheet,busy,error,readonly,onClose,save}:Props){
 const [dispatchWriting,setDispatchWriting]=useState(false);
 const materials=sheet?.materials,shipping=sheet?.shipping,task=shipping?.dispatchTaskId;
 const cut=sheet?.cutting.completed;
 return <Surface className="dx-designer-astryx warehouse-shipping">
  <style>{designerAstryxCss}</style>
  <header>
   <h2>寄料</h2><strong>{sheet?.reference?.designStyleNo}</strong>
   <Button label="返回仓库" type="button" variant="secondary" isDisabled={busy||dispatchWriting} onClick={onClose}/>
  </header>
  {error&&<p role="alert">{error}</p>}
  {!sheet&&!error&&<p role="status">正在读取本单寄料记录…</p>}
  {sheet&&<>
   {Boolean(shipping?.factories.length)&&<section aria-label="本单相关工厂" className="shipping-reference">
    <h3>本单相关工厂</h3>
    <dl>{shipping?.factories.map(({kind,name},index)=>
     <div key={index}><dt>{kind}</dt><dd>{name}</dd></div>)}</dl>
   </section>}
   {cut&&task&&<section aria-label="面料">
    <h3>面料</h3>
    <FactoryFlowPanel orderId={sheet.orderId} warehouseDispatchTask={task} embedded
     disableDispatch={busy||readonly} onDispatchWriting={setDispatchWriting} onClose={onClose}/>
   </section>}
   {!materials?.canDispatch&&(!cut||Boolean(materials?.items.length))&&<p>{!sheet.instructionValid?'待有效制单':!sheet.ownerApproved?'待当前工厂批准':'当前账号或订单状态不允许发料'}</p>}
   {materials?.canDispatch&&!materials.items.length&&!task&&<p>{cut?'当前没有可办理的寄料明细。':'当前制单没有可登记的发料项目，请核对原验布与制单。'}</p>}
   <BulkMaterialsPanel sheet={sheet} busy={busy||dispatchWriting} readonly={readonly} save={save} initiallyOpen/>
  </>}
 </Surface>;
}
