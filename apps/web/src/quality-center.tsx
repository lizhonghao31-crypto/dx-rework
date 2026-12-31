import {useEffect,useState} from 'react';
import {verifySession} from './auth.js';
import {moduleCanWrite} from './member-module-policy.js';
import {designerAstryxCss} from './designer-astryx.js';
import {QualityDirectoryTable} from './quality-directory-table.js';
import {ReceiptDirectory} from './receipt-directory.js';
import {qualityWorkbenchPath,readQualityWorkbenchRoute,type QualityWorkbenchRoute} from './quality-workbench-route.js';
import './quality-center.css';

const labels={factory:'驻厂 QC 报告',garment:'成衣到仓检查',finishing:'本厂做尾',craft:'二次工艺回仓检查'} as const;
type Kind=keyof typeof labels;
export function QualityCenter({search}:{search:string}){
 const [route,setRoute]=useState(()=>readQualityWorkbenchRoute(new URLSearchParams(search)));
 const [allowed,setAllowed]=useState<Kind[]|null>(null);
 useEffect(()=>{
  let live=true;
  void verifySession().then(session=>{
   if(!live)return;
   if(session==='denied'||session.status!=='authorized')return setAllowed([]);
   const {user}=session,roles=user.businessRoles??[];
   const qc=user.isRoot||roles.includes('quality_control');
   const finishing=moduleCanWrite(user,'rework')&&(user.isRoot||roles.includes('owner_group')||
    (roles.includes('tail_supervisor')&&user.capabilities.includes('process:configure')));
   setAllowed((Object.keys(labels) as Kind[]).filter(kind=>kind==='finishing'?finishing:qc));
  }).catch(()=>{if(live)setAllowed([]);});
  return ()=>{live=false;};
 },[]);
 if(!route)return <p role="alert">质量中心筛选不正确，请从原入口重新进入。</p>;
 if(!allowed)return <p role="status">正在读取质量中心…</p>;
 if(!allowed.length)return <p role="alert">没有可用的质量或做尾权限。</p>;
 const current=allowed.includes(route.kind)?route:{...route,kind:allowed[0]!,status:allowed[0]==='finishing'?'all' as const:'open' as const};
 const update=(value:QualityWorkbenchRoute)=>{
  window.history.replaceState(window.history.state,'',qualityWorkbenchPath(value,import.meta.env.BASE_URL));
  setRoute(value);
 };
 return <div className="dx-designer-astryx quality-center" lang="zh-CN">
  <style>{designerAstryxCss}</style>
  <h1>质量中心</h1>
  {allowed.length>1&&<section aria-label="质量任务类别" className="quality-tabs">
   {allowed.map(kind=><button key={kind} type="button" aria-pressed={current.kind===kind}
    onClick={()=>{if(current.kind!==kind)update({...current,kind,page:1,status:kind==='garment'||kind==='finishing'?'all':'open'});}}>{labels[kind]}</button>)}
  </section>}
  {current.kind==='finishing'||current.kind==='garment'?
    <ReceiptDirectory key={current.kind} route={current} update={update}/>:
    <QualityDirectoryTable key={current.kind} route={current} update={update}/>}
 </div>;
}
