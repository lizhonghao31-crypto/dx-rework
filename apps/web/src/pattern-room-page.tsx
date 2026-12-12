import { Surface } from "@dx-rework/ui";
import { Header } from "./components.js";
import { patternUrls } from "./pattern-order-client.js";
import { useEffect, useState } from "react";
import { verifySession, type AuthorizedUser } from "./auth.js";
import { canAccessPatternRoomPrices, canAccessPatternRoomOrders, canCreatePatternRoomOrders } from "./pattern-room-access.js";
import {firstDevelopmentExecutionRequest} from "./first-development-execution-client.js";
import { useInternalReturnScroll } from "./use-internal-return-scroll.js";
export function PatternRoomPage() {
  const [user, setUser] = useState<AuthorizedUser | null>(null);
  const [pilot,setPilot]=useState<{userId:string;mode:"accepting"|"stopped";formalEnabled:boolean}|null>(null);
  const canOpenDevelopment = user?.businessRoles?.includes("sample_designer") === true
    && user.capabilities.includes("pattern_room:orders:create");
  const canOpenSettings = user?.isRoot === true
    || user?.businessRoles?.some(role=>role==="production_management"||role==="owner_group") === true;
  const currentPilot = pilot?.userId === user?.id ? pilot : null;
  useInternalReturnScroll(user !== null);
  useEffect(() => { let live = true; void verifySession().then(session => { if (live && session !== "denied") setUser(session.user); }).catch(() => undefined); return () => { live = false; }; }, []);
  useEffect(()=>{
    const userId=user?.id;
    if(!userId||(!canOpenSettings&&!canOpenDevelopment))return;
    const abort=new AbortController();
    void firstDevelopmentExecutionRequest<{mode:string;formalEnabled?:boolean}>("digital-production/pilot-state","GET",undefined,undefined,abort.signal)
      .then(state=>{
        if(abort.signal.aborted)return;
        setPilot(state.mode==="accepting"||state.mode==="stopped"
          ? {userId,mode:state.mode,formalEnabled:state.formalEnabled===true} : null);
      }).catch(()=>{if(!abort.signal.aborted)setPilot(null);});
    return()=>abort.abort();
  },[user?.id,canOpenSettings,canOpenDevelopment]);
  return <div className="pattern-orders"><Header title="订单打板" badge="板房" badgePlacement="subtitle" />{user && <Surface><div className="pattern-actions">
    {canAccessPatternRoomOrders(user) && <a className="dx-button dx-button--primary" href={patternUrls.pageUrl("ui/pattern-room/orders")}>订单打板/杂事看板</a>}
    {canCreatePatternRoomOrders(user) && <a className="dx-button dx-button--secondary" href={patternUrls.pageUrl("ui/pattern-room/create")}>创建订单</a>}
    {canAccessPatternRoomPrices(user) && <a className="dx-button dx-button--secondary" href={patternUrls.pageUrl("ui/pattern-room/prices")}>价格管控</a>}
    {canOpenDevelopment&&currentPilot&&<a className="dx-button dx-button--secondary" href={patternUrls.pageUrl("ui/digital-production")+"?workspace=designer&section=create"}>
      {currentPilot.mode==="accepting" ? "首轮纯开发／草稿续办" : "继续首轮开发草稿"}
    </a>}
    {canOpenSettings&&currentPilot&&<a className="dx-button dx-button--secondary" href={patternUrls.pageUrl("ui/digital-production")+"?settings=first-development"}>首轮开发样板设置</a>}
    {canOpenSettings&&currentPilot?.formalEnabled&&<a className="dx-button dx-button--secondary" href={patternUrls.pageUrl("ui/digital-production")+"?settings=first-formal"}>正式订单公司时效</a>}
  </div></Surface>}</div>;
}
