import {Button} from '@astryxdesign/core/Button';
import {Icon} from '@astryxdesign/core/Icon';
import type {BulkPreparationSheet} from '@dx-rework/contracts/bulk-preparation';
import {createWebUrls} from '../url-contract.js';
import {digitalDetailClosePath} from './digital-detail-route.js';
import {warehouseWorkbenchReturnTab} from './warehouse-workbench-route.js';
import './warehouse-form.css';

export function fromWarehouseOrders(){
 const base=createWebUrls(import.meta.env.BASE_URL).base;
 return warehouseWorkbenchReturnTab(digitalDetailClosePath(window.location.search,base),base)==='orders';
}

export function WarehouseFormHeader({title,heading=title,back='返回来源',onClose,busy=false,sheet}:{
 title:string;heading?:string;back?:string;onClose:()=>void;busy?:boolean;sheet?:BulkPreparationSheet|null;
}){
 return <header className="wh-form-heading">
  <div><Button type="button" label={back} variant="secondary" isDisabled={busy} onClick={onClose}
   icon={<Icon aria-hidden="true" icon="chevronLeft"/>}>返回订单</Button>
   <h2 aria-label={heading}>{title}</h2></div>
  {sheet&&<><strong>{sheet.reference?.designStyleNo}</strong>
   <small>{sheet.cutting.lines.map(line=>line.color+' '+line.orderQuantity+' 件').join(' · ')}</small></>}
 </header>;
}
