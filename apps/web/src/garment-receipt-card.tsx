import {createWebUrls} from '../url-contract.js';
import './garment-receipt.css';

// The API returns an application-relative image path, not the site's base path.
export function garmentStyleSrc(path:string|null|undefined,receiptId:string,base=import.meta.env.BASE_URL){
 const prefix='/api/digital-production/quality/garment/receipts/'+receiptId+'/style/';
 return path?.startsWith(prefix)&&/^[a-f0-9-]{36}$/i.test(path.slice(prefix.length))
  ?createWebUrls(base).apiUrl(path.slice(5)):null;
}

export function receiptTime(source:{receivedAt?:string|null;receivedDate?:string|null}){
 return source.receivedAt?new Date(source.receivedAt).toLocaleString('zh-CN',{
  timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false,
 }):source.receivedDate??'日期待核';
}
type Source={
 styleNo:string;poNumber:string|null;color:string|null;receiptNumber?:number|null;
 factoryName:string|null;merchandiserName:string|null;quantity:number;
 receivedAt:string|null;receivedDate:string|null;
};
export function GarmentReceiptCard({source,image}:{source:Source;image?:string|null}){
 return <div className="garment-source" aria-label="原收货资料">
  {image&&<a className="garment-picture" href={image} target="_blank" rel="noreferrer">
   <img src={image} alt="源订单款图"/>查看款图
  </a>}
  <div className="garment-identity">
   <h2>{source.poNumber||source.styleNo} <span>{source.color}</span></h2>
   {source.styleNo!==source.poNumber&&<div>{source.styleNo}</div>}
   <div>{source.receiptNumber?`第 ${source.receiptNumber} 笔收货`:'收货时间'} · {receiptTime(source)}</div>
  </div>
  <dl>
   <div><dt>加工厂</dt><dd>{source.factoryName??'加工厂待核'}</dd></div>
   <div><dt>订单跟单</dt><dd>{source.merchandiserName??'未记录'}</dd></div>
   <div><dt>本次实收</dt><dd>{source.quantity} 件</dd></div>
   <div className="garment-po-mobile"><dt>PO</dt><dd>{source.poNumber??'待核'}</dd></div>
  </dl>
 </div>;
}
