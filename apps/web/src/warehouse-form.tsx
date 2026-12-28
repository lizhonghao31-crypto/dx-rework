import {createContext,useContext,useRef} from 'react';
import type {WarehouseOrderItem} from '@dx-rework/contracts/production-readiness';
import {useDigitalDetailNavigationGuard} from './use-digital-detail-navigation-guard.js';
import {Button} from '@astryxdesign/core/Button';
import {Icon} from '@astryxdesign/core/Icon';
import type {BulkPreparationSheet} from '@dx-rework/contracts/bulk-preparation';
import {createWebUrls} from '../url-contract.js';
import {digitalDetailClosePath} from './digital-detail-route.js';
import {warehouseWorkbenchReturnTab} from './warehouse-workbench-route.js';
import './warehouse-form.css';

// Null means an order form with no current list match. Undefined means a
// separate legacy entry, which keeps its original navigation behaviour.
export const WarehouseOrderContext=createContext<WarehouseOrderItem|null|undefined>(undefined);

export function WarehouseFormGuard({dirty=false,busy}:{dirty?:boolean;busy:boolean}){
 const scoped=useContext(WarehouseOrderContext)!==undefined,idle=useRef(false);
 useDigitalDetailNavigationGuard(scoped&&dirty,scoped&&busy,idle,'本次填写尚未保存，确认离开？');
 return null;
}

export function fromWarehouseOrders(){
 const base=createWebUrls(import.meta.env.BASE_URL).base;
 return warehouseWorkbenchReturnTab(digitalDetailClosePath(window.location.search,base),base)==='orders';
}

export function WarehouseFormHeader({title,heading=title,back='返回来源',onClose,busy=false,sheet}:{
 title:string;heading?:string;back?:string;onClose:()=>void;busy?:boolean;sheet?:BulkPreparationSheet|null;
}){
 const order=useContext(WarehouseOrderContext);
 return <header className="wh-form-heading">
  <div><Button type="button" label={back} variant="secondary" isDisabled={busy} onClick={onClose}
   icon={<Icon aria-hidden="true" icon="chevronLeft"/>}>返回订单</Button>
   <h2 aria-label={heading}>{title}</h2></div>
  {(order||sheet)&&<><strong>{[...new Set([order?.number,sheet?.reference?.designStyleNo].filter(Boolean))].join(' · ')}</strong>
   <small>{sheet?sheet.cutting.lines.map(line=>line.color+' '+line.orderQuantity+' 件').join(' · '):
    order?.colors?.map(line=>line.color+' '+line.quantity+' 件').join(' · ')||order?.po.join('、')}</small></>}
 </header>;
}
