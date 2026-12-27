import {FactoryAnnexTable} from './factory-annex.js';
import {useState} from 'react';
import {Button} from '@dx-rework/ui';
import type {InstructionDocument as Doc,InstructionSheet} from '@dx-rework/contracts/production-instruction';
import {instructionAccessoryLabels,instructionLabels} from './production-instruction-validation.js';
import {createClientRequestId} from './client-request-id.js';
import {Grid,Field,RowButtons,Pictures,type PictureProps,type GridCell,type Target} from './factory-instruction-grid.js';
import {FactoryPreview} from './factory-instruction-preview.js';
import './factory-instruction-editor.css';

export const tabs=['客人面单','主单','辅料','尺寸','印花','面料','订购辅料','烫唛','洗水唛吊牌','工艺路线与工厂'] as const;
type Rows='fabrics'|'accessories'|'measurements';
type Note=keyof NonNullable<Doc['factoryNotes']>;
type Props=Omit<PictureProps,'edit'>&{sheet:InstructionSheet;change:(next:Doc)=>void};
const accessoryKeys=Object.keys(instructionAccessoryLabels) as Array<keyof typeof instructionAccessoryLabels>;
const noteLabels={craftNote:'工艺评语',sizeNote:'尺寸评语',accessoryNote:'辅料评语',heat:'烫唛规格与位置',print:'印花说明',wash:'洗水唛',tag:'吊牌',packing:'包装说明'};

