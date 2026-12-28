import { useState, type ReactNode } from 'react';
import { Button } from '@dx-rework/ui';
import type { InstructionDocument as Doc } from '@dx-rework/contracts/production-instruction';

export type GridCell={label:string;value:string;source?:string|undefined;write?:(draft:Doc,value:string)=>void;long?:boolean};
export type Edit=(apply:(draft:Doc)=>void)=>void;

export function Field({cell,edit,disabled}:{cell:GridCell;edit:Edit;disabled:boolean}){
 const {label,value,write,source}=cell;
 const props={'aria-label':label,value,disabled,onChange:(e:{target:{value:string}})=>write&&edit(draft=>write(draft,e.target.value))};
 if(!write)return <output aria-label={label}>{value||'—'}</output>;
 return <>{cell.long?<textarea rows={3} {...props}/>:<input {...props}/>}
  {source!==undefined&&value!==source&&<button type="button" className="factory-restore" disabled={disabled} title={'恢复系统值 '+(source||'空白')} onClick={()=>edit(draft=>write(draft,source))}>已改 · 恢复 {source||'空白'}</button>}</>;
}

type Row={id:string;cells:GridCell[];prefix?:ReactNode;actions?:ReactNode};
export function Grid({rows,headers,edit,disabled,prefix}:{rows:Row[];headers:string[];edit:Edit;disabled:boolean;prefix?:string}){
 const [message,setMessage]=useState('');
 const apply=(i:number,j:number,values:string[][])=>{
  const writes:Array<(draft:Doc)=>void>=[];
  for(const [r,line] of values.entries())for(const [c,value] of line.entries()){
   const target=rows[i+r]?.cells[j+c];
   const write=target?.write;
   if(!write||(!target?.long&&value.length>200)||value.length>5000){
    setMessage('没填进去。请检查粘贴范围、只读格和内容长度。');return;
   }
   writes.push(draft=>write(draft,value));
  }
  edit(draft=>writes.forEach(write=>write(draft)));
  setMessage('已填入 '+writes.length+' 格');
 };
 return <div className="factory-scroll">{message&&<p role="status">{message}</p>}
  <table><thead><tr>{prefix&&<th>{prefix}</th>}{headers.map((name,index)=><th key={index}>{name}</th>)}<th>操作</th></tr></thead>
   <tbody>{rows.map((row,i)=><tr key={row.id}>{prefix&&<td>{row.prefix}</td>}{row.cells.map((cell,j)=>
    <td key={j} data-grid={i+'-'+j} className={!cell.write?'factory-auto':!cell.value?'factory-empty':''}
     onPaste={event=>{
      if(disabled||!cell.write)return;
      const data=event.clipboardData.getData('text/plain').replace(/\r\n?/g,'\n').replace(/\n$/,'');
      if(!data.includes('\t')&&(!data.includes('\n')||cell.long))return;
      event.preventDefault();apply(i,j,data.split('\n').map(line=>line.split('\t')));
     }}
     onKeyDown={event=>{
      if(disabled||event.target instanceof HTMLButtonElement)return;
      if(event.ctrlKey&&event.key.toLowerCase()==='d'&&cell.write&&i+1<rows.length){
       event.preventDefault();apply(i+1,j,rows.slice(i+1).map(()=>[cell.value]));return;
      }
      if(event.target instanceof HTMLTextAreaElement&&!event.altKey)return;
      const offset:Record<string,readonly [number,number]>={Enter:[1,0],ArrowUp:[-1,0],ArrowDown:[1,0],ArrowRight:[0,1],ArrowLeft:[0,-1]};
      const step=offset[event.key];if(!step)return;
      if(event.target instanceof HTMLInputElement&&!event.altKey&&
        ((event.key==='ArrowLeft'&&event.target.selectionStart!==0)||(event.key==='ArrowRight'&&event.target.selectionEnd!==cell.value.length)))return;
      event.preventDefault();
      const next=event.currentTarget.closest('table')?.querySelector<HTMLElement>('[data-grid="'+(i+step[0])+'-'+(j+step[1])+'"] :is(input,textarea)');
      next?.focus();
     }}>
     <Field cell={cell} edit={edit} disabled={disabled}/>
    </td>)}<td>{row.actions}</td></tr>)}</tbody>
  </table>
 </div>;
}

