import {useState} from 'react';
import {Surface} from '@dx-rework/ui';
import {Shell} from './components.js';
import {AuxiliaryCatalogDialog} from './auxiliary-catalog-dialog.js';
import {MaterialPacks} from './material-packs.js';
import {cachedVerifiedSession} from './auth-session.js';

export function AuxiliaryCatalogPage(){
 const session=cachedVerifiedSession(),user=session&&session!=='denied'?session.user:undefined;
 const tabs=['面料库','辅料库',...((user?.isRoot||user?.businessRoles?.includes('sample_designer')&&user.capabilities.includes('pattern_room:orders:create'))?['客户辅料包']:[])];
 const [tab,setTab]=useState('辅料库');
 return <Shell active="物料资料库"><Surface>
  <nav className="material-tabs" aria-label="物料资料库">{tabs.map(t=><button key={t} type="button" aria-pressed={t===tab} onClick={()=>setTab(t)}>{t}</button>)}</nav>
  {tab==='客户辅料包'?<MaterialPacks/>:<AuxiliaryCatalogDialog key={tab} catalogKind={tab==='面料库'?'面料':'辅料'} presentation="page" onClose={()=>undefined}/>}
 </Surface></Shell>;
}