export function FactoryEditor({sheet,doc,change,readonly,disabled,url,upload}:Props){
 const [tab,show]=useState<typeof tabs[number]>('主单');
 const [undo,setUndo]=useState<{key:Rows;index:number;row:Doc[Rows][number];images:Doc['images']}>();
 const [preview,setPreview]=useState(false);
 const {order,factorySource:source,productionFieldsLocked:locked}=sheet;
 const sizeLocked=locked&&!sheet.legacyManualSizes;
 const edit:PictureProps['edit']=apply=>{
  if(disabled||readonly)return;
  const draft=structuredClone(doc);apply(draft);change(draft);
 };
 const grid={edit,disabled:disabled||readonly};
 const pictures=(position:string,label:string,kind?:Target['kind'])=>
  <Pictures {...grid} doc={doc} readonly={readonly} url={url} upload={upload} position={position} label={label} kind={kind}/>;
 const field=(key:'styleName'|'category'|'season'|'fabricType'|'composition'|'patternMaker'|'remarks'|'process'|'comments'|'sewingRequirements'|'shipSample',long=false)=>
  <label key={key}>{instructionLabels[key]}
   <Field {...grid} cell={{value:doc[key],label:instructionLabels[key],long,source:key==='composition'||key==='comments'||key==='process'?source?.[key]:undefined,...(locked&&(key==='composition'||key==='process'||(!sheet.sourceRound||doc.fabrics.some(row=>row.fabricType))&&key==='fabricType')?{}:{write:(draft:Doc,v:string)=>{draft[key]=v;}})}}/>
  </label>;
 const note=(key:Note,kind?:Target['kind'])=><section key={key} className="factory-note"><h4>{noteLabels[key]}</h4>
  <Field {...grid} cell={{value:doc.factoryNotes?.[key]??'',label:noteLabels[key],long:true,write:(draft,v)=>{(draft.factoryNotes??={})[key]=v;}}}/>
  {pictures(key,noteLabels[key],kind)}
 </section>;
 const actions=(key:Rows,index:number)=>!readonly&&<RowButtons index={index} count={doc[key].length} disabled={disabled}
  move={by=>edit(draft=>{
   const rows:Array<Doc[Rows][number]>=draft[key];
   const [row]=rows.splice(index,1);if(row)rows.splice(index+by,0,row);
  })} remove={(key==='measurements'?sizeLocked:locked)?undefined:()=>edit(draft=>{
   const [row]=draft[key].splice(index,1);if(row)setUndo({key,index,row,images:draft.images.filter(img=>img.placements?.some(slot=>slot.split(':')[1]===row.id))});
  })}/>;
 const sizes=[...new Set(order.lines.flatMap(line=>line.sizes.map(s=>s.size)))];
 const pending=doc.accessories.filter(row=>row.group==='待分类').length;
 const unmapped=doc.fabrics.filter(row=>order.lines.some(line=>!row.colors[line.lineId])).length;
 const technical=sheet.technicalSizeTable;
 const dimensions=technical&&technical.unit===doc.unit;
 const internal=tab==='工艺路线与工厂';
 const total=order.lines.flatMap(line=>line.sizes).reduce((sum,size)=>sum+size.quantity,0);
 return <div className="factory-book">
  <div className="factory-heading"><strong>大货制单</strong><span>{sheet.isPublishedSnapshot?'已发布':'草稿'} V{sheet.version}</span>
   <small>{order.designStyleNo} / {doc.styleName||'—'}</small>
  </div>
  <nav aria-label="工厂制单目录">{tabs.map(name=><button type="button" key={name} aria-pressed={name===tab} onClick={()=>show(name)}>
   {name==='工艺路线与工厂'&&<small aria-hidden="true">附表</small>}{name}{name==='辅料'&&pending>0?' · '+pending:name==='面料'&&unmapped>0?' · '+unmapped:''}
  </button>)}</nav>
  <section className="factory-page" aria-label={'大货工艺单 '+tab}>
  <div className="factory-page-title"><h3>{internal?tab:'大货工艺单 · '+tab}</h3>
   <Button type="button" variant="primary" onClick={()=>setPreview(true)}>
    <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><path d="M6 9V3h12v6M6 17H3V9h18v8h-3M6 14h12v7H6zM17 11h1"/></svg>
    {sheet.factoryWorkbook?'打印本表 / 保存 PDF':'A4 核对稿'}
   </Button>
  </div>
  <div className="factory-band"><span>款号 <b>{order.designStyleNo}</b></span><span>客户 <b>{order.customerCode}</b></span>
   <span>款名 <b>{doc.styleName||'—'}</b></span><span>跟单 <b>{(internal?sheet.factoryAnnex?.merchandiser:sheet.merchandiserName)||'—'}</b></span>
   <span>订单合计 <b>{order.lines.length} PO · {total} 件</b></span>
  </div>
  {!internal&&<p className="factory-grid-help">灰底取自系统 · 黄色待核对 · {readonly?'只读':'可粘贴表格 · Ctrl+D 向下填充 · 图片可拖入或粘贴'}。新图随对应表打印，旧核对图除外。正式款图从原制单上传。</p>}
  {undo&&!readonly&&<div role="status">已删除 {undo.row.name||'明细'} <Button disabled={disabled||doc[undo.key].length>=(undo.key==='accessories'?400:200)} type="button" onClick={()=>edit(draft=>{
   const rows:Array<Doc[Rows][number]>=draft[undo.key];
   if(!rows.some(row=>row.id===undo.row.id))rows.splice(undo.index,0,undo.row);
   for(const image of undo.images){
    const existing=draft.images.find(img=>img.attachmentId===image.attachmentId);
    const positions=image.placements!.filter(slot=>slot.split(':')[1]===undo.row.id);
    if(existing)existing.placements=[...new Set([...(existing.placements??[]),...positions])];
    else draft.images.push({...image,placements:positions});
   }
   setUndo(undefined);
  })}>撤销删除</Button></div>}
  {locked&&!readonly&&!internal&&<p>工艺、用料和技术尺寸取自原单。可调整行序、补说明和图片。</p>}
  {internal&&<FactoryAnnexTable sheet={{...sheet,document:doc}} editor/>}
  {tab==='客人面单'&&<>{note('craftNote')}{note('sizeNote')}{note('accessoryNote')}</>}
  {tab==='主单'&&<>
   <div className="factory-fields">
    {field('styleName')}{field('category')}{field('season')}{field('patternMaker')}
    <label>制单日期<input type="date" disabled={grid.disabled} value={doc.date??''} onChange={e=>edit(draft=>{draft.date=e.target.value||null;})}/></label>
    <span className="dx-doc-readonly">{readonly?doc.preshrink:'需要预缩'}</span>
    {field('fabricType')}{field('composition')}{field('process')}
   </div>
   <div className="factory-scroll"><table className="factory-order"><thead><tr>{['PO','款号','颜色','工厂交期',...sizes,'合计'].map((v,i)=><th key={i}>{v}</th>)}</tr></thead>
    <tbody>{order.lines.map(line=><tr key={line.lineId}><td>{line.poNumber||'—'}</td><td>{line.formalStyleNo||line.temporaryStyleNo||'—'}</td><td>{line.color} {line.colorForeign}</td><td>{line.factoryDeliveryDate||'—'}</td>
     {sizes.map(size=><td key={size}>{line.sizes.find(s=>s.size===size)?.quantity??0}</td>)}<td>{line.sizes.reduce((sum,s)=>sum+s.quantity,0)}</td></tr>)}
     <tr><th colSpan={4}>合计</th>{sizes.map(size=><th key={size}>{order.lines.reduce((sum,l)=>sum+(l.sizes.find(s=>s.size===size)?.quantity??0),0)}</th>)}<th>{order.lines.flatMap(l=>l.sizes).reduce((sum,s)=>sum+s.quantity,0)}</th></tr>
    </tbody></table></div>
   <div className="factory-fields">{(['正面','背面','细节'] as const).map((label,i)=><div key={label}>{label}{pictures(['front','back','detail'][i]!,label,i===2?'其它工艺':'款图')}</div>)}</div>
   {field('comments',true)}{field('sewingRequirements',true)}{field('shipSample',true)}{field('remarks',true)}
  </>}
  {(tab==='辅料'||tab==='订购辅料')&&<>
   {tab==='订购辅料'&&<p>沿用辅料清单。采购号、损耗、订量与价格待确认，暂不计算。</p>}
   {pending>0&&<p className="factory-empty">{pending} 项待分类，请在第一列选择车缝或包装。</p>}
   <Grid {...grid} prefix="分类 / 图片" headers={Object.values(instructionAccessoryLabels)} rows={doc.accessories.map((row,i)=>{
    const seed=source?.accessories.find(item=>item.id===row.id);
    return {id:row.id,prefix:<><select aria-label={'分类 '+(i+1)} value={row.group} disabled={grid.disabled||locked&&!sheet.sourceRound} onChange={e=>edit(draft=>{draft.accessories[i]!.group=e.target.value as typeof row.group;})}>
     <option disabled>待分类</option><option>车缝</option><option>包装</option></select>{pictures('accessory:'+row.id,'辅料图 '+(i+1),row.group==='包装'?'包装辅料':'其它工艺')}</>,
     cells:accessoryKeys.map((key):GridCell=>({label:instructionAccessoryLabels[key]+' '+(i+1),value:row[key],source:seed?.[key],
      ...(locked&&key!=='remarks'||key==='consumption'&&row.patternRevision!==undefined?{}:{write:(draft:Doc,v:string)=>{draft.accessories[i]![key]=v;}})})),actions:actions('accessories',i)};
   })}/>
   {!readonly&&!locked&&(['车缝','包装'] as const).map(group=><Button key={group} type="button" disabled={disabled||doc.accessories.length>=400} onClick={()=>edit(draft=>draft.accessories.push({id:createClientRequestId(),group,name:'',garmentColors:'',materialColor:'',category:'',part:'',specification:'',consumption:'',remarks:''}))}>新增{group}辅料</Button>)}
   {note('packing','包装辅料')}
  </>}
  {tab==='面料'&&<>
   {unmapped>0&&!locked&&<p className="factory-empty">{unmapped} 行有未配色的款色。请按 PO 核对，通用色可从对应格应用到全部颜色。</p>}
   <Grid {...grid} headers={['面料','部位','规格 / 备注']} rows={doc.fabrics.map((row,i)=>({
    id:row.id,cells:(['name','part','remarks'] as const).map((key,j)=>({label:['面料','部位','规格'][j]+' '+(i+1),value:row[key],source:source?.fabrics.find(r=>r.id===row.id)?.[key],...(locked&&(key!=='remarks'||!sheet.sourceRound)?{}:{write:(draft:Doc,v:string)=>{draft.fabrics[i]![key]=v;}})})),actions:actions('fabrics',i)
   }))}/>
   {!readonly&&!locked&&<Button type="button" disabled={disabled||doc.fabrics.length>=200} onClick={()=>edit(draft=>draft.fabrics.push({id:createClientRequestId(),name:'',part:'',colors:{},remarks:''}))}>新增面料</Button>}
   {doc.fabrics.map((row,i)=><section key={row.id}><h4>{row.name||'面料 '+(i+1)}{row.fabricType?' · '+row.fabricType:''} · 配色{row.sourceColor?' · 原物料色 '+row.sourceColor:''}</h4>
    {pictures('fabric:'+row.id,'布样 '+(i+1))}
    <Grid {...grid} prefix="PO / 成衣颜色" headers={['面料颜色']} rows={order.lines.map((line,j)=>({
     id:line.lineId,prefix:<>{line.poNumber||'—'} / {line.color}{pictures('fabric:'+row.id+':'+line.lineId,'色样 '+(i+1)+'-'+(j+1))}</>,
     cells:[{label:'面料颜色 '+(i+1)+'-'+(j+1),value:row.colors[line.lineId]??'',source:source?.fabrics.find(r=>r.id===row.id)?.colors[line.lineId]??(row.sourceColor?'':undefined),
      ...(locked?{}:{write:(draft:Doc,v:string)=>{draft.fabrics[i]!.colors[line.lineId]=v;}})}],
     actions:!readonly&&!locked&&<Button type="button" variant="secondary" disabled={disabled||!row.colors[line.lineId]} onClick={()=>edit(draft=>{for(const l of order.lines)draft.fabrics[i]!.colors[l.lineId]=row.colors[line.lineId]!;})}>应用到全部颜色</Button>
    }))}/>
   </section>)}
  </>}
  {tab==='尺寸'&&<>
   <h4>大货齐码尺寸表 · {doc.unit==='inch'?'英寸':'厘米'}</h4>
   <Grid {...grid} headers={['部位','公差','量法',...doc.sizes]} rows={doc.measurements.map((row,i)=>{
    const adopted=dimensions&&technical.measurements.some(item=>item.name===row.name&&technical.sizes.every((size,j)=>row.values[doc.sizes.indexOf(size)]===item.values[j]));
    return {id:row.id,cells:[...(['name','tolerance','method'] as const).map((key,j)=>({label:['部位','公差','量法'][j]+' '+(i+1),value:row[key],...(sizeLocked||adopted&&key==='name'?{}:{write:(draft:Doc,v:string)=>{draft.measurements[i]![key]=v;}})})),
     ...doc.sizes.map((size,j)=>({label:size+' '+(i+1),value:row.values[j]??'',...(sizeLocked||adopted&&technical.sizes.includes(size)?{}:{write:(draft:Doc,v:string)=>{draft.measurements[i]!.values[j]=v;}})}))],actions:!sizeLocked&&adopted?'技术表':actions('measurements',i)};
   })}/>
   {!readonly&&!sizeLocked&&<Button type="button" disabled={disabled||doc.measurements.length>=200} onClick={()=>edit(draft=>draft.measurements.push({id:createClientRequestId(),name:'',method:'',tolerance:'',values:doc.sizes.map(()=>'')}))}>新增尺寸部位</Button>}
   {pictures('size','量法图')}
  </>}
  {tab==='印花'&&note('print')}
  {tab==='烫唛'&&note('heat','主唛')}
  {tab==='洗水唛吊牌'&&<>{note('wash','洗水唛')}{note('tag','吊牌')}{note('packing','包装辅料')}</>}
  </section>
  {preview&&<FactoryPreview sheet={{...sheet,document:doc}} url={url} close={()=>setPreview(false)} initial={tab} official={!!sheet.factoryWorkbook} current/>}
 </div>;
}
