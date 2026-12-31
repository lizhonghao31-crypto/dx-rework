import {useEffect,useState} from 'react';
import {verifySession} from './auth.js';
import {designerAstryxCss} from './designer-astryx.js';
import {qualityDestination,qualityKinds,qualityLabels,type QualityKind} from './quality-access.js';
import {QualityDirectoryTable} from './quality-directory-table.js';
import {ReceiptDirectory} from './receipt-directory.js';
import {GarmentQualityForm} from './garment-quality-form.js';
import {digitalDetailReturnUrl} from './digital-detail-route.js';
import {readGarmentReceiptTarget,qualityWorkbenchPath,readQualityWorkbenchRoute,type QualityWorkbenchRoute} from './quality-workbench-route.js';
import './quality-center.css';

export function QualityCenter({search}:{search:string}){
 const [route,setRoute]=useState(()=>readQualityWorkbenchRoute(new URLSearchParams(search)));
 const [allowed,setAllowed]=useState<QualityKind[]|null>(null);
 useEffect(()=>{
  let live=true;
  void verifySession().then(session=>{
   if(live)setAllowed(qualityKinds(session!=='denied'&&session.status==='authorized'?session.user:null));
  }).catch(()=>{if(live)setAllowed([]);});
  return ()=>{live=false;};
 },[]);
 const target=readGarmentReceiptTarget(new URLSearchParams(search));
 if(target&&allowed){
  if(!allowed.includes('garment'))return <p role="alert">无权查看此模块。</p>;
  const base=import.meta.env.BASE_URL;
  const back=digitalDetailReturnUrl(target.returnTo??null,base)??qualityWorkbenchPath({workspace:'quality',kind:'garment',page:1,status:'all',search:''},base);
  return <GarmentQualityForm key={target.qualityReceipt+target.qualityQuantityVersion} receiptId={target.qualityReceipt}
    quantityVersion={target.qualityQuantityVersion} orderId={target.orderId} back={back}/>;
 }
 if(!target&&!route)return <p role="alert">质量中心筛选不正确，请从原入口重新进入。</p>;
 if(!allowed||!route)return <p role="status">正在读取质量中心…</p>;
 const kind=qualityDestination(new URLSearchParams(search),allowed);
 if(!kind)return <p role="alert">无权查看此模块。</p>;
 const current=route.kind===kind?route:{...route,kind,status:'all' as const};
 const update=(value:QualityWorkbenchRoute)=>{
  window.history.replaceState(window.history.state,'',qualityWorkbenchPath(value,import.meta.env.BASE_URL));
  setRoute(value);
 };
 return <div className="dx-designer-astryx quality-center" lang="zh-CN">
  <style>{designerAstryxCss}</style>
  <h1>{qualityLabels[kind]}</h1>
  {kind==='finishing'||kind==='garment'?
    <ReceiptDirectory key={kind} route={current} update={update}/>:
    <QualityDirectoryTable key={kind} route={current} update={update}/>}
 </div>;
}
