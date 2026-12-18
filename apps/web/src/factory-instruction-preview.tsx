import {customerPoDate} from '@dx-rework/contracts/digital-production';
import {useEffect,useRef,useState,type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {Button} from '@dx-rework/ui';
import type {InstructionSheet} from '@dx-rework/contracts/production-instruction';
import {positionImages} from './factory-instruction-grid.js';
import paper from './factory-instruction-preview.css?inline';

type Props={sheet:InstructionSheet;url:(id:string)=>string;close:()=>void;initial:string};
const chunks=<T,>(items:readonly T[],n:number)=>Array.from({length:Math.max(1,Math.ceil(items.length/n))},(_,i)=>items.slice(i*n,i*n+n));
export function FactorySheets({sheet,url}:Pick<Props,'sheet'|'url'>){
 const {order,document:d}=sheet,notes=d.factoryNotes;
 const names=[...new Set(order.lines.flatMap(line=>line.sizes.map(s=>s.size)))];
 const pieces=order.lines.flatMap(line=>line.sizes).reduce((sum,s)=>sum+s.quantity,0);
 const pictures=(position:string,label:string)=><div className="pictures">{positionImages(d.images,position).map(image=><figure key={image.attachmentId}><img src={url(image.attachmentId)} alt={label}/><figcaption>{label} {image.description}</figcaption></figure>)}</div>;
 const page=(name:string,content:ReactNode,serial=0)=><section key={name+serial} data-name={name}>
  <header><strong>达兴 大 货 工 艺 单 { name }</strong><small>核对稿 · 不用于生产 v{sheet.version}</small></header>
  <div className="band"><b>款号 {order.designStyleNo}</b><span>客户 {order.customerCode}</span><span>跟单 {sheet.merchandiserName||'—'}</span><span>整单 {pieces} 件</span></div>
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
 return <>
  {page('客人面单',<>{note('工艺评语',notes?.craftNote,'craftNote')}{note('尺寸评语',notes?.sizeNote,'sizeNote')}{note('辅料评语',notes?.accessoryNote,'accessoryNote')}</>)}
  {main.map(({lines,columns},i)=>page('主单',<>
   <div className="band"><span>品名 {d.styleName}</span><span>类型 {d.category}</span><span>季节 {d.season}</span><span>制单 {d.date}</span></div>
   <div className="band"><span>加工工序 {d.process}</span><span>纸样师 {d.patternMaker}</span><span>预缩 {d.preshrink}</span><span>{d.fabricType} {d.composition}</span></div>
   <div className="main"><div><p>{d.fabrics.map(r=>r.name+' '+r.part).join(' / ')}</p>
    <table><thead><tr><th style={{width:'27%'}}>PO / 款号 / 颜色</th>{columns.map(v=><th key={v}>{v}</th>)}<th>小计</th></tr></thead>
     <tbody>{lines.map(line=><tr key={line.lineId}><td>{line.poNumber||'—'} / {line.formalStyleNo||line.temporaryStyleNo||'—'}<br/>{line.color} {line.colorForeign}
      <br/>客户交期 {customerPoDate(line)||'—'}<br/>工厂交期 {line.factoryDeliveryDate||'—'}</td>
      {columns.map(v=><td key={v}>{line.sizes.find(s=>s.size===v)?.quantity??0}</td>)}
      <td>{line.sizes.reduce((n,s)=>n+(columns.includes(s.size)?s.quantity:0),0)}</td></tr>)}
      <tr><th>本页合计</th>{columns.map(v=><th key={v}>{lines.reduce((n,line)=>n+(line.sizes.find(s=>s.size===v)?.quantity??0),0)}</th>)}
       <th>{lines.flatMap(l=>l.sizes).reduce((n,s)=>n+(columns.includes(s.size)?s.quantity:0),0)}</th></tr>
     </tbody></table>
    {note('评语',d.comments)}{note('船样要求',d.shipSample)}
   </div><aside>{pictures('front','正面')}{pictures('back','背面')}{pictures('detail','细节')}</aside></div>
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
   <tbody>{d.fabrics.flatMap(row=>order.lines.map((line,j)=><tr key={row.id+line.lineId}><td>{row.name}</td><td>{row.part}</td><td>{line.poNumber}</td><td>{line.color}</td><td>{row.colors[line.lineId]||'—'}</td><td>{!j&&pictures('fabric:'+row.id,'布样')}{pictures('fabric:'+row.id+':'+line.lineId,'色样')}</td><td>{row.remarks}</td></tr>))}</tbody></table>)}
  {accessories('订购辅料')}
  {page('烫唛',note('烫唛规格与位置',notes?.heat,'heat'))}
  {page('洗水唛吊牌',<>{note('洗水唛',notes?.wash,'wash')}{note('吊牌',notes?.tag,'tag')}{note('包装说明',notes?.packing,'packing')}</>)}
 </>;
}

export function FactoryPreview({sheet,url,close,initial}:Props){
 const dialog=useRef<HTMLDialogElement>(null);
 const [frame,setFrame]=useState<HTMLIFrameElement|null>(null);
 const [warning,warn]=useState('');
 useEffect(()=>{dialog.current?.showModal();},[]);
 useEffect(()=>{
  const doc=frame?.contentDocument;
  const target=Array.from(doc?.querySelectorAll('section')??[]).find(s=>s.dataset.name===initial);
  target?.scrollIntoView();
  if(doc&&!target&&initial==='印花')warn('空白印花页不参与核对稿打印。');
 },[frame,initial]);
 const print=()=>{
  const doc=frame?.contentDocument;
  if(!doc?.querySelector('section'))return;
  if(Array.from(doc.images).some(image=>!image.complete||!image.naturalWidth)){warn('图片还未全部载入，请核对后重试。');return;}
  if(Array.from(doc.querySelectorAll('section')).some(el=>el.scrollWidth>el.clientWidth+1)){warn('内容超出页宽，暂不能打印核对稿。');return;}
  warn('');frame?.contentWindow?.print();
 };
 return createPortal(<dialog className="factory-dialog" ref={dialog} aria-label="A4 核对稿" onClose={close}>
  <header><strong>内部核对稿 · 不用于生产</strong><Button type="button" disabled={!frame} onClick={print}>打印核对稿</Button><Button type="button" onClick={()=>dialog.current?.close()}>关闭</Button></header>
  {warning&&<p role="alert">{warning}</p>}
  <iframe title="工厂制单核对稿" srcDoc="<!doctype html><html lang='zh-CN'><head><title>制单核对稿</title></head><body></body></html>" onLoad={e=>setFrame(e.currentTarget)}/>
  {frame?.contentDocument?.body&&createPortal(<><style>{paper}</style><FactorySheets sheet={sheet} url={url}/></>,frame.contentDocument.body)}
 </dialog>,document.body);
}
