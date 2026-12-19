import {useEffect,useId,useState} from 'react';
import {Button} from '@astryxdesign/core/Button';
import {CheckboxInput} from '@astryxdesign/core/CheckboxInput';
import {Selector} from '@astryxdesign/core/Selector';
import {DevelopmentEntryAction} from './development-entry-controls.js';
import {craftChoiceLabel,craftLegacyLabel,craftStepIdentity,craftStepLabel,type CraftStepChoice,type SpecialCraftVersion} from '@dx-rework/contracts/digital-craft';
import {digitalRequest} from './digital-production-api.js';
import './independent-craft-field.css';
import {DevelopmentRequiredLabel} from './development-required-label.js';
type Props={label:string;appendSpecialOnly?:boolean;entryControls?:boolean;explicitOrder?:boolean;orderConfirmed?:boolean;firstControlId?:string|undefined;value:ReturnType<typeof craftLegacyLabel>;steps?:CraftStepChoice[]|undefined;readonly:boolean;disabled:boolean;onChange:(value:Props['value'],steps:CraftStepChoice[],orderConfirmed?:boolean)=>void};
const LegacyAction=({children,...props}:React.ComponentPropsWithoutRef<'button'>)=><button {...props} className="dx-button dx-button--secondary">{children}</button>;
function useCraftLibrary(enabled:boolean){
 const [library,setLibrary]=useState<{enabled:boolean;items:SpecialCraftVersion[]}|null>(null),[error,setError]=useState('');
 useEffect(()=>{if(!enabled)return;const controller=new AbortController();void digitalRequest<{enabled:boolean;items:SpecialCraftVersion[]}>('special-craft-library/choices','GET',undefined,undefined,{signal:controller.signal}).then(setLibrary).catch(reason=>{if(reason.name!=='AbortError')setError(reason.message);});return()=>controller.abort();},[enabled]);
 return {library,error};
}
export function craftFieldSteps(value:Props['value'],steps:Props['steps']):CraftStepChoice[]{
 return steps??(value==='无'?[]:value==='特殊工艺'?[]:value==='印花'?[{craftKind:'printing',sequence:1}]:value==='绣花'?[{craftKind:'embroidery',sequence:1}]:[{craftKind:'embroidery',sequence:1},{craftKind:'printing',sequence:2}]);
}
function useCraftStations(selected:CraftStepChoice[],orderConfirmed:boolean,explicitOrder:boolean,onChange:(craft:Props['value'],steps:CraftStepChoice[],confirmed:boolean)=>void|Promise<boolean>){
 const identity=selected.map(craftStepIdentity).sort().join('|');
 const [stations,setStations]=useState<{key:string;selected:string[]}>({key:'',selected:[]});
 const choices=orderConfirmed?selected.map(craftStepIdentity):stations.key===identity?stations.selected:[];
 const write=(items:CraftStepChoice[],confirmed=false)=>{
  const next=items.map((item,index)=>({...item,sequence:index+1}));
  const committed=onChange(craftLegacyLabel(next),next,explicitOrder&&(confirmed||next.length<2));
  if(!confirmed){
   const reset=()=>setStations({key:'',selected:[]});
   if(committed)void committed.then(saved=>{if(saved)reset();});
   else reset();
  }
 };
 const chooseStation=(index:number,value:string)=>{
  if(!selected.some(item=>craftStepIdentity(item)===value))return;
  const next=Array.from({length:selected.length},(_,at)=>choices[at]??'');
  const previous=next.indexOf(value);
  if(previous>=0)next[previous]=next[index]??'';
  next[index]=value;
  setStations({key:identity,selected:next});
  if(next.every(Boolean))write(next.map(key=>selected.find(item=>craftStepIdentity(item)===key)!),true);
 };
 return {choices,write,chooseStation};
}
export function IndependentCraftField({label,appendSpecialOnly=false,entryControls=false,explicitOrder=false,orderConfirmed=false,firstControlId,value,steps,readonly,disabled,onChange}:Props){
 const {library,error}=useCraftLibrary(!readonly);
 const selected=craftFieldSteps(value,steps);
 const {choices,write,chooseStation}=useCraftStations(selected,orderConfirmed,explicitOrder,onChange);
 if(readonly)return <label>{label}<span className="dx-doc-readonly">{steps?craftChoiceLabel(steps):value}</span></label>;
 const special=selected.some(step=>step.craftKind==='special');
 const addSpecial=(id:string)=>{
  const item=library?.items.find(value=>value.id===id);
  if(item)write([...selected,{craftKind:'special',sequence:selected.length+1,specialCraft:item}]);
 };
 const orders=[{value:'embroidery',label:'绣花 → 印花'},{value:'printing',label:'印花 → 绣花'}];
 const reorder=(first:string)=>write([...selected].sort((a,b)=>a.craftKind===first?-1:b.craftKind===first?1:0));
 const move=(index:number,offset:number)=>{
  const next=[...selected],other=index+offset;
  [next[other],next[index]]=[next[index]!,next[other]!];write(next);
 };
 const Action=entryControls?DevelopmentEntryAction:LegacyAction;
 return <fieldset disabled={disabled} className="development-craft-choice" data-explicit-order={explicitOrder} data-special={special||Boolean(library?.enabled)}><legend>{label}</legend>
  <div className="development-craft-choice-main">{appendSpecialOnly?<span>{craftChoiceLabel(selected)}</span>:(['embroidery','printing'] as const).map((kind,index)=>{
   const text=kind==='embroidery'?'绣花':'印花',id=index===0?firstControlId:undefined;
   const value=selected.some(step=>step.craftKind===kind),change=(checked:boolean)=>write(checked
    ?[...selected,{craftKind:kind,sequence:selected.length+1}]:selected.filter(step=>step.craftKind!==kind));
   return entryControls?<CheckboxInput key={kind} {...(id?{id}:{})} label={text} value={value} isDisabled={disabled} onChange={change}/>
    :<label key={kind}><input id={id} type="checkbox" checked={value} onChange={event=>change(event.target.checked)}/>{text}</label>;
  })}
  {library?.enabled&&(entryControls?<Selector label={explicitOrder?'特殊工艺':`${label}特殊工艺`} size="sm" placeholder="选择具体工艺" value="" isDisabled={disabled}
    options={library.items.filter(item=>!selected.some(step=>step.specialCraft?.id===item.id)).map(item=>({value:item.id,label:item.definition.name}))}
    onChange={addSpecial}/>
    :<label>特殊工艺<select aria-label={`${label}特殊工艺`} value="" onChange={event=>addSpecial(event.target.value)}>
     <option value="">选择具体工艺</option>{library.items.filter(item=>!selected.some(step=>step.specialCraft?.id===item.id)).map(item=><option key={item.id} value={item.id}>{item.definition.name}</option>)}
    </select></label>)}
  {error&&(special||appendSpecialOnly)&&<span role="alert">工艺库读取失败，原选择已保留：{error}</span>}
  {explicitOrder&&selected.filter(item=>item.craftKind==='special').map(item=><Action key={craftStepIdentity(item)} type="button" disabled={disabled}
   aria-label={`移除${craftStepLabel(item)}`} onClick={()=>write(selected.filter(step=>craftStepIdentity(step)!==craftStepIdentity(item)))}>{`移除${craftStepLabel(item)}`}</Action>)}
  </div>
  {explicitOrder&&selected.length>=2&&<div className="development-craft-stations" aria-label="工艺顺序">
   <strong>工艺顺序 *</strong>
   {selected.map((_,index)=><Selector key={index} label={`第 ${index+1} 站工艺`} size="sm" placeholder="请选择" isRequired
    value={choices[index]??''} options={selected.map(item=>({value:craftStepIdentity(item),label:craftStepLabel(item)}))}
    isDisabled={disabled} onChange={value=>chooseStation(index,value)}/>)}
   {!orderConfirmed&&<small>请按实际加工顺序选择每一站。</small>}
  </div>}
  {!appendSpecialOnly&&!explicitOrder&&selected.length===2&&!special&&(entryControls?<Selector label={`${label}先后顺序`} size="sm" value={steps?.length===2?steps[0]!.craftKind:''}
    placeholder="请选择实际顺序" isDisabled={disabled} options={orders} onChange={reorder}/>
    :<label>先后顺序<select aria-label={`${label}先后顺序`} value={steps?.length===2?steps[0]!.craftKind:''} onChange={event=>reorder(event.target.value)}>
     <option value="" disabled>请选择实际顺序</option>{orders.map(option=><option key={option.value} value={option.value}>{option.label}</option>)}
    </select></label>)}
  {!appendSpecialOnly&&!explicitOrder&&special&&<ol aria-label={`${label}实际顺序`}>{selected.map((step,index)=><li key={craftStepIdentity(step)}><span>{craftStepLabel(step)}</span>
    <Action type="button" disabled={disabled||index===0} aria-label={`${craftStepLabel(step)}前移`} onClick={()=>move(index,-1)}>前移</Action>
    <Action type="button" disabled={disabled||index===selected.length-1} aria-label={`${craftStepLabel(step)}后移`} onClick={()=>move(index,1)}>后移</Action>
    {step.craftKind==='special'&&<Action type="button" disabled={disabled} onClick={()=>write(selected.filter(item=>craftStepIdentity(item)!==craftStepIdentity(step)))}>移除</Action>}
   </li>)}</ol>}
 </fieldset>;
}

