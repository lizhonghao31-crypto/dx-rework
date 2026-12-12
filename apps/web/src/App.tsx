import { PatternOrderCreatePage } from "./pattern-order-create-page.js";
import { CuttingDetailPage, CuttingListPage } from "./cutting-page.js";
import { cuttingPageRequirements } from "./cutting-access.js";
import { SupplierOnboardingPage } from "./supplier-onboarding-page.js";
import { PatternRoomOrdersPage, PatternRoomOrderDetailPage } from "./pattern-room-orders-page.js";
import { PatternRoomPage } from "./pattern-room-page.js";
import { PatternRoomPricesPage } from "./pattern-room-prices-page.js";
import { patternRoomPriceRequirements, patternRoomOrderRequirements, patternRoomCreateRequirements } from "./pattern-room-access.js";
import { patternPagePath } from "./pattern-order-query.js";
import { financePageRequirements } from "./finance-access.js";
import { installInternalNavigation } from "./internal-navigation.js";
import { ProductionDashboardPage } from "./production-dashboard-page.js";
import { readProductionMotherProgressRoute } from "./production-mother-progress-route.js";
import { SampleWorkspacePage } from "./sample-workspace-page.js";
import { SampleHandoffPage } from "./sample-workflow-page.js";
import { SampleCreatePage } from "./sample-create-page.js";
import { ProductionReportingPage } from "./production-reporting-page.js";
import { frontlinePageRequirements, frontlineTaskKind, frontlineTaskRequirements, receivingPageRequirements } from "./landing-target.js";
import { StatusBadge, Surface } from "@dx-rework/ui";
import { lazy, Suspense, useEffect, useRef, useState } from "react";

import { createWebUrls } from "../url-contract.js";
import { Foundation } from "./pages.js";
import {
  AuthGate,
  DeniedPage,
  LoginPage,
  QrLoginPage,
  QrRelayPage,
  LoginSessionLoadingPage,
  verifySession,
  verifySessionResult,
  SessionBoundary,
} from "./auth.js";
import { Header, Shell } from "./components.js";
import { ReworkInitiationV2Form } from "./rework-v2-form.js";
import { ReworkDetailPage } from "./rework-detail-page.js";
import { ProcessConfigurationForm } from "./process-configuration-form.js";
import { ResponsibilityQueuePage } from "./responsibility-queue-page.js";
import { OwnFactoryApprovalQueuePage } from "./own-factory-approval-queue-page.js";
import { ExternalResponsibilityQueuePage } from "./external-responsibility-queue-page.js";
import { WorkReportingForm } from "./work-reporting-form.js";
import { WagePage } from "./wages/wage-page.js";
import { ManagementDashboardPage } from "./reporting/management-dashboard-page.js";
import { ReworkQueryPage } from "./reporting/rework-query-page.js";
import { ReportCenterPage } from "./reporting/report-center-page.js";
import { WorkflowQueuePage } from "./reporting/workflow-queue-page.js";
import { AdminConsolePage } from "./admin-console-page.js";
import { ContractTemplateSettingsPage } from "./contract-template-settings-page.js";
import { EmployeeAccessPage } from "./employee-access-page.js";
import { MasterDataPage } from "./master-data-page.js";
import { SupplierDirectoryPage, SupplierMaintenancePage } from "./supplier-center-page.js";
import { WorkforceMasterDataPage } from "./workforce-master-data-page.js";
import { MyTodosPage } from "./my-todos-page.js";
import { ResponsibilityTaskPage } from "./responsibility-task-page.js";
import { ReceivingPage } from "./receiving-page.js";
import { OrderBoardPage } from "./order-board-page.js";
import { FrontlineLandingPage } from "./frontline-landing-page.js";
import { FrontlineTaskPage } from "./frontline-task-page.js";
import {
  accessiblePlatformModules,
  PLATFORM_MODULE_QUERY,
  platformLandingTarget,
  shouldRedirectLegacyLandingToPlatformHome,
} from "./platform-modules.js";
import { SourcingWorkspacePage } from "./sourcing-workspace-page.js";

const { pageUrl, apiUrl } = createWebUrls(import.meta.env.BASE_URL);
const FirstDevelopmentClerkPage = lazy(() => import("./first-development-clerk-page.js")
  .then(module => ({ default: module.FirstDevelopmentClerkPage })));