type Picture=Doc['images'][number];
export type Target={position:string;kind:Picture['kind'];replace?:string|undefined};
export function positionImages(images:Doc['images'],position:string){
 return images.filter(image=>image.placements?.includes(position)||(!image.proofOnly&&!image.placementOnly&&!image.placements&&position==='front'&&image.kind==='款图'));
}
export function prunePositions(doc:Doc):Doc {
 const rows=new Set([...doc.fabrics.map(r=>'fabric:'+r.id),...doc.accessories.map(r=>'accessory:'+r.id)]);
 const images=doc.images.flatMap(image=>{
  if(!image.placements)return [image];
  const placements=image.placements.filter(slot=>!slot.includes(':')||rows.has(slot.split(':').slice(0,2).join(':')));
  if(placements.length===image.placements.length)return [image];
  return !placements.length&&(image.proofOnly||image.placementOnly)?[]:[{...image,placements}];
 });
 return {...doc,images};
}
export function setPosition(images:Doc['images'],target:Target,id?:string):Doc['images']{
 return images.flatMap(image=>{
  const positions=new Set(image.placements??(!image.proofOnly&&!image.placementOnly&&image.kind==='款图'?['front']:[]));
  if(image.attachmentId===id)positions.add(target.position);
  else if(image.attachmentId===target.replace)positions.delete(target.position);
  else return [image];
  if(!positions.size&&(image.proofOnly||image.placementOnly))return [];
  return [{...image,placements:[...positions]}];
 });
}

export type PictureProps={doc:Doc;edit:Edit;disabled:boolean;readonly:boolean;url:(id:string)=>string;upload:(files:File[],target:Target)=>void};
export function Pictures({doc,edit,disabled,readonly,url,upload,position,label,kind='其它工艺'}:PictureProps&TargetProps){
 const images=positionImages(doc.images,position);
 const pick=(files:FileList|null,replace?:string)=>{
  if(disabled||readonly||!files?.length)return;
  upload(Array.from(files),{position,kind,replace});
 };
 const picker=(replace?:string)=><label className="factory-picker">{replace?'替换':'＋ 图片'}
  <input type="file" aria-label={(replace?'替换':'上传')+label} multiple={!replace} disabled={disabled} accept="image/jpeg,image/png,image/webp" onChange={e=>{pick(e.target.files,replace);e.target.value='';}}/></label>;
 return <div className="factory-pictures" aria-label={label} tabIndex={readonly?-1:0}
  onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();pick(e.dataTransfer.files);}}
  onPaste={e=>{if(e.clipboardData.files.length){e.preventDefault();pick(e.clipboardData.files);}}}>
  {images.map(image=><div key={image.attachmentId}>
   <a href={url(image.attachmentId)} target="_blank" rel="noreferrer"><img src={url(image.attachmentId)} alt={label}/></a>{image.proofOnly&&<small>旧核对图 · 正式打印不含</small>}
   {!readonly&&<div>{picker(image.attachmentId)}<button type="button" disabled={disabled} onClick={()=>edit(draft=>{draft.images=setPosition(draft.images,{position,kind,replace:image.attachmentId});})}>移除</button></div>}
  </div>)}
  {!readonly&&<div>{picker()}{doc.images.length>0&&<select aria-label={'选用已有'+label} disabled={disabled} value="" onChange={e=>{const id=e.target.value;if(id)edit(draft=>{draft.images=setPosition(draft.images,{position,kind},id);});}}>
   <option value="">已有图</option>{doc.images.map((image,i)=><option key={image.attachmentId} value={image.attachmentId} disabled={images.includes(image)}>{i+1} · {image.kind} {image.description.slice(0,24)}</option>)}
  </select>}</div>}
 </div>;
}
type TargetProps={position:string;label:string;kind?:Picture['kind']|undefined};
export function RowButtons({index,count,disabled,move,remove}:{index:number;count:number;disabled:boolean;move:(by:number)=>void;remove:(()=>void)|undefined}){
 return <div className="factory-actions">
  <button type="button" disabled={disabled||!index} aria-label="上移" onClick={()=>move(-1)}>↑</button>
  <button type="button" disabled={disabled||index+1===count} aria-label="下移" onClick={()=>move(1)}>↓</button>
  {remove&&<Button type="button" variant="secondary" disabled={disabled} onClick={remove}>删除</Button>}
 </div>;
}
