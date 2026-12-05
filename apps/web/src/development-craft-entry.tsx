import {useState} from 'react';
import {craftLegacyLabel, type CraftStepChoice} from '@dx-rework/contracts/digital-craft';
import {developmentCraftOptions, type DevelopmentDocument} from '@dx-rework/contracts/digital-development';
import {craftFieldSteps,DevelopmentCreationCraftField} from './independent-craft-field.js';

export function hasDevelopmentCraftFacts(document:DevelopmentDocument){
 return document.craft!=='无'||Boolean(document.craftSteps?.length||document.craftRequirements?.length||document.workbenchSheet?.processingSelected||document.washing==='外洗');
}

function recordedCraftDecision(document:DevelopmentDocument){
 if(document.craft!=='无'||document.craftSteps?.length)return true;
 if(document.workbenchSheet)return document.workbenchSheet.processingSelected?false:null;
 return document.craftSteps?.length===0?false:null;
}

/** Original decisions are facts, not disabled form controls or inferred order. */
export function DevelopmentCraftReadout({document}:{document:DevelopmentDocument}){
 const selected=developmentCraftOptions(document);
 const decision=recordedCraftDecision(document);
 return <fieldset className="development-creation-craft development-craft-facts"><legend>工艺</legend>
  <dl className="development-creation-craft-grid">
   <div className="development-creation-craft-row"><dt>加工工艺</dt><dd>{selected.length?selected.map(step=>step.label).join('、'):
    decision===false?'不需要加工':decision===true?'原资料未登记具体项目':'未登记'}</dd></div>
   {(document.craftSteps?.length||selected.length>1)?<div className="development-creation-craft-row"><dt>工艺顺序</dt><dd>
    {document.craftSteps?.length?<><ol>{selected.map(step=><li key={step.key}>{step.label}</li>)}</ol>
     {selected.length>1&&!document.craftOrderConfirmed&&<p>原顺序未确认</p>}</>:<>原资料未登记顺序</>}
   </dd></div>:null}
  </dl>
 </fieldset>;
}

export type LegacyCraftPending='common'|'special'|null;
export const legacyCraftPrompt=(value:LegacyCraftPending)=>value==='special'?'请选择具体特殊工艺':value==='common'?'请选择至少一道加工工艺':undefined;

/** Use the old writer, not the wizard's confirmation or attachment rules. */
export function DevelopmentLegacyCraftField({document,fixedCraft,disabled,pending,onPending,onChange}:{document:DevelopmentDocument;fixedCraft:boolean;disabled:boolean;pending:LegacyCraftPending;onPending:(value:LegacyCraftPending)=>void;
 onChange:(craft:DevelopmentDocument['craft'],steps?:CraftStepChoice[])=>void}){
 const [explicitNone,setExplicitNone]=useState(false);
 const selected=craftFieldSteps(document.craft,document.craftSteps);
 const needing=pending?true:explicitNone&&!selected.length?false:recordedCraftDecision(document);
 const apply=(steps:CraftStepChoice[])=>onChange(craftLegacyLabel(steps),fixedCraft?steps:undefined);
 return <DevelopmentCreationCraftField required={Boolean(document.workbenchSheet)} libraryEnabled={fixedCraft} disabled={disabled}
  message={legacyCraftPrompt(pending)} orderMode={fixedCraft?'legacy':'none'} needing={needing} specialPending={pending==='special'}
  value={document.craft} steps={document.craftSteps} orderConfirmed={document.craftOrderConfirmed===true}
  onNeeds={value=>{
   if(value===needing)return;
   setExplicitNone(!value);
   if(value)onPending('common');
   else{onPending(null);apply([]);}
  }}
  onSpecial={value=>{
   if(value){if(!selected.some(step=>step.craftKind==='special'))onPending('special');return;}
   const remaining=selected.filter(step=>step.craftKind!=='special');
   onPending(remaining.length?null:'common');
   if(remaining.length!==selected.length)apply(remaining.map((step,index)=>({...step,sequence:index+1})));
  }}
  onChange={async steps=>{
   setExplicitNone(false);
   onPending(steps.some(step=>step.craftKind==='special')?null:pending==='special'?'special':steps.length?null:'common');
   apply(steps);
   return true;
  }}/>;
}