type CreationCraftProps=Pick<Props,'orderConfirmed'|'disabled'|'firstControlId'|'value'|'steps'> & {
  needing:boolean|null;specialPending:boolean;required:boolean;libraryEnabled:boolean;
  orderMode?:'explicit'|'legacy'|'none';
  message?:string|undefined;onNeeds:(value:boolean)=>void;onSpecial:(value:boolean)=>void;
  onChange:(steps:CraftStepChoice[],confirmed:boolean)=>Promise<boolean>;
};

/** Development forms only. The shared bulk field above keeps its existing controls. */
export function DevelopmentCreationCraftField({needing,specialPending,required,libraryEnabled,message,onNeeds,onSpecial,onChange,
  disabled,firstControlId,value,steps,orderConfirmed=false,orderMode='explicit'}:CreationCraftProps){
 const header=useId(),specialLabel=useId(),commonLabel=useId(),hint=useId();
 const {library,error}=useCraftLibrary(libraryEnabled);
 const selected=craftFieldSteps(value,steps);
 const specials=selected.filter(step=>step.craftKind==='special'),withSpecial=specials.length>0||specialPending;
 const {choices,write,chooseStation}=useCraftStations(selected,orderConfirmed,orderMode==='explicit',(_craft,next,confirmed)=>onChange(next,confirmed===true));
 const canChooseSpecial=libraryEnabled&&library?.enabled===true;
 const specialItems=library?.items.filter(item=>!specials.some(step=>step.specialCraft?.id===item.id))??[];
 const errorProps=message?{'aria-describedby':hint}: {};
 return <fieldset className="development-creation-craft" disabled={disabled}>
  <legend>工艺</legend>
  <div className="development-creation-craft-grid">
   <div className="development-creation-craft-row">
    <span id={header}><DevelopmentRequiredLabel label="是否需要加工工艺" required={required}/></span>
    <div role="group" aria-labelledby={header} className="development-craft-pair">
     <Button id={firstControlId} type="button" label="不需要" variant={needing===false?'primary':'secondary'} size="sm" aria-pressed={needing===false} {...errorProps} onClick={()=>onNeeds(false)}/>
     <Button type="button" label="需要" variant={needing===true?'primary':'secondary'} size="sm" aria-pressed={needing===true} {...errorProps} onClick={()=>onNeeds(true)}/>
    </div>
   </div>
   {needing===true&&<>
    <div className="development-creation-craft-row">
     <span id={commonLabel}>常用工艺</span>
     <div role="group" aria-labelledby={commonLabel} className="development-craft-pair">
      {(['embroidery','printing'] as const).map(kind=><div key={kind} className="development-creation-craft-checkbox">
       <CheckboxInput className="development-craft-common-control" width="100%" size="sm" label={kind==='embroidery'?'绣花':'印花'} value={selected.some(step=>step.craftKind===kind)} isDisabled={disabled}
        onChange={checked=>write(checked?[...selected,{craftKind:kind,sequence:selected.length+1}]:selected.filter(step=>step.craftKind!==kind))}/>
      </div>)}
     </div>
    </div>
    {(canChooseSpecial||withSpecial)&&<div className="development-creation-craft-row">
     <span id={specialLabel}>特殊工艺</span>
     <div role="group" aria-labelledby={specialLabel} className="development-craft-pair">
      <Button type="button" label="无" variant={withSpecial?'secondary':'primary'} size="sm" aria-pressed={!withSpecial} onClick={()=>onSpecial(false)}/>
      <Button id="development-craft-special" type="button" label="有" variant={withSpecial?'primary':'secondary'} size="sm" aria-pressed={withSpecial}
       isDisabled={!canChooseSpecial&&!withSpecial} onClick={()=>onSpecial(true)}/>
     </div>
    </div>}
    {withSpecial&&<div className="development-creation-craft-row">
     <div className="development-craft-library-row" data-split={specials.length>0&&canChooseSpecial}>
      {canChooseSpecial&&<Selector id="development-craft-library" label="选择具体特殊工艺" isLabelHidden controlClassName="development-craft-selector" size="sm" placeholder={specialItems.length?"选择具体工艺":"没有其它可选工艺"} value="" isDisabled={disabled||specialItems.length===0}
       options={specialItems.map(item=>({value:item.id,label:item.definition.name}))} onChange={id=>{
        const item=specialItems.find(current=>current.id===id);
        if(item)write([...selected,{craftKind:'special',sequence:selected.length+1,specialCraft:item}]);
       }}/>}
      {specials.length>0&&<div className="development-craft-selected-specials">
       {specials.map(item=><div className="development-craft-selected-chip" key={craftStepIdentity(item)}>
        <span>{craftStepLabel(item)}</span>
        <DevelopmentEntryAction type="button" disabled={disabled} aria-label={`移除${craftStepLabel(item)}`}
         onClick={()=>write(selected.filter(step=>craftStepIdentity(step)!==craftStepIdentity(item)))}>移除</DevelopmentEntryAction>
       </div>)}
      </div>}
     </div>
    </div>}
    {error&&libraryEnabled&&<p role="alert" className="development-craft-message">工艺库读取失败，原选择已保留：{error}</p>}
    {orderMode==='explicit'&&selected.length>=2&&<div className="development-creation-craft-order" aria-label="工艺顺序" role="group">
     <strong><DevelopmentRequiredLabel label="工艺顺序"/></strong>
     <div className="development-creation-craft-stations" data-pair={selected.length===2}>
      {selected.map((_,index)=><div className="development-creation-craft-station" key={index}>
       <Selector label={`第 ${index+1} 站工艺`} controlClassName="development-craft-selector" size="sm"
        renderValue={option=><span className="development-craft-option-label">{option.label}</span>} placeholder="请选择" isRequired value={choices[index]??''}
        options={selected.map(item=>({value:craftStepIdentity(item),label:craftStepLabel(item)}))}
        isDisabled={disabled} onChange={id=>chooseStation(index,id)}/>
       {index<selected.length-1&&<span className="development-creation-craft-arrow" aria-hidden="true">→</span>}
      </div>)}
     </div>
     {!orderConfirmed&&<small>请按实际加工顺序选择每一站。</small>}
    </div>}
    {orderMode==='legacy'&&selected.length===2&&!specials.length&&<div className="development-creation-craft-row">
     <span>工艺顺序</span><Selector label="工艺先后顺序" isLabelHidden size="sm" controlClassName="development-craft-selector" placeholder="请选择实际顺序"
      value={steps?.length===2?steps[0]!.craftKind:''} isDisabled={disabled}
      options={[{value:'embroidery',label:'绣花 → 印花'},{value:'printing',label:'印花 → 绣花'}]}
      onChange={first=>write([...selected].sort((a,b)=>a.craftKind===first?-1:b.craftKind===first?1:0))}/>
    </div>}
    {orderMode==='legacy'&&specials.length>0&&<ol className="development-legacy-craft-stations" aria-label="工艺实际顺序">
     {selected.map((step,index)=><li key={craftStepIdentity(step)}><span>{craftStepLabel(step)}</span>
      {([-1,1] as const).map(offset=><DevelopmentEntryAction key={offset} type="button" disabled={disabled||!selected[index+offset]}
       aria-label={craftStepLabel(step)+(offset<0?'前移':'后移')} onClick={()=>{
        const next=[...selected],other=next[index+offset];if(!other)return;
        next[index+offset]=step;next[index]=other;write(next);
       }}>{offset<0?'前移':'后移'}</DevelopmentEntryAction>)}
     </li>)}
    </ol>}
   </>}
   {message&&<p className="development-craft-message" id={hint}>{message}</p>}
  </div>
 </fieldset>;
}
