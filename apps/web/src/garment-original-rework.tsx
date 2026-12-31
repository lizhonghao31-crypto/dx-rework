import {navigateInternalPage} from './internal-navigation.js';
import {useEffect,useRef,useState} from 'react';
import {ReworkOrderResponseSchema} from '@dx-rework/contracts';
import type {GarmentReworkSource} from '@dx-rework/contracts/order-closure';
import {createWebUrls} from '../url-contract.js';
import {createClientRequestId} from './client-request-id.js';
import {DigitalRequestError} from './digital-production-api.js';
import {feedbackFetch,feedbackJson} from './request-response-feedback.js';
import {useDigitalDetailNavigationGuard} from './use-digital-detail-navigation-guard.js';

const urls=createWebUrls(import.meta.env.BASE_URL);
export function garmentDraftPath(id:string,back?:string){
 return urls.pageUrl('ui/qc/new')+'?'+new URLSearchParams({draftId:id,...(back?{returnTo:back}:{})});
}
export async function requestGarmentDraft(source:GarmentReworkSource,key:string){
 const response=await feedbackFetch(urls.apiUrl('rework-orders/garment-quality/drafts'),{method:'POST',credentials:'include',cache:'no-store',
  headers:{'content-type':'application/json','idempotency-key':key},body:JSON.stringify(source)});
 const order=await feedbackJson(response,'POST',value=>ReworkOrderResponseSchema.parse(value),(message,code,status)=>new DigitalRequestError(message,status,code));
 return order.reworkOrderId;
}

export function GarmentOriginalRework({source,back}:{source:GarmentReworkSource;back?:string|undefined}){
 const [busy,setBusy]=useState(false),[unknown,setUnknown]=useState(false),[error,setError]=useState(''),[next,setNext]=useState('');
 const writing=useRef(false),key=useRef<string|null>(null);
 useDigitalDetailNavigationGuard(unknown,busy,writing,'原返工草稿结果尚未确认，确认离开？');
 useEffect(()=>{if(next)void navigateInternalPage(next);},[next]);
 const create=async()=>{
  if(writing.current||next)return;
  writing.current=true;setBusy(true);setError('');key.current??=createClientRequestId();
  try{
   const id=await requestGarmentDraft(source,key.current);
   setUnknown(false);setNext(garmentDraftPath(id,back));
  }catch(reason){
   const uncertain=!(reason instanceof DigitalRequestError)||reason.resultUnknown;
   setUnknown(uncertain);if(!uncertain)key.current=null;
   setError(reason instanceof Error?reason.message:'原返工草稿结果尚未确认。');
  }finally{writing.current=false;setBusy(false);}
 };
 return <>
  <button type="button" className="garment-action" disabled={busy||!!next} onClick={()=>void create()}>{unknown?'核对原成衣返工回执':'发起返工'}</button>
  {error&&<p role="alert">{error}</p>}
 </>;
}
