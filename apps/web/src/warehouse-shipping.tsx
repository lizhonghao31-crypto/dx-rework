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
 const [pieces,setPieces]=useState<boolean>(),[dispatchWriting,setDispatchWriting]=useState(false);
 const materials=sheet?.materials,shipping=sheet?.shipping,task=shipping?.dispatchTaskId;
 const showPieces=Boolean(task&&pieces);
 return <Surface className="dx-designer-astryx warehouse-shipping">
  <style>{designerAstryxCss}</style>
  <header>
   <h2>仓库实际发料</h2><strong>{sheet?.reference?.designStyleNo}</strong>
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
   {task&&<div role="group" aria-label="寄料项目" className="pattern-actions">
    <Button label="面辅料" type="button" aria-pressed={!showPieces} variant={showPieces?'secondary':'primary'} isDisabled={dispatchWriting} onClick={()=>{if(pieces)setPieces(false);}}/>
    <Button label="裁片" type="button" aria-pressed={showPieces} variant={showPieces?'primary':'secondary'} isDisabled={busy} onClick={()=>setPieces(true)}/>
   </div>}
   <div hidden={showPieces}>
    {!materials?.canDispatch&&<p>{!sheet.instructionValid?'待有效制单':!sheet.ownerApproved?'待当前工厂批准':'当前账号或订单状态不允许发料'}</p>}
    {materials?.canDispatch&&!materials.items.length&&<p>当前制单没有可登记的发料项目，请核对原验布与制单。</p>}
    <BulkMaterialsPanel sheet={sheet} busy={busy} readonly={readonly} save={save} initiallyOpen/>
   </div>
   {task&&pieces!==undefined&&<div hidden={!showPieces}><FactoryFlowPanel orderId={sheet.orderId} warehouseDispatchTask={task} embedded onDispatchWriting={setDispatchWriting} onClose={onClose}/></div>}
  </>}
 </Surface>;
}
