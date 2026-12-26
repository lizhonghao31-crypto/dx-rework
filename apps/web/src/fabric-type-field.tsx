import type {MaterialProfile} from '@dx-rework/contracts/auxiliary-catalog';

type Choice=MaterialProfile['fabricType'];
export function FabricTypeField({value,change,id,label='面料类型',disabled,required,error}:{
 value:Choice;change:(value:Choice)=>void;id?:string;label?:string;disabled?:boolean;required?:boolean;error?:string|undefined;
}){
 return <label>面料类型 <b className="material-required" aria-hidden="true">*</b>
  <select id={id} aria-label={label} value={value??''} disabled={disabled} required={required}
   aria-required="true" aria-invalid={Boolean(error)}
   onChange={event=>change(event.target.value==='针织'?'针织':event.target.value==='梭织'?'梭织':undefined)}>
   <option value="">请选择</option><option>针织</option><option>梭织</option>
  </select>
  {error&&<small role="alert">{error}</small>}
 </label>;
}
