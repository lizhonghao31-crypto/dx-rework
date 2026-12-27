/** Read-only. Never use the displayed totals for a shipment or an allocation. */
export function ShippingQuantity({outstanding,sent,unit,whole}:{
 outstanding:string|number;sent:string|number;unit:string;whole?:boolean;
}){
 return <small className="shipping-quantity">
  {whole&&<span>整单</span>}
  <span>本单还需寄 <strong>{outstanding}</strong> {unit}</span>
  <span>已寄出 <strong>{sent}</strong> {unit}</span>
 </small>;
}
