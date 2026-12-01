import {TextInput} from '@astryxdesign/core/TextInput';
import type {CraftCheckQuantityScope} from '@dx-rework/contracts/factory-flow';

export function readCountedFactoryCheck(inspected:string,qualified:string,problem:string,remaining:number):CraftCheckQuantityScope|null{
 const total=Number(inspected),passed=Number(qualified);
 if(!inspected.trim()||!qualified.trim()||!Number.isSafeInteger(total)||!Number.isSafeInteger(passed)||
  total<=0||total>remaining||passed<0||passed>total||total>passed&&!problem.trim())return null;
 return {inspectedQuantity:total,qualifiedQuantity:passed,problemQuantity:total-passed,unit:'片'};
}

export function CountedFactoryCheckInputs({remaining,suffix='',fields}:{remaining:number;suffix?:string;
 fields?:{inspected:string;qualified:string;setInspected:(value:string)=>void;setQualified:(value:string)=>void}}){
 return <>
  <TextInput htmlName={`inspected${suffix}`} label="本次实际检查片数" {...(fields?{value:fields.inspected,onChange:fields.setInspected}:{})} description={`本次最多 ${remaining} 片`}/>
  <TextInput htmlName={`qualified${suffix}`} label="本次实际合格片数" {...(fields?{value:fields.qualified,onChange:fields.setQualified}:{})}/>
 </>;
}