const C2WarehouseFabricPage=lazy(()=>import("./c2-warehouse-fabric-page.js").then(m=>({default:m.C2WarehouseFabricPage})));
const ProductionInstructionPanel=lazy(()=>import("./production-instruction-panel.js").then(m=>({default:m.ProductionInstructionPanel})));
const MerchandiserOrderLookup=lazy(()=>import("./merchandiser-order-lookup.js").then(m=>({default:m.MerchandiserOrderLookup})));
const ProductionMotherProgressPage=lazy(()=>import("./production-mother-progress-page.js").then(m=>({default:m.ProductionMotherProgressPage})));
const FormalOrderSettingsPage=lazy(()=>import("./formal-order-workspace.js").then(m=>({default:m.FormalOrderSettingsPage})));
const FormalQuotationWorkspace=lazy(()=>import("./formal-order-workspace.js").then(m=>({default:m.FormalQuotationWorkspace})));
const FormalTimeRequestPage=lazy(()=>import("./formal-order-workspace.js").then(m=>({default:m.FormalTimeRequestPage})));

function useFirstDevelopmentPilotRoute(active: boolean) {
  const [state, setState] = useState<"pending" | "mounted" | "formal" | "formal-warehouse" | "off">("pending");
  useEffect(() => {
    if (!active) { setState("pending"); return; }
    const controller = new AbortController();
    setState("pending");
    void (async () => {
      try {
        const response = await fetch(apiUrl("digital-production/pilot-state"), {
          credentials: "include", cache: "no-store", signal: controller.signal,
        });
        const value = response.ok ? await response.json() as { mode?: unknown; formalEnabled?: unknown; warehouseFabricEnabled?: unknown } : undefined;
        if (!controller.signal.aborted) {
          setState(value?.mode === "accepting" || value?.mode === "stopped" ? (value.formalEnabled===true?(value.warehouseFabricEnabled===true?"formal-warehouse":"formal"):"mounted") : "off");
        }
      } catch {
        if (!controller.signal.aborted) setState("off");
      }
    })();
    return () => controller.abort();
  }, [active]);
  return state;
}

const PROCESS_QUEUE_STATUSES = [
  "pending_process_configuration",
  "pending_ie_review",
] as const;
const WORK_QUEUE_STATUSES = [
  "pending_task_assignment",
  "in_progress",
  "pending_order_review",
  "pending_final_quantity_ie_review",
  "pending_quantity_adjustment_ie_review",
] as const;

type InternalLocation = Readonly<{
  path: string;
  search: string;
  hash: string;
}>;

function readInternalLocation(basePath: string): InternalLocation {
  return {
    path: window.location.pathname.startsWith(basePath)
      ? window.location.pathname.slice(basePath.length) || "/"
      : window.location.pathname,
    search: window.location.search,
    hash: window.location.hash,
  };
}

function useInternalLocation(basePath: string): InternalLocation {
  const [location, setLocation] = useState(() => readInternalLocation(basePath));

  useEffect(() => installInternalNavigation(basePath, () => setLocation(readInternalLocation(basePath))), [basePath]);

  return location;
}

const PLATFORM_MODULE_SESSION_KEY = "dx-rework:platform-module";

function readSelectedPlatformModule(): string | null {
  try {
    return window.sessionStorage.getItem(PLATFORM_MODULE_SESSION_KEY);
  } catch {
    return null;
  }
}

function rememberReworkModule(): void {
  try {
    window.sessionStorage.setItem(PLATFORM_MODULE_SESSION_KEY, "rework");
  } catch {
    // Session storage can be unavailable in restricted embedded browsers.
  }
}

function skipsInitialPlatformEntryCheck(path: string): boolean {
  return path === "/"
    || path === "/ui/home"
    || path.startsWith("/ui/sourcing")
    || path.startsWith("/ui/cutting")
    || path.startsWith("/ui/samples")
    || path.startsWith("/auth/");
}

const NativeDevelopmentCraftQuotation=lazy(()=>import("./native-development-craft-page.js").then(m=>({default:m.NativeDevelopmentCraftQuotation})));
const FirstDevelopmentSettingsPage=lazy(()=>import("./first-development-settings-page.js").then(m=>({default:m.FirstDevelopmentSettingsPage})));
const DigitalDesignerWorkspace=lazy(()=>import("./digital-development-create-form.js").then(m=>({default:m.DigitalDesignerWorkspace})));
const OrderTimeRequestPage=lazy(()=>import("./order-time-request-page.js").then(m=>({default:m.OrderTimeRequestPage})));

