import {useEffect,useRef,useState} from 'react';

// Browsing a sheet only moves within the existing print document. The print
// range (and whether the internal sheet is mounted) stays with FactoryPreview.
export function FactoryReader({frame,initial,sheets,empty,official}:{frame:HTMLIFrameElement|null;initial:string;sheets:string[];empty:string|undefined;official:boolean}){
 const [active,activate]=useState(initial);
 const ready=useRef<Document|null>(null);
 const [size,resize]=useState(100);
 const [zoom,setZoom]=useState<number|'width'|'page'>('width');
 const pages=()=>Array.from(frame?.contentDocument?.querySelectorAll<HTMLElement>('section[data-name]')??[]);
 const go=(name:string)=>{
  const target=pages().find(section=>section.dataset.name===name);
  if(!target||!frame?.contentWindow)return;
  const view=frame.contentWindow;
  view.scrollTo(0,target.getBoundingClientRect().top+view.scrollY-14);
  activate(name);
 };
 useEffect(()=>{
  const view=frame?.contentWindow;
  if(!view||!frame)return;
  const onScroll=()=>{
   const current=pages().filter(section=>section.getBoundingClientRect().top<=frame.clientHeight*.25).at(-1);
   if(current?.dataset.name)activate(current.dataset.name);
  };
  view.addEventListener('scroll',onScroll);
  return ()=>view.removeEventListener('scroll',onScroll);
 },[frame]);
 useEffect(()=>{
  if(!frame)return;
  const doc=frame.contentDocument;
  if(!doc)return;
  const fit=()=>{
   const paper=doc.querySelector<HTMLElement>('section[data-name]');
   if(!paper)return;
   const anchor=pages().filter(section=>section.getBoundingClientRect().top<=frame.clientHeight*.25).at(-1);
   const width=(frame.clientWidth-28)/paper.offsetWidth;
   const height=(frame.clientHeight-28)/paper.offsetHeight;
   const factor=zoom==='page'?Math.min(width,height):width;
   const fitted=Math.floor(100*factor);
   const percent=typeof zoom==='number'?zoom:Math.max(15,fitted);
   doc.documentElement.style.setProperty('--book-preview-scale',String(percent/100));
   resize(percent);
   if(ready.current===doc&&anchor&&frame.contentWindow){
    const view=frame.contentWindow;
    view.scrollTo(0,anchor.getBoundingClientRect().top+view.scrollY-14);
   }else go(initial);
   ready.current=doc;
  };
  fit();
  const observer=new ResizeObserver(fit);
  observer.observe(frame);
  return ()=>observer.disconnect();
 },[frame,zoom]);
 const list=sheets.filter(name=>name!==empty);
 const index=list.indexOf(active);
 const count=(n:number)=>String(n).padStart(2,'0');
 return <>
  <aside className="factory-directory">
   <div><b>制单目录</b><span>{sheets.length} 张表</span></div>
   <nav aria-label="预览目录">{sheets.map((name,i)=><button type="button" aria-current={active===name?'page':undefined} disabled={empty===name} key={name} onClick={()=>go(name)}>
    <small>{count(i+1)}</small>{name}{name===empty&&<small>空白</small>}
   </button>)}</nav>
   <footer><b>{official?'已发布制单':'内部核对稿'}</b>{!official&&'核对稿不用于生产。'}{empty&&'空白印花页不参与打印。'}</footer>
  </aside>
  <div className="factory-reader" role="group" aria-label="制单浏览">
   <strong>{active}</strong><small>A4 横向 · 297 × 210 mm</small>
   <button type="button" aria-label="缩小" disabled={size<=15} onClick={()=>setZoom(Math.max(15,size-10))}>−</button>
   <button type="button" aria-label="适合页宽" onClick={()=>setZoom('width')}>{size}%</button>
   <button type="button" aria-label="放大" disabled={size>=250} onClick={()=>setZoom(Math.min(250,size+10))}>＋</button>
   <button type="button" className="factory-fit" onClick={()=>setZoom('page')}>整页</button>
   {list.length>1&&<>
    <button type="button" aria-label="上一表" disabled={index<=0} onClick={()=>go(list[index-1]!)}>‹</button>
    <span>{index+1} / {list.length}</span>
    <button type="button" aria-label="下一表" disabled={index>=list.length-1} onClick={()=>go(list[index+1]!)}>›</button>
   </>}
  </div>
 </>;
}
