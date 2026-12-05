import './development-required-label.css';

/** Keep the final label character and its marker together, even when Chinese text wraps. */
export function DevelopmentRequiredLabel({label,required=true}:{label:string;required?:boolean}){
 if(!required)return <span>{label}</span>;
 const chars=Array.from(label),last=chars.pop();
 return <span className="development-required-label">{chars.join('')}<span className="development-required-label-tail">{last}<span className="development-create-required" aria-hidden="true"> *</span></span></span>;
}
