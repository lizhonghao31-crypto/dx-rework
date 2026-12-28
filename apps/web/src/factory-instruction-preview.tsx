import {useEffect,useRef,useState,type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {Button} from '@dx-rework/ui';
import type {InstructionSheet} from '@dx-rework/contracts/production-instruction';
import {FactoryReader} from './factory-preview-reader.js';
import './factory-reader.css';
import {FactoryAnnexTable} from './factory-annex.js';
import {positionImages} from './factory-instruction-grid.js';
import paper from './factory-instruction-preview.css?inline';

type Props={sheet:InstructionSheet;url:(id:string)=>string;close:()=>void;initial:string;official?:boolean;current?:boolean};
const chunks=<T,>(items:readonly T[],n:number)=>Array.from({length:Math.max(1,Math.ceil(items.length/n))},(_,i)=>items.slice(i*n,i*n+n));
const annex='工艺路线与工厂';
const entire='对外整套';
const namesOfSheets=['客人面单','主单','辅料','尺寸','印花','面料','订购辅料','烫唛','洗水唛吊牌'];
export function FactorySheets({sheet,url,official,selection=entire}:Pick<Props,'sheet'|'url'|'official'>&{selection?:string}){
 const {order,document:documentData}=sheet;
 const d=official?{...documentData,images:documentData.images.filter(i=>!i.proofOnly)}:documentData;
 const applies=(id:string,lineId:string)=>sheet.fabricLineIds?.[id]?.includes(lineId)??true;
 const notes=d.factoryNotes;
 const names=[...new Set(order.lines.flatMap(line=>line.sizes.map(s=>s.size)))];
 const pieces=order.lines.flatMap(line=>line.sizes).reduce((sum,s)=>sum+s.quantity,0);
 const pictures=(position:string,label:string)=><div className="pictures">{positionImages(d.images,position).map(image=><figure key={image.attachmentId}><img src={url(image.attachmentId)} alt={label}/><figcaption>{label} {image.description}</figcaption></figure>)}</div>;
 const page=(name:string,content:ReactNode,serial=0)=>selection!==entire&&name!==selection?null:<section key={name+serial} data-name={name}>
  <header><strong>达兴 大 货 工 艺 单 { name }</strong><small>{official?'已发布':'核对稿 · 不用于生产'} v{sheet.version} · {sheet.printedBy}</small></header>
  <div className="band"><b>款号 {order.designStyleNo}</b><span>客户 {order.customerCode}</span><span>跟单 {(sheet.factoryAnnex?sheet.factoryAnnex.merchandiser:sheet.merchandiserName)||'—'}</span><span>整单 {pieces} 件</span></div>
  {content}</section>;
 const note=(title:string,value?:string,position?:string)=><div className="note"><h3>{title}</h3><p>{value||'—'}</p>{position&&pictures(position,title)}</div>;
 const main=chunks(order.lines,3).flatMap(lines=>chunks(names,10).map(columns=>({lines,columns})));
 const measurements=chunks(d.measurements,18).flatMap(rows=>chunks(d.sizes,10).map((columns,i)=>({rows,columns,offset:i*10})));
 const accessories=(name:string)=>page(name,<>
  <p>PO {[...new Set(order.lines.map(line=>line.poNumber||'—'))].join(' / ')}</p>
  {name==='订购辅料'&&<p>订量、单价及损耗待确认</p>}
  {(['车缝','包装','待分类'] as const).map(group=>{
   const rows=d.accessories.filter(r=>r.group===group);
   return rows.length>0&&<table key={group}><thead><tr><th colSpan={8}>{group}辅料区</th></tr>
    <tr>{['名称','辅料图片','成衣颜色','物料颜色','规格','单件用量','位置','备注'].map(v=><th key={v}>{v}</th>)}</tr></thead>
    <tbody>{rows.map(row=><tr key={row.id}><td>{row.name}<br/>{row.category}</td><td>{pictures('accessory:'+row.id,row.name)}</td><td>{row.garmentColors}</td><td>{row.materialColor}</td><td>{row.specification}</td><td>{row.consumption}</td><td>{row.part}</td><td>{row.remarks}</td></tr>)}</tbody></table>;
  })}
  {note('包装说明',notes?.packing,'packing')}
 </>);
 if(selection===annex)return page(annex,<FactoryAnnexTable sheet={sheet}/>);
 // A cleared slot removes a layout choice, not the original style photo.
 // Without explicit placements positionImages already uses the front slot.
 const unplaced=d.images.filter(image=>{
  if(image.proofOnly||image.placementOnly)return false;
  if(image.kind!=='款图')return !image.placements?.length;
  if(!image.placements)return false;
  return !image.placements.some(slot=>{
   const [kind,rowId,lineId]=slot.split(':');
   if(kind==='accessory')return !lineId&&d.accessories.some(row=>row.id===rowId);
   if(kind==='fabric')return d.fabrics.some(row=>row.id===rowId&&order.lines.some(line=>(!lineId||line.lineId===lineId)&&applies(row.id,line.lineId)));
   return true;
  });
 });
 return <>
  {page('客人面单',<>{note('工艺评语',notes?.craftNote,'craftNote')}{note('尺寸评语',notes?.sizeNote,'sizeNote')}{note('辅料评语',notes?.accessoryNote,'accessoryNote')}</>)}
  {main.map(({lines,columns},i)=>page('主单',<>
   <div className="band"><span>品名 {d.styleName}</span><span>类型 {d.category}</span><span>季节 {d.season}</span><span>制单 {d.date}</span></div>
   <div className="band"><span>加工工序 {d.process}</span><span>纸样师 {d.patternMaker}</span><span>预缩 {d.preshrink}</span><span>{d.fabricType} {d.composition}</span></div>
   <div className="main"><div><p>{d.fabrics.filter(r=>lines.some(l=>applies(r.id,l.lineId))).map(r=>r.name+' '+r.part).join(' / ')}</p>
    <table><thead><tr><th style={{width:'27%'}}>PO / 款号 / 颜色</th>{columns.map(v=><th key={v}>{v}</th>)}<th>小计</th></tr></thead>
     <tbody>{lines.map(line=><tr key={line.lineId}><td>{line.poNumber||'—'} / {line.formalStyleNo||line.temporaryStyleNo||'—'}<br/>{line.color} {line.colorForeign}
      <br/>工厂交期 {line.factoryDeliveryDate||'—'}</td>
      {columns.map(v=><td key={v}>{line.sizes.find(s=>s.size===v)?.quantity??0}</td>)}
      <td>{line.sizes.reduce((n,s)=>n+(columns.includes(s.size)?s.quantity:0),0)}</td></tr>)}
      <tr><th>本页合计</th>{columns.map(v=><th key={v}>{lines.reduce((n,line)=>n+(line.sizes.find(s=>s.size===v)?.quantity??0),0)}</th>)}
       <th>{lines.flatMap(l=>l.sizes).reduce((n,s)=>n+(columns.includes(s.size)?s.quantity:0),0)}</th></tr>
     </tbody></table>
    {note('评语',d.comments)}{note('船样要求',d.shipSample)}
   </div><aside>{pictures('front','正面')}{pictures('back','背面')}{pictures('detail','细节')}</aside></div>
   <p>二次工艺 {d.secondaryCraft}</p>
   {i===0&&unplaced.length>0&&<div className="pictures">{unplaced.map(image=><figure key={image.attachmentId}><img src={url(image.attachmentId)} alt={image.kind}/><figcaption>{image.kind} {image.description}</figcaption></figure>)}</div>}
   {note('车缝基本要求',d.sewingRequirements)}{note('备注',d.remarks)}
  </>,i))}
  {accessories('辅料')}
  {measurements.map(({rows,columns,offset},i)=>page('尺寸',<>
   <h3>大货齐码尺寸表 单位 {d.unit==='cm'?'厘米':'英寸'}</h3>
   <table><thead><tr><th>部位</th><th>公差</th><th>量法</th>{columns.map(v=><th key={v}>{v}</th>)}</tr></thead>
    <tbody>{rows.map(row=><tr key={row.id}><td>{row.name}</td><td>{row.tolerance}</td><td>{row.method}</td>{columns.map((v,j)=><td key={v}>{row.values[offset+j]}</td>)}</tr>)}</tbody></table>{!i&&pictures('size','量法')}
  </>,i))}
  {(notes?.print||positionImages(d.images,'print').length>0)&&page('印花',note('印花说明',notes?.print,'print'))}
  {page('面料',<table><thead><tr>{['面料','部位','PO','成衣颜色','面料颜色','布样','规格 / 备注'].map(v=><th key={v}>{v}</th>)}</tr></thead>
   <tbody>{d.fabrics.flatMap(row=>order.lines.filter(line=>applies(row.id,line.lineId)).map((line,j)=><tr key={row.id+line.lineId}><td>{row.name}{row.fabricType?' · '+row.fabricType:''}</td><td>{row.part}</td><td>{line.poNumber}</td><td>{line.color}</td><td>{row.colors[line.lineId]||'—'}</td><td>{!j&&pictures('fabric:'+row.id,'布样')}{pictures('fabric:'+row.id+':'+line.lineId,'色样')}</td><td>{row.remarks}</td></tr>))}</tbody></table>)}
  {accessories('订购辅料')}
  {page('烫唛',note('烫唛规格与位置',notes?.heat,'heat'))}
  {page('洗水唛吊牌',<>{note('洗水唛',notes?.wash,'wash')}{note('吊牌',notes?.tag,'tag')}{note('包装说明',notes?.packing,'packing')}</>)}
 </>;
}

// Ctrl+P and the dialog render the same frozen sheets. No internal appendix
// is mounted in the default print document.
export function PublishedWorkbook({sheet,url}:Pick<Props,'sheet'|'url'>){
 return <article className="instruction-editor instruction-paper factory-output">
  <style media="print">{`@page {size:A4 landscape;margin:10mm} @scope (.factory-output) {${paper}}`}</style>
  <FactorySheets sheet={sheet} url={url} official/>
 </article>;
}
export function FactoryPreview({sheet,url,close,initial,official=false,current}:Props){
 const dialog=useRef<HTMLDialogElement>(null);
 const [frame,setFrame]=useState<HTMLIFrameElement|null>(null);
 const [warning,warn]=useState('');
 const printContent=!!sheet.document.factoryNotes?.print||positionImages(sheet.document.images,'print').some(i=>!official||!i.proofOnly);
 const choices=namesOfSheets.filter(name=>name!=='印花'||printContent);
 if(sheet.factoryAnnex)choices.push(annex);
 const [selected,select]=useState(current&&choices.includes(initial)&&(official||initial===annex)?initial:entire);
 useEffect(()=>{dialog.current?.showModal();},[]);
 useEffect(()=>{
  const doc=frame?.contentDocument;
  const target=Array.from(doc?.querySelectorAll('section[data-name]')??[]).find(s=>s.getAttribute('data-name')===(selected===entire?initial:selected));
  target?.scrollIntoView();
  if(doc&&!target&&initial==='印花'&&selected===entire)warn('空白印花页不参与打印。');
 },[frame,initial,selected]);
 const print=()=>{
  const doc=frame?.contentDocument;
  if(!doc?.querySelector('section[data-name]'))return;
  if(Array.from(doc.images).some(image=>!image.complete||!image.naturalWidth)){warn('图片还未全部载入，请核对后重试。');return;}
  if(Array.from(doc.querySelectorAll('section[data-name]')).some(el=>el.scrollWidth>el.clientWidth+1)){warn('内容超出页宽，暂不能打印。');return;}
  warn('');frame?.contentWindow?.print();
 };
 const first=selected!==entire?selected:initial!==annex&&choices.includes(initial)?initial:namesOfSheets[0]!;
 const title=official?'已发布制单':'核对稿';
 return createPortal(<dialog className="factory-dialog" ref={dialog} aria-label={'A4 '+title} onClose={close}>
  <header><div className="factory-reader-title"><b>达兴</b><strong>大货制单预览</strong>
    <span>{sheet.order.designStyleNo} / {sheet.document.styleName||'—'}</span>
   </div>
   <label>打印范围 <select value={selected} onChange={e=>{warn('');select(e.target.value);}}>
    <option value={entire}>整套（不含内部附表）</option>
    {choices.map(name=><option key={name} value={name}>{name===annex?'仅内部 · '+name:name}</option>)}</select></label>
   <Button variant="primary" type="button" disabled={!frame} onClick={print}>{official?'打印 / 保存 PDF':'打印核对稿'}</Button>
   <Button type="button" onClick={()=>dialog.current?.close()}>关闭</Button>
   <small><b>{official?'已发布 V'+sheet.version:'内部核对稿 · 不用于生产'}</b> {selected===annex?'仅限内部，请勿发给工厂。':'单页请在打印窗口选择页码，导出请选择另存为 PDF。'}</small>
  </header>
  {warning&&<p role="alert">{warning}</p>}
  <div className="factory-view">
  <FactoryReader key={selected} frame={frame} initial={first} sheets={selected===entire?namesOfSheets:[selected]} empty={selected===entire&&!printContent?'印花':undefined} official={official}/>
  <iframe title={official?'工厂制单正式稿':'工厂制单核对稿'} srcDoc={"<!doctype html><html lang='zh-CN'><head><title>"+title+"</title></head><body></body></html>"} onLoad={e=>setFrame(e.currentTarget)}/>
  </div>
  {frame?.contentDocument?.body&&createPortal(<><style>{paper}</style><main className={official?'official':'proof'}><FactorySheets sheet={sheet} url={url} official={official} selection={selected}/></main></>,frame.contentDocument.body)}
 </dialog>,document.body);
}