function useInitialPlatformEntryCheck(path: string, search: string): boolean {
  const initialLocation = useRef({ path, search }).current;
  const [ready, setReady] = useState(() => skipsInitialPlatformEntryCheck(initialLocation.path));

  useEffect(() => {
    if (ready) return;

    let mounted = true;
    const query = new URLSearchParams(initialLocation.search);
    if (query.get(PLATFORM_MODULE_QUERY) === "rework") {
      rememberReworkModule();
      setReady(true);
      return;
    }

    void verifySession().then((session) => {
      if (!mounted) return;

      if (session !== "denied" && session.status === "authorized") {
        const selectedModule = readSelectedPlatformModule();
        if (shouldRedirectLegacyLandingToPlatformHome(
          session.user,
          initialLocation.path,
          initialLocation.search,
          selectedModule,
        )) {
          window.location.replace(pageUrl("ui/home"));
          return;
        }

        if (accessiblePlatformModules(session.user).length >= 2) rememberReworkModule();
      }

      setReady(true);
    });

    return () => {
      mounted = false;
    };
  }, [initialLocation, ready]);

  return ready;
}

function PlatformEntryChecking() {
  return (
    <main className="auth-shell">
      <Surface className="auth-card">
        <StatusBadge tone="info">达兴组织准入</StatusBadge>
        <h1>正在进入业务工作台</h1>
        <p>正在核对可访问的业务模块…</p>
      </Surface>
    </main>
  );
}

function HomeLanding() {
  const [entry, setEntry] = useState<"loading" | "denied" | "blocked">("loading");
  const [message, setMessage] = useState("正在进入业务工作台…");

  useEffect(() => {
    let mounted = true;
    void verifySessionResult()
      .then((result) => {
        if (!mounted) return;
        if (result.requestFailed) {
          setEntry("blocked");
          setMessage("工作台加载失败，请刷新页面重试。");
          return;
        }
        const body = result.session;
        if (body === "denied") {
          setEntry("denied");
          return;
        }
        if (body.status === "no_role") {
          setEntry("blocked");
          setMessage("当前账号尚未分配业务角色，请联系管理员。");
          return;
        }

        const target = platformLandingTarget(body.user);
        if (!target) {
          setEntry("blocked");
          setMessage("当前角色暂时没有可进入的业务模块，请联系管理员核对岗位权限。");
          return;
        }
        window.location.replace(pageUrl(target));
      })
      .catch(() => {
        if (!mounted) return;
        setEntry("blocked");
        setMessage("工作台加载失败，请刷新页面重试。");
      });

    return () => {
      mounted = false;
    };
  }, []);

  if (entry === "denied") return <LoginPage />;
  if (entry === "loading" && !/DingTalk/i.test(navigator.userAgent)) return <LoginSessionLoadingPage />;

  return (
    <main className="auth-shell">
      <Surface className="auth-card">
        <StatusBadge tone="info">达兴组织准入</StatusBadge>
        <h1>正在进入业务工作台</h1>
        <p>{message}</p>
      </Surface>
    </main>
  );
}

function ReceivingReworkEntryRedirect() {
  useEffect(() => {
    window.location.replace(pageUrl("ui/orders"));
  }, []);

  return (
    <main className="auth-shell">
      <Surface className="auth-card">
        <StatusBadge tone="info">订单回货</StatusBadge>
        <h1>请从收货订单发起返工</h1>
        <p>正在返回订单回货看板…</p>
      </Surface>
    </main>
  );
}

function LegacySupplierCenterRedirect() {
  useEffect(() => {
    window.location.replace(pageUrl("ui/suppliers"));
  }, []);
  return <Shell active="供应商目录"><Surface className="admin-card"><p>正在进入供应商中心…</p></Surface></Shell>;
}

export function App() { return <SessionBoundary><AppRoutes /></SessionBoundary>; }

function AppRoutes() {
  const basePath = import.meta.env.BASE_URL.replace(/\/$/, "");
  const { path: requestedPath, search } = useInternalLocation(basePath);
  const path = patternPagePath(requestedPath, search);
  const platformEntryReady = useInitialPlatformEntryCheck(path, search);
  const craftQuoteEntry=path==="/ui/secondary-craft-quotation";
  const pilotEntry = path === "/ui/digital-production"||craftQuoteEntry;
  const pilotRoute = useFirstDevelopmentPilotRoute(pilotEntry);
  const hasReworkContext = new URLSearchParams(search).has("rework");
  const receivingEntryBatchId = new URLSearchParams(search).get("receivingBatchId")?.trim() ?? "";
  if (!platformEntryReady) return <PlatformEntryChecking />;
  if (path === "/") return <HomeLanding />;
  if (path === "/auth/login") return <LoginPage />;
  if (path === "/auth/denied") return <DeniedPage />;
  if (path === "/auth/qr") return <QrLoginPage />;
  if (path === "/auth/qr/relay") return <QrRelayPage />;
  const sampleMatch = path.match(/^\/ui\/samples\/([0-9a-f-]{36})$/i);
  const sourcingOrderMatch = path.match(/^\/ui\/sourcing\/orders\/([0-9a-f-]{36})$/i);
  const cuttingOrderMatch = path.match(/^\/ui\/cutting\/orders\/([0-9a-f-]{36})$/i);
  let page;
  if (pilotEntry && pilotRoute === "pending") return <PlatformEntryChecking />;
  if (pilotEntry && (pilotRoute === "mounted" || pilotRoute === "formal" || pilotRoute === "formal-warehouse")) {
    const nativeEntry=new URLSearchParams(search);
    if(craftQuoteEntry)return <AuthGate requiredAnyOf={[
      {requiredRole:"pattern_room_worker",requiredCapability:"todo:view"},
      {requiredRole:"embroidery_washing_merchandiser",requiredCapability:"todo:view"},
      {requiredRole:"owner_group",requiredCapability:"todo:view"},
      {requiredRole:"root_superuser",requiredCapability:"todo:view"},
    ]}><Suspense fallback={<PlatformEntryChecking />}><NativeDevelopmentCraftQuotation key={search} search={search}/></Suspense></AuthGate>;
    if(pilotRoute==="formal-warehouse"){
      const preshrink=nativeEntry.get("workspace")==="warehouse"&&nativeEntry.get("tab")==="preshrink";
      const warehouse=nativeEntry.get("workspace")==="warehouse"&&(!nativeEntry.has("tab")||nativeEntry.get("tab")==="receive"||preshrink);
      const orderId=nativeEntry.get("bulk")??(warehouse?nativeEntry.get("order"):null);
      if(warehouse||orderId&&/^[0-9a-f-]{36}$/i.test(orderId))return <AuthGate requiredAnyOf={[
        {requiredRole:"warehouse_receiver"},{requiredRole:"warehouse_supervisor"},{requiredRole:"production_management"},{requiredRole:"owner_group"},{requiredRole:"root_superuser"},
      ]}><Shell active="仓库中心"><Suspense fallback={<PlatformEntryChecking/>}><C2WarehouseFabricPage key={search} receiptMode={warehouse} orderId={orderId} preshrink={preshrink} taskId={nativeEntry.get("task")}/></Suspense></Shell></AuthGate>;
    }
    if(pilotRoute==="formal"||pilotRoute==="formal-warehouse"){
      if(nativeEntry.get("workspace")==="merchandiser")return <AuthGate requiredRole="order_merchandiser" requiredCapability="todo:view">
       <Shell active="跟单工作区"><Suspense fallback={<PlatformEntryChecking/>}>
        <MerchandiserOrderLookup key={search} search={search}/>
       </Suspense></Shell></AuthGate>;
      const instructionId=nativeEntry.get("instruction");
      if(instructionId&&/^[0-9a-f-]{36}$/i.test(instructionId))return <AuthGate requiredAnyOf={[
        {requiredRole:"order_merchandiser"},{requiredRole:"root_superuser"},
      ]}><Shell active="我的待办"><Suspense fallback={<PlatformEntryChecking/>}><ProductionInstructionPanel key={instructionId} orderId={instructionId}/></Suspense></Shell></AuthGate>;
      const formalApproval=nativeEntry.get("formalTimeRequest");
      if(nativeEntry.get("settings")==="first-formal")return <AuthGate requiredAnyOf={[
        {requiredRole:"production_management",requiredCapability:"todo:view"},{requiredRole:"owner_group",requiredCapability:"todo:view"},
      ]}><Shell active="我的待办"><Suspense fallback={<PlatformEntryChecking/>}><FormalOrderSettingsPage/></Suspense></Shell></AuthGate>;
      if(formalApproval)return <AuthGate requiredAnyOf={[
        {requiredRole:"production_management",requiredCapability:"todo:view"},{requiredRole:"owner_group",requiredCapability:"todo:view"},
        {requiredRole:"sample_designer",requiredCapability:"todo:view"},
      ]}><Shell active="我的待办"><Suspense fallback={<PlatformEntryChecking/>}><FormalTimeRequestPage key={formalApproval} requestId={formalApproval}/></Suspense></Shell></AuthGate>;
      if(nativeEntry.get("workspace")==="quotation")return <AuthGate requiredAnyOf={[
        {requiredRole:"sample_designer"},{requiredRole:"ie_reviewer"},{requiredRole:"order_merchandiser"},
      ]}><Shell active="我的待办"><Suspense fallback={<PlatformEntryChecking/>}><FormalQuotationWorkspace key={search} sourceId={nativeEntry.get("source")}/></Suspense></Shell></AuthGate>;
    }
    if(nativeEntry.get("settings")==="first-development")return <AuthGate requiredAnyOf={[
      {requiredRole:"production_management",requiredCapability:"todo:view"},
      {requiredRole:"owner_group",requiredCapability:"todo:view"},{requiredRole:"root_superuser",requiredCapability:"todo:view"},
    ]}><Shell active="我的待办"><Suspense fallback={<PlatformEntryChecking />}><FirstDevelopmentSettingsPage/></Suspense></Shell></AuthGate>;
    const timeRequest=nativeEntry.get("timeRequest");
    if(timeRequest)return <AuthGate requiredAnyOf={[
      {requiredRole:"sample_designer",requiredCapability:"todo:view"},{requiredRole:"production_management",requiredCapability:"todo:view"},
      {requiredRole:"owner_group",requiredCapability:"todo:view"},{requiredRole:"root_superuser",requiredCapability:"todo:view"},
    ]}><Shell active="我的待办"><Suspense fallback={<p role="status">正在读取时效申请…</p>}><OrderTimeRequestPage key={timeRequest} requestId={timeRequest}/></Suspense></Shell></AuthGate>;
    if(nativeEntry.get("workspace")==="designer"&&nativeEntry.get("section")==="create")
      return <AuthGate requiredRole="sample_designer" requiredCapability="pattern_room:orders:create"><Shell active="我的待办"><Suspense fallback={<p role="status">正在进入设计工作台…</p>}><DigitalDesignerWorkspace key={search} search={search}/></Suspense></Shell></AuthGate>;
    if(nativeEntry.has("arrangement"))return <AuthGate requiredRole="development_clerk" requiredCapability="todo:view"><Suspense fallback={<PlatformEntryChecking />}><FirstDevelopmentClerkPage key={search} search={search}/></Suspense></AuthGate>;
    if(nativeEntry.has("task"))return <AuthGate requiredAnyOf={[
      {requiredRole:"pattern_room_supervisor",requiredCapability:"todo:view"},
      {requiredRole:"production_management",requiredCapability:"todo:view"},
      {requiredRole:"owner_group",requiredCapability:"todo:view"},
      {requiredRole:"root_superuser",requiredCapability:"todo:view"},
      {requiredRole:"development_clerk",requiredCapability:"todo:view"},
      {requiredRole:"pattern_room_worker",requiredCapability:"todo:view"},
      {requiredRole:"pattern_room_tail_inspector",requiredCapability:"todo:view"},
      {requiredRole:"sample_designer",requiredCapability:"todo:view"},
    ]}><Suspense fallback={<PlatformEntryChecking />}><FirstDevelopmentClerkPage key={search} search={search}/></Suspense></AuthGate>;
  }
  if (path === "/ui/home") page = <HomeLanding />;
  else if (path === "/ui/sourcing" || path === "/ui/sourcing/pending") page = <SourcingWorkspacePage view="pending" />;
  else if (path === "/ui/samples/handoff") page = <SampleHandoffPage />;
  else if (path === "/ui/samples") page = <SampleWorkspacePage />;
  else if (path === "/ui/samples/create") page = <SampleCreatePage />;
  else if (path === "/ui/samples/batch-create") page = <SampleCreatePage batch />;
  else if (path === "/ui/samples/pending") page = <SampleWorkspacePage mode="pending" />;
  else if (path === "/ui/samples/disposed") page = <SampleWorkspacePage mode="disposed" />;
  else if (path === "/ui/samples/amounts") page = <SampleWorkspacePage mode="amounts" />;
  else if (sampleMatch?.[1]) page = <SampleWorkspacePage mode="detail" sampleId={sampleMatch[1]} />;
  else if (path === "/ui/sourcing/create") page = <SourcingWorkspacePage view="create" />;
  else if (path === "/ui/sourcing/history") page = <SourcingWorkspacePage view="history" />;
  else if (sourcingOrderMatch?.[1]) page = <SourcingWorkspacePage view="detail" sourcingCaseId={sourcingOrderMatch[1]} />;
  else if (path === "/ui/cutting") page = <Shell active="cutting"><CuttingListPage /></Shell>;
  else if (cuttingOrderMatch?.[1]) page = <Shell active="cutting" mobileNavigation="transaction"><CuttingDetailPage key={path} cuttingOrderId={cuttingOrderMatch[1]} /></Shell>;
  else if (path === "/ui/admin" || path === "/ui/audit") {
    const requestedTab = new URLSearchParams(search).get("tab");
    const adminTab = requestedTab === "attachments" || requestedTab === "delegations" || requestedTab === "exceptions"
      ? requestedTab
      : "audit";
    page = <Shell active="系统管理"><AdminConsolePage initialTab={adminTab} /></Shell>;
  }
  else if (path === "/ui/employee-access") page = <EmployeeAccessPage />;
  else if (path === "/ui/contract-template") page = <Shell active="合同模板设置"><ContractTemplateSettingsPage /></Shell>;
  else if (path === "/ui/production-dashboard" || /^\/ui\/production-dashboard\/[0-9a-f-]+$/i.test(path)) {
    const executionId=path.split("/")[3];
    const scoped=readProductionMotherProgressRoute(search,executionId);
    page=scoped.kind==="unscoped"?<ProductionDashboardPage productionOrderId={executionId}/>:
      <Shell active="实时生产看板"><div className="sourcing-workspace production-dashboard production-board">
        <Header iconRoute="/ui/production-dashboard" title="本单生产进度" subtitle="仅显示当前母单的正式生产执行与工厂决定。" badge="母单范围"/>
        {scoped.kind==="valid"?<Suspense fallback={<p role="status">正在读取本单生产进度…</p>}>
          <ProductionMotherProgressPage key={path+search} route={scoped.route} executionId={executionId}/>
        </Suspense>:<p role="alert">母单或工厂决定不正确，无法查看本单生产进度。</p>}
      </div></Shell>;
  }
  else if (path === "/ui/production-reporting" || /^\/ui\/production-reporting\/[0-9a-f-]+$/i.test(path)) page = <ProductionReportingPage productionOrderId={path.split("/")[3]} />;
  else if (path === "/ui/suppliers/requests") page = <SupplierOnboardingPage key="requests" />;
  else if (/^\/ui\/suppliers\/requests\/(new|[0-9a-f-]{36})$/i.test(path)) page = <SupplierOnboardingPage key={path} requestId={path.split("/")[4]!} />;
  else if (path === "/ui/suppliers") page = <SupplierDirectoryPage />;
  else if (path === "/ui/suppliers/manage") page = <SupplierMaintenancePage />;
  else if (path === "/ui/master-data") {
    const parameters = new URLSearchParams(search);
    const masterDataView = parameters.get("view");
    page = masterDataView === "suppliers"
      ? parameters.get("tool") === "onboarding"
        ? <MasterDataPage view="suppliers" />
        : <LegacySupplierCenterRedirect />
      : <MasterDataPage view={masterDataView === "processes" ? "processes" : "crafts"} />;
  }
  else if (path === "/ui/people") page = <WorkforceMasterDataPage />;
  else if (path === "/ui/frontline") page = <FrontlineLandingPage />;
  else if (path === "/ui/frontline/tasks") {
    const kind = frontlineTaskKind(search);
    page = <FrontlineTaskPage key={kind ?? "invalid"} kind={kind} />;
  }
  else if (path === "/ui/my-tasks") page = <MyTodosPage />;
  else if (path.startsWith("/ui/my-tasks/")) page = <ResponsibilityTaskPage />;
  else if (path === "/ui/receiving") page = <ReceivingPage />;
  else if (path === "/ui/orders") page = <Shell active="订单回货"><OrderBoardPage /></Shell>;
  else if (path === "/ui/supervisor") page = <ManagementDashboardPage mode="site" />;
  else if (path === "/ui/responsibility") page = <ResponsibilityQueuePage />;
  else if (path === "/ui/own-factory-approvals") page = <OwnFactoryApprovalQueuePage />;
  else if (path === "/ui/external-responsibilities") page = <ExternalResponsibilityQueuePage />;
  else if (path === "/ui/pattern-room") page = <Shell active="订单打板"><PatternRoomPage /></Shell>;
  else if (path === "/ui/pattern-room/orders") page = <Shell active="pattern-room-orders"><PatternRoomOrdersPage /></Shell>;
  else if (path === "/ui/pattern-room/create") page = <Shell active="pattern-room-create"><PatternOrderCreatePage /></Shell>;
  else if (/^\/ui\/pattern-room\/orders\/[^/]+$/.test(path)) page = <Shell active="pattern-room-orders"><PatternRoomOrderDetailPage key={path} orderId={path.split("/").pop()!} /></Shell>;
  else if (path === "/ui/pattern-room/prices") page = <Shell active="价格管控"><PatternRoomPricesPage /></Shell>;
  else if (path === "/ui/finance" || path === "/ui/wages" || path.startsWith("/ui/wages/")) page = <Shell active="工资管理"><WagePage path={path} /></Shell>;
  else if (path === "/ui/tasks") page = <ReworkQueryPage />;
  else if (path === "/ui/reports") page = <ReportCenterPage />;
  else if (path.startsWith("/ui/tasks/")) page = <ReworkDetailPage />;
  else if (path === "/ui/qc/new") page = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(receivingEntryBatchId)
    ? <Shell active="订单回货" mobileNavigation="transaction"><ReworkInitiationV2Form /></Shell>
    : <ReceivingReworkEntryRedirect />;
  else if (path === "/ui/process-configuration") page = hasReworkContext
    ? <Shell active="返工单看板" mobileNavigation="transaction"><ProcessConfigurationForm /></Shell>
    : <WorkflowQueuePage active="返工单看板" title="工序配置与 IE 审核工作台" statuses={PROCESS_QUEUE_STATUSES} />;
  else if (path === "/ui/work-reporting" || path === "/ui/piecework/collective") page = hasReworkContext
    ? <Shell active="返工单看板" mobileNavigation="transaction"><WorkReportingForm /></Shell>
    : <WorkflowQueuePage active="返工单看板" title="分工、完成登记与整单审核工作台" statuses={WORK_QUEUE_STATUSES} />;
  else if (path === "/system/foundation") page = <Foundation />;
  else return <HomeLanding />;

  const owner = { requiredRole: "owner_group" } as const;

  if (path === "/ui/home") return <AuthGate>{page}</AuthGate>;
  if (path.startsWith("/ui/samples")) {
    if (path === "/ui/samples/handoff") return <AuthGate requiredRole="sample_administrative" requiredCapability="sample:view_basic">{page}</AuthGate>;
    if (path === "/ui/samples/create" || path === "/ui/samples/batch-create") {
      return <AuthGate requiredRole="sample_finance" requiredCapability={path.endsWith("batch-create") ? "sample:batch_create" : "sample:create"}>{page}</AuthGate>;
    }
    const roles = path === "/ui/samples/amounts" ? ["sample_finance", "finance_director", "finance_read", "owner_group"]
      : ["sample_designer", "sample_administrative", "sample_finance", "finance_director", "finance_read", "owner_group"];
    return <AuthGate requiredAnyOf={roles.map(requiredRole => ({ requiredRole,
      requiredCapability: path === "/ui/samples/amounts" ? "sample:view_finance" : "sample:view_basic",
    }))}>{page}</AuthGate>;
  }
  if (path.startsWith("/ui/sourcing")) {
    return <AuthGate requiredAnyOf={[
      owner,
      { requiredCapability: "sourcing:view" },
      ...(path === "/ui/sourcing/create" ? [] : [{ requiredRole: "jiashun_contract_clerk", requiredCapability: "sourcing:jiashun:read" }]),
    ]}>{page}</AuthGate>;
  }
  if (path === "/ui/cutting" || path.startsWith("/ui/cutting/")) {
    return <AuthGate requiredAnyOf={cuttingPageRequirements}>{page}</AuthGate>;
  }

  if (path === "/ui/frontline") return <AuthGate requiredAnyOf={frontlinePageRequirements}>{page}</AuthGate>;
  if (path === "/ui/frontline/tasks") return <AuthGate requiredAnyOf={frontlineTaskRequirements(frontlineTaskKind(search))}>{page}</AuthGate>;
  if (path === "/ui/receiving") {
    return <AuthGate requiredAnyOf={receivingPageRequirements}>{page}</AuthGate>;
  }
  if (path === "/ui/qc/new") {
    const finishing = new URLSearchParams(search).get("kind") === "inhouse_finishing";
    return <AuthGate requiredAnyOf={finishing ? [
      owner,
      { requiredRole: "tail_supervisor", requiredCapability: "process:configure" },
    ] : [
      owner,
      { requiredRole: "quality_control", requiredCapability: "rework:initiate" },
    ]}>{page}</AuthGate>;
  }
  if (path === "/ui/my-tasks" || path.startsWith("/ui/my-tasks/")) {
    return <AuthGate requiredCapability="todo:view">{page}</AuthGate>;
  }
  if (path.startsWith("/ui/production-dashboard")) {
    return <AuthGate requiredAnyOf={[
      { requiredRole: "production_reporter", requiredCapability: "production-reporting" },
      { requiredRole: "owner_group", requiredCapability: "sourcing:view" },
      { requiredRole: "production_management", requiredCapability: "sourcing:view" },
      { requiredRole: "pmc", requiredCapability: "sourcing:view" },
      { requiredRole: "order_merchandiser", requiredCapability: "sourcing:view" },
      { requiredRole: "finance_director", requiredCapability: "sourcing:view" },
      { requiredRole: "finance_read", requiredCapability: "sourcing:view" },
    ]}>{page}</AuthGate>;
  }
  if (path.startsWith("/ui/production-reporting")) {
    return <AuthGate requiredAnyOf={[
      { requiredRole: "production_reporter", requiredCapability: "production-reporting" },
      { requiredRole: "owner_group", requiredCapability: "sourcing:view" },
      { requiredRole: "production_management", requiredCapability: "sourcing:view" },
      { requiredRole: "pmc", requiredCapability: "sourcing:view" },
      { requiredRole: "order_merchandiser", requiredCapability: "sourcing:view" },
    ]}>{page}</AuthGate>;
  }
  if (path.startsWith("/ui/suppliers")) {
    return <AuthGate requiredCapability="supplier_profile:read">{page}</AuthGate>;
  }
  if (path === "/ui/master-data" || path === "/ui/people") {
    return <AuthGate requiredAnyOf={[
      owner,
      { requiredCapability: "master_data:manage" },
    ]}>{page}</AuthGate>;
  }
  if (path === "/ui/process-configuration") {
    return <AuthGate requiredAnyOf={[
      owner,
      { requiredRole: "tail_supervisor", requiredCapability: "process:configure" },
      { requiredRole: "ie_reviewer", requiredCapability: "process:review" },
    ]}>{page}</AuthGate>;
  }
  if (path === "/ui/work-reporting" || path === "/ui/piecework/collective") {
    return <AuthGate requiredAnyOf={[
      owner,
      { requiredRole: "tail_supervisor", requiredCapability: "work:assign" },
      { requiredRole: "tail_supervisor", requiredCapability: "submission:audit" },
      { requiredRole: "tail_supervisor", requiredCapability: "quantity:adjust" },
      { requiredRole: "worker", requiredCapability: "work:report" },
      { requiredRole: "worker", requiredCapability: "tail_inspection:report" },
      { requiredCapability: "work:report_for_worker" },
      { requiredRole: "order_merchandiser", requiredCapability: "quantity:confirm" },
      { requiredRole: "ie_reviewer", requiredCapability: "process:review" },
    ]}>{page}</AuthGate>;
  }
  if (path === "/ui/responsibility") {
    return <AuthGate requiredAnyOf={[
      { requiredRole: "pmc", requiredCapability: "external_responsibility:view" },
      owner,
      { requiredCapability: "responsibility:determine" },
      { requiredCapability: "responsibility:takeover" },
      { requiredCapability: "responsibility:confirm_high_multiplier" },
      { requiredCapability: "responsibility:owner_sign" },
    ]}>{page}</AuthGate>;
  }
  if (path === "/ui/own-factory-approvals") {
    return <AuthGate requiredAnyOf={[
      owner,
      { requiredCapability: "own_factory:view" },
    ]}>{page}</AuthGate>;
  }
  if (path === "/ui/external-responsibilities") {
    return <AuthGate requiredAnyOf={[
      owner,
      { requiredCapability: "external_responsibility:view" },
    ]}>{page}</AuthGate>;
  }
  if (path === "/ui/pattern-room" || path.startsWith("/ui/pattern-room/")) {
    return <AuthGate requiredAnyOf={path === "/ui/pattern-room/create" ? patternRoomCreateRequirements : path === "/ui/pattern-room/prices" ? patternRoomPriceRequirements : [...patternRoomPriceRequirements, ...patternRoomOrderRequirements]}>{page}</AuthGate>;
  }
  if (path === "/ui/finance" || path === "/ui/wages" || path.startsWith("/ui/wages/")) {
    return <AuthGate requiredAnyOf={financePageRequirements}>{page}</AuthGate>;
  }
  if (path === "/ui/admin") {
    return <AuthGate requiredRole="system_admin" requiredCapability="admin:read">{page}</AuthGate>;
  }
  if (path === "/ui/audit") {
    return <AuthGate requiredRole="system_admin" requiredCapability="audit:read">{page}</AuthGate>;
  }
  if (path === "/ui/employee-access") {
    return <AuthGate requiredRole="root_superuser" requiredCapability="access:admin">{page}</AuthGate>;
  }
  if (path === "/ui/contract-template") {
    return <AuthGate requiredRole="root_superuser">{page}</AuthGate>;
  }
  if (path === "/ui/supervisor") {
    return <AuthGate requiredAnyOf={[
      owner,
      { requiredCapability: "dashboard:site:read" },
    ]}>{page}</AuthGate>;
  }
  if (path === "/ui/tasks") {
    return <AuthGate requiredAnyOf={[
      { requiredCapability: "rework:basic:view" },
      { requiredCapability: "rework:finance_orders:read" },
      owner,
      { requiredCapability: "dashboard:management:read" },
      { requiredCapability: "dashboard:site:read" },
      { requiredCapability: "report:view" },
      { requiredCapability: "rework:related_orders:view" },
    ]}>{page}</AuthGate>;
  }
  if (path === "/ui/reports") {
    return <AuthGate requiredAnyOf={[
      owner,
      { requiredCapability: "report:view" },
    ]}>{page}</AuthGate>;
  }
  return <AuthGate>{page}</AuthGate>;
}

