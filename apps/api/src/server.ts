import {NativeDevelopmentWash} from "./production-platform/native-development-wash.js";
import {NativeDevelopmentCraftCatalog} from "./production-platform/native-development-craft-catalog.js";
import { NativeTailPatch } from "./production-platform/native-tail-patch.js";
import {C3CompletedResourceControl,C3SpecialClosurePersistence,readC3ResourceLifecycle} from "./production-platform/c3-resource-lifecycle.js";
import {projectC3Closure} from "./receiving/c3-closure-basis.js";
import { C3GarmentQuality,hasC3Arrival } from "./receiving/c3-garment-quality.js";
import { C3GarmentReceiving } from "./receiving/c3-garment-receiving.js";
import { C2NativeBulkPreparation, syncC2WarehousePreshrink } from "./production-platform/c2-native-bulk-preparation.js";
import { C2NativeCuttingReadiness } from "./production-platform/c2-native-cutting-readiness.js";
import { C2NativeAccessoryReadiness } from "./production-platform/c2-native-accessory-readiness.js";
import {FirstInstructionDraftService} from "./production-platform/first-instruction-draft.js";
import {FormalOrderService} from "./production-platform/formal-order-service.js";
import {FormalCommercialService} from "./production-platform/formal-commercial-service.js";
import { SourcingTransferContractReconciliation } from "./sourcing/sourcing-transfer-contract-reconciliation.js";
import { SupplierOnboardingService } from "./access/supplier-onboarding-service.js";
import { BackgroundLease } from "./platform/background-lease.js";
import { PatternRoomPriceService } from "./pattern-room/price-service.js";
import { PatternRoomOrderService } from "./pattern-room/order-service.js";
import { CuttingService } from "./cutting/cutting-source-service.js";
import {recordOperationDiagnostic} from "./platform/operation-diagnostics.js";
import {SampleImportService} from "./samples/sample-import-service.js";
import {SampleDisposalService} from "./samples/sample-disposal-service.js";
import { ProductionClosureService } from "./sourcing/production-closure-service.js";
import { SampleWorkflowService } from "./samples/sample-workflow-service.js";
import { SampleReadService } from "./samples/sample-read-service.js";
import { SampleCreateService } from "./samples/sample-create-service.js";
import { SampleAttachmentService } from "./samples/sample-attachments.js";
import { ROOT_ACTOR_ROLE } from "./access/business-authority.js";
import { ProductionDashboardService } from "./sourcing/production-dashboard-service.js";
import { ProductionReportingService } from "./sourcing/production-reporting-service.js";
import { SourcingProductionService } from "./sourcing/sourcing-production-service.js";
import { loadConfig } from "@dx-rework/config";
import { DisabledErpAdapter } from "@dx-rework/domain";
import pg from "pg";

import { EmployeeAccessService } from "./access/employee-access-service.js";
import { RootAuthority } from "./access/root-authority.js";
import { WorkerAwareAccessMasterDataService } from "./access/worker-aware-access-service.js";
import { AdminAuditService } from "./admin-audit-service.js";
import { AdminConsoleService } from "./admin-console-service.js";
import { buildApp } from "./app.js";
import { AcceptanceDingTalkProvider } from "./auth/acceptance-provider.js";
import { assertAcceptanceServerDatabase } from "./auth/acceptance-server-guard.js";
import { OfficialDingTalkProvider } from "./auth/provider.js";
import { PostgresAuthStore } from "./auth/postgres-store.js";
import { AuthService } from "./auth/service.js";
import { ErpIntegrationService } from "./erp/erp-integration-service.js";
import {
  checkDatabase,
  getAppliedSchemaHistory,
  registerDatabasePoolErrorHandler,
} from "./platform/database.js";
import { RuntimeOperationalMonitor } from "./platform/runtime-observability.js";
import { ReceivingService } from "./receiving/receiving-service.js";
import { SourcingService } from "./sourcing/sourcing-service.js";
import { SourcingContractService } from "./sourcing/sourcing-contract-service.js";
import { SourcingContractReturnService } from "./sourcing/sourcing-contract-return-service.js";
import { JiashunContractClerkScope, JIASHUN_FILE_UPLOAD, isJiashunClerk } from "./sourcing/jiashun-contract-clerk-scope.js";
import { ManagementReportingService } from "./reporting/management-reporting-service.js";
import { ReportExportService } from "./reporting/report-export-service.js";
import { BusinessAwareWholeOrderReviewService } from "./rework/business-aware-whole-order-review-service.js";
import { ExternalResponsibilityApplicationService } from "./rework/external-responsibility-application-service.js";
import { OwnFactoryApprovalApplicationService } from "./rework/own-factory-approval-application-service.js";
import { ProcessConfigurationService } from "./rework/process-configuration-service.js";
import { ProcessWorkerPlanService } from "./rework/process-worker-plan-service.js";
import { ResponsibilityDeterminationApplicationService } from "./rework/responsibility-determination-application-service.js";
import { ReworkBusinessDetailService } from "./rework/rework-business-detail-service.js";
import { InspectionImageExtractionService } from "./rework/inspection-image-extraction-service.js";
import { ReworkInitiationService } from "./rework/service.js";
import { ReworkSupplyContextService } from "./rework/supply-context-service.js";
import { ReworkV2DraftService } from "./rework/v2-draft-service.js";
import { ReworkV2SubmissionService } from "./rework/v2-submission-service.js";
import { WorkReportingService } from "./rework/work-reporting-service.js";
import { TailInspectionService } from "./rework/tail-inspection-service.js";
import { OfficialDingTalkTodoProvider } from "./todos/provider.js";
import { RootAwareTodoProjectionService } from "./todos/root-aware-projection-service.js";
import { TodoRuntimeLifecycle } from "./todos/runtime-lifecycle.js";
import { TodoService } from "./todos/service.js";
import { SourcingTodoReconciliationService } from "./todos/sourcing-reconciliation-service.js";
import { AliyunOssV4RestClient } from "./tools/aliyun-oss-v4-client.js";
import { AttachmentService } from "./tools/attachments.js";
import { ExportJobService } from "./tools/exports.js";
import {
  AliyunPrivateObjectStorage,
  DisabledObjectStorage,
} from "./tools/storage.js";
import {NativeInitialCraftFlow} from "./production-platform/native-initial-craft-flow.js";
import {NativeDevelopmentCraftService} from "./production-platform/native-development-craft-service.js";
import {FirstDevelopmentSettings} from "./production-platform/first-development-settings.js";
import { FirstDevelopmentReservation } from "./production-platform/first-development-reservation.js";
import { FirstDevelopmentTodoProvider } from "./production-platform/first-development-todos.js";
import { FirstDevelopmentClerk } from "./production-platform/first-development-clerk.js";
import {FirstDevelopmentClerkDispatch} from "./production-platform/first-development-clerk-dispatch.js";
import { NativePreparationMaterialService } from "./production-platform/c2-native-preparation-material.js";
import { C2NativeWarehouseFabric } from "./production-platform/c2-native-warehouse-fabric.js";
import { C2NativeTechnicalReview } from "./production-platform/c2-native-technical-review.js";
import { NativeBoardExecution } from "./production-platform/native-board-execution.js";
import { NativeBoardRevisions } from "./production-platform/native-board-revision.js";
import { NativeBoardConfirmation } from "./production-platform/native-board-confirmation.js";
import { FirstDevelopmentTailCheck } from "./production-platform/first-development-tail-check.js";
import { FirstDevelopmentSewing } from "./production-platform/first-development-sewing.js";
import { FirstDevelopmentFixedCutting } from "./production-platform/first-development-fixed-cutting.js";
import { FirstDevelopmentPaper } from "./production-platform/first-development-paper.js";
import { currentFirstDevelopmentCompanyStandard } from "./production-platform/first-development-order-time.js";
import { canDownloadWageAttachment } from "./wages/wage-attachment-access.js";
import { WageExportService } from "./wages/wage-export-service.js";
import { WageService } from "./wages/wage-service.js";

const { Pool } = pg;
const config = loadConfig();
const database = new Pool({
  connectionString: config.databaseUrl,
  application_name: config.serviceName,
  max: 10,
  connectionTimeoutMillis: 3_000,
  idleTimeoutMillis: 30_000,
});
if (config.acceptanceLab.enabled) {
  try {
    await assertAcceptanceServerDatabase(config.databaseUrl, database);
  } catch (error) {
    await database.end();
    throw error;
  }
}

const rootAuthority = new RootAuthority(
  database,
  config.dingtalk.corpId,
  config.rootDingtalkUserId,
);
const authStore = new PostgresAuthStore(
  database,
  config.dingtalk.corpId,
  config.rootDingtalkUserId,
);
const pilotMode = config.firstDevelopmentPilotMode;
const sourcingIntake = pilotMode==="accepting" && config.firstFormalOrderPilotEnabled && config.firstDigitalSourcingPilotEnabled;
const accessService = new WorkerAwareAccessMasterDataService(database, config.dingtalk.corpId, {
  firstDevelopmentClerkAssignable: pilotMode === "accepting",
});
await accessService.ensureOrganizationPolicy();
await rootAuthority.assertConfigurationConsistency();
const dingtalkProvider = config.acceptanceLab.enabled
  ? new AcceptanceDingTalkProvider(
      database,
      config.dingtalk.corpId,
      config.acceptanceLab.secret!,
    )
  : new OfficialDingTalkProvider(config.dingtalk);
const auth = new AuthService(
  dingtalkProvider,
  authStore,
  config.dingtalk.corpId,
  config.sessionTtlSeconds * 1000,
  config.sessionSecret,
);
const employeeAccessService = new EmployeeAccessService(
  database,
  config.dingtalk.corpId,
  accessService,
  authStore,
  dingtalkProvider,
  config.ownerBootstrap,
  config.rootDingtalkUserId,
);
const storage = config.objectStorage.enabled
  ? new AliyunPrivateObjectStorage(new AliyunOssV4RestClient({
      region: config.objectStorage.region!,
      endpoint: config.objectStorage.endpoint!,
      bucket: config.objectStorage.bucket!,
      accessKeyId: config.objectStorage.accessKeyId!,
      accessKeySecret: config.objectStorage.accessKeySecret!,
    }))
  : new DisabledObjectStorage();
const attachments = new AttachmentService(database, storage, {
  prefix: config.objectStorage.privatePrefix,
  ttlSeconds: config.objectStorage.signedUrlTtlSeconds,
  maxUploadBytes: config.objectStorage.maxUploadBytes,
});
const sampleFiles = new SampleAttachmentService(database);
// Stopping intake can finish an already adopted order's first publication,
// and can finish only its original first-round tail, approval and size review.
const nativeInstructionPublish=pilotMode!=="off" && config.firstFormalOrderPilotEnabled && config.firstInstructionPublishPilotEnabled
  ? (pilotMode==="stopped" ? "first-only" : "enabled") : "off";
const nativeTailReviewLocal = config.nodeEnv === "test" && process.env.DX_C2_TAIL_REVIEW_LOCAL === "true";
const nativeCutting = pilotMode!=="off" && config.firstFormalOrderPilotEnabled && config.firstCuttingDownstreamPilotEnabled;
const nativeReviewAvailable=nativeTailReviewLocal||nativeInstructionPublish==="enabled";
const continueAdmittedReview=!nativeReviewAvailable&&nativeInstructionPublish==="first-only";
// This is existing stopped work, not a switch for new intake or formal orders.
const continuePublishedPureReview=pilotMode==="stopped"&&!config.firstFormalOrderPilotEnabled&&!nativeReviewAvailable;
const showOriginalReview=nativeReviewAvailable||continueAdmittedReview||continuePublishedPureReview;
const nativeClerkDispatch = new FirstDevelopmentClerkDispatch(database);
const nativeDevelopmentTodos = pilotMode === "off" ? undefined : new FirstDevelopmentTodoProvider(database,
  showOriginalReview,true,true,true,showOriginalReview,nativeCutting,continueAdmittedReview,continuePublishedPureReview,nativeClerkDispatch,true);
const nativeTechnicalReview = showOriginalReview
  ? new C2NativeTechnicalReview(database,{review:true,revise:!nativeTailReviewLocal},
    undefined,!nativeTailReviewLocal&&!continuePublishedPureReview,continueAdmittedReview||continuePublishedPureReview,continuePublishedPureReview) : undefined;
const nativeInstructionBasis=nativeTechnicalReview;
// Warehouse arrival checks can be released for already-authorized receipts
// without enabling new formal orders, sourcing or cutting.
const warehouseArrivalQuality = pilotMode!=="off" && config.firstWarehouseArrivalQualityPilotEnabled;
const productionClosure = new ProductionClosureService(database,rootAuthority,undefined,undefined,nativeCutting||warehouseArrivalQuality);
const garmentQuality = new C3GarmentQuality(database,nativeCutting||warehouseArrivalQuality,
  undefined,undefined,warehouseArrivalQuality?readC3ResourceLifecycle:undefined);
// Both native draft creation and its first V2 submission must use the same
// configured C3 authority. Until it has a real lifecycle resolver both stay off.
const garmentReworkAuthority = garmentQuality.garmentReworkConfigured ? garmentQuality : undefined;
const developmentCraft=pilotMode==="off"?undefined:new NativeDevelopmentCraftService(database);
const digitalTodos = nativeDevelopmentTodos ? {
  todos: async (actor: Parameters<typeof nativeDevelopmentTodos.todos>[0]) => [
    ...await nativeDevelopmentTodos.todos(actor),...await garmentQuality.todos(actor),...await developmentCraft?.approvalTodos(actor)??[],...await developmentCraft?.washPriceTodos(actor)??[],
  ],
  todo: async (actor: Parameters<typeof nativeDevelopmentTodos.todo>[0], id:string) =>
    await nativeDevelopmentTodos.todo(actor,id) ?? (await garmentQuality.todos(actor,id))[0] ?? (await developmentCraft?.approvalTodos(actor,id))?.[0] ?? (await developmentCraft?.washPriceTodos(actor,id))?.[0] ?? null,
} : undefined;
const todoService = new TodoService(database, undefined, undefined, productionClosure, digitalTodos);
const todoProjection = new RootAwareTodoProjectionService(todoService);
const patternOrders = new PatternRoomOrderService(database, todoProjection);
const nativeBoardRevisions=new NativeBoardRevisions(database,patternOrders);
const nativeTailPatch=pilotMode==="off"?undefined:new NativeTailPatch(database,patternOrders,nativeBoardRevisions);
const sourcingProductionService = new SourcingProductionService(database);
const firstDevelopmentReservation = pilotMode === "off" || !nativeDevelopmentTodos ? undefined : {
  mode: pilotMode,
  authenticate: (token: string | undefined) => auth.authenticate(token),
  root: rootAuthority,
  settings: new FirstDevelopmentSettings(database),
  ...(developmentCraft?{craft:developmentCraft,craftCatalog:new NativeDevelopmentCraftCatalog(database)}:{}),
  service: new FirstDevelopmentReservation(database, {
    mode: async () => pilotMode,
    acceptsNewOrderTime: async client => Boolean(await currentFirstDevelopmentCompanyStandard(client)),
  }, undefined, { patternOrders, recordC3LifecycleBirth:warehouseArrivalQuality }),
  attachments,
  initialCraft:new NativeInitialCraftFlow(database),
  wash:new NativeDevelopmentWash(database),
  boardConfirmation:new NativeBoardConfirmation(database,patternOrders),
  boardRevisions:nativeBoardRevisions,
  ...(nativeTailPatch?{tailPatch:nativeTailPatch}:{}),
  boardExecution:new NativeBoardExecution(database),
  nativeTasks: nativeDevelopmentTodos,
  clerkDispatch: nativeClerkDispatch,
  clerk: new FirstDevelopmentClerk(database,undefined,true,true),
  fixedCutting: new FirstDevelopmentFixedCutting(database,undefined,true),
  sewing: new FirstDevelopmentSewing(database),
  tail: new FirstDevelopmentTailCheck(database,undefined,showOriginalReview,!nativeTailReviewLocal&&!continuePublishedPureReview,
    continueAdmittedReview,continuePublishedPureReview,true,nativeTailPatch),
  ...(nativeTechnicalReview?{technicalReview:nativeTechnicalReview}:{}),
  paper: new FirstDevelopmentPaper(database),
  ...(config.firstFormalOrderPilotEnabled?{formal:{orders:new FormalOrderService(database,undefined,warehouseArrivalQuality),commercial:new FormalCommercialService(database,undefined,sourcingIntake),instruction:new FirstInstructionDraftService(database,nativeInstructionBasis,true,nativeInstructionPublish),
    preparationMaterial:new NativePreparationMaterialService(database),warehouseFabric:new C2NativeWarehouseFabric(database,undefined,nativeCutting?syncC2WarehousePreshrink:undefined),
    ...(nativeCutting?{bulkPreparation:new C2NativeBulkPreparation(database,true),cuttingReadiness:new C2NativeCuttingReadiness(database),technicalReportFiles:attachments,
      warehouseCuttingReadback:true,warehouseDispatch:sourcingProductionService,accessories:new C2NativeAccessoryReadiness(database)}:{})}}:{}),
};
const cuttingService = new CuttingService(database,undefined,undefined,nativeCutting,nativeCutting);
const garmentReceiving = new C3GarmentReceiving(database, nativeCutting);
const receivingService = new ReceivingService(database,undefined,undefined,productionClosure,{allowLegacyStyleInput:true,garmentReceiving});
const sourcingContractService = new SourcingContractService(database, attachments,undefined,undefined,todoProjection);
const jiashunClerkScope = new JiashunContractClerkScope(database);
const sourcingService = new SourcingService(
  database,undefined,undefined,todoProjection,sourcingContractService,
  (diagnostic): void => { app.log.warn({ factoryChangeFailure: diagnostic }, "factory change request failed"); },
  sourcingIntake,
  nativeCutting,
);
const reworkService = new ReworkInitiationService(
  database,
  config.dingtalk.corpId,
  undefined,
  undefined,
  undefined,
  todoProjection,
  todoService,
  garmentReworkAuthority,
);
const reworkSupplyContextService = new ReworkSupplyContextService(
  database,
  config.dingtalk.corpId,
);
const reworkV2DraftService = new ReworkV2DraftService(
  database,
  config.dingtalk.corpId,
);
const reworkV2SubmissionService = new ReworkV2SubmissionService(
  database,
  config.dingtalk.corpId,
  undefined,
  undefined,
  undefined,
  todoProjection,
  garmentReworkAuthority,
);
const reworkBusinessDetailService = new ReworkBusinessDetailService(database);
const inspectionImageExtractor = new InspectionImageExtractionService({
  apiKey: config.openai.apiKey,
  model: config.openai.visionModel,
});
const erpIntegrationService = new ErpIntegrationService(
  database,
  config.dingtalk.corpId,
  undefined,
  undefined,
  undefined,
  todoProjection,
);
const processConfigurationService = new ProcessConfigurationService(
  database,
  undefined,
  undefined,
  undefined,
  todoProjection,
);
const processWorkerPlanService = new ProcessWorkerPlanService(database);
const workReportingService = new WorkReportingService(
  database,
  undefined,
  undefined,
  todoProjection,
);
const tailInspectionService = new TailInspectionService(database, undefined, undefined, todoProjection);
const wholeOrderReviewService = new BusinessAwareWholeOrderReviewService(
  database,
  todoProjection,
);
const responsibilityDeterminationService = new ResponsibilityDeterminationApplicationService(
  database,
  todoProjection,
);
const ownFactoryApprovalService = new OwnFactoryApprovalApplicationService(
  database,
  todoProjection,
);
const externalResponsibilityService = new ExternalResponsibilityApplicationService(
  database,
  todoProjection,
);
const wageService = new WageService(database, undefined, undefined, todoProjection);
const reportingService = new ManagementReportingService(database);
const app = buildApp({
  operationDiagnostics: (row) => recordOperationDiagnostic(database,row),
  ...(firstDevelopmentReservation ? { firstDevelopmentReservation } : {}),
  config,
  checkDatabase: () => checkDatabase(database),
  getAppliedSchemaHistory: () => getAppliedSchemaHistory(database),
  auth,
  access: {
    authenticate: (token) => auth.authenticate(token),
    service: accessService,
    root: rootAuthority,
  },
  employeeAccess: {
    authenticate: (token) => auth.authenticate(token),
    service: employeeAccessService,
    root: rootAuthority,
  },
  receiving: {
    authenticate: (token) => auth.authenticate(token),
    service: receivingService,
    garmentReceiving,
    garmentQuality,
    ...(warehouseArrivalQuality?{arrivalControl:new C3CompletedResourceControl(database,hasC3Arrival),
      arrivalClosure:new C3SpecialClosurePersistence(database,projectC3Closure)}:{}),
    garmentQualityFiles: attachments,
    root: rootAuthority,
  },
  cutting: {
    authenticate: (token) => auth.authenticate(token),
    service: cuttingService,
    attachments,
    root: rootAuthority,
  },
  samples: {
    authenticate: (token) => auth.authenticate(token),
    service: new SampleReadService(database),
    root: rootAuthority,
  },
  sampleImport: { authenticate: token => auth.authenticate(token), root: rootAuthority, service: new SampleImportService(database, config.dingtalk.corpId, new SampleDisposalService(database, config.dingtalk.corpId, todoProjection)) },
  sampleDisposal: { authenticate: token => auth.authenticate(token), root: rootAuthority, service: new SampleDisposalService(database, config.dingtalk.corpId, todoProjection) },
  sampleWorkflow: {
    authenticate: token => auth.authenticate(token), root: rootAuthority,
    service: new SampleWorkflowService(database, config.dingtalk.corpId, config.todoRuntime.publicBaseUrl ?? "", todoProjection),
  },
  sampleCreation: {
    authenticate: token => auth.authenticate(token), root: rootAuthority,
    service: new SampleCreateService(database, config.dingtalk.corpId), files: sampleFiles, attachments,
  },
  sourcing: {
    authenticate: (token) => auth.authenticate(token),
    service: sourcingService,
    contracts: sourcingContractService,
    contractReturns: new SourcingContractReturnService(database),
    clerkScope: jiashunClerkScope,
    production: sourcingProductionService,
    reporting: new ProductionReportingService(database,undefined,undefined,productionClosure),
    closure: productionClosure,
    dashboard: new ProductionDashboardService(database, new ProductionReportingService(database),undefined,
      pilotMode!=="off"&&config.firstFormalOrderPilotEnabled),
    root: rootAuthority,
  },
  tools: {
    authenticate: (token) => auth.authenticate(token),
    isRootUser: (id) => rootAuthority.isRootUser(id),
    attachments,
    clerkScope: jiashunClerkScope,
    exports: new ExportJobService(database),
    canDownloadBoundAttachment: async (actor, binding) => {
      if (isJiashunClerk(actor.actorRoles)) return jiashunClerkScope.canDownloadBoundAttachment({
        actorId:actor.actorId,actorRoles:actor.actorRoles,authorizationCapability:JIASHUN_FILE_UPLOAD,
        authorizationCapabilities:actor.capabilities,requestId:"jiashun-contract-download",
      },binding);
      const isRoot=await rootAuthority.isRootUser(actor.actorId);
      const effectiveRoles=isRoot && !actor.actorRoles.includes(ROOT_ACTOR_ROLE)
        ? [...actor.actorRoles,ROOT_ACTOR_ROLE]
        : actor.actorRoles;
      if (binding.entityType === "pattern_room_attachment") return patternOrders.canDownload({
        actorId: actor.actorId, actorRoles: effectiveRoles,
        authorizationCapability: "pattern_room:orders:view", authorizationCapabilities: actor.capabilities, requestId: "pattern-attachment-download",
      }, binding);
      if (binding.entityType === "sample_attachment") return sampleFiles.canDownload({
        actorId: actor.actorId, actorRoles: effectiveRoles,
        authorizationCapability: "sample:view_basic", authorizationCapabilities: actor.capabilities, requestId: "sample-attachment-download",
      }, binding);
      if (binding.entityType === "receiving_difference_resolution") {
        return binding.mimeType.startsWith("image/") && effectiveRoles.length > 0;
      }
      if (isRoot && binding.mimeType.startsWith("image/")
        && (binding.entityType === "rework_order" || binding.entityType === "receiving_batch")) return true;
      if (await sourcingService.canDownloadScopedAttachment({
        actorId: actor.actorId,
        actorRoles: effectiveRoles,
        authorizationCapability: "sourcing:view",
        authorizationCapabilities: actor.capabilities,
        requestId: "sourcing-attachment-download",
      }, binding)) return true;
      const businessReader = {
        actorId: actor.actorId,
        actorRoles: effectiveRoles,
        authorizationCapability: "tools:user",
        authorizationCapabilities: actor.capabilities,
        requestId: "attachment-download",
      };
      if (await receivingService.canDownloadBoundAttachment(businessReader, binding)) return true;
      if (await reportingService.canDownloadBasicReworkAttachment(businessReader, binding)) return true;
      if (await reworkBusinessDetailService.canDownloadBoundAttachment(businessReader, binding)) return true;
      if (await reworkService.canDownloadBoundAttachment({ ...actor, actorRoles: effectiveRoles }, binding)) return true;
      return canDownloadWageAttachment(database, actor, binding);
    },
  },
  rework: {
    authenticate: (token) => auth.authenticate(token),
    service: reworkService,
    v2DraftService: reworkV2DraftService,
    v2SubmissionService: reworkV2SubmissionService,
    businessDetailService: reworkBusinessDetailService,
    supplyContextService: reworkSupplyContextService,
    root: rootAuthority,
    attachments,
    inspectionImageExtractor,
    listInitiationOptions: async () => {
      const [directory, suppliers] = await Promise.all([
        employeeAccessService.listDirectory(),
        accessService.listSuppliers(false),
      ]);
      return {
        merchandisers: directory.employees
          .filter((employee) =>
            employee.enabled
            && employee.active
            && employee.employed
            && employee.businessRoles.includes("order_merchandiser"))
          .map((employee) => ({ userId: employee.userId, displayName: employee.displayName })),
        factories: suppliers
          .filter((supplier) => supplier.active && supplier.supplierType === "factory")
          .map((supplier) => ({
            supplierId: supplier.supplierId,
            supplierVersion: supplier.version,
            supplierName: supplier.supplierName,
          })),
      };
    },
    erp: {
      adapter: new DisabledErpAdapter(),
      service: erpIntegrationService,
    },
  },
  processConfiguration: {
    authenticate: (token) => auth.authenticate(token),
    service: processConfigurationService,
    workerPlan: processWorkerPlanService,
    root: rootAuthority,
  },
  workReporting: {
    authenticate: (token) => auth.authenticate(token),
    service: workReportingService,
    root: rootAuthority,
  },
  tailInspection: {
    authenticate: (token) => auth.authenticate(token),
    service: tailInspectionService,
    root: rootAuthority,
  },
  wholeOrderReview: {
    authenticate: (token) => auth.authenticate(token),
    service: wholeOrderReviewService,
    root: rootAuthority,
  },
  responsibilityDetermination: {
    authenticate: (token) => auth.authenticate(token),
    service: responsibilityDeterminationService,
    root: rootAuthority,
  },
  ownFactoryApproval: {
    authenticate: (token) => auth.authenticate(token),
    service: ownFactoryApprovalService,
    root: rootAuthority,
  },
  externalResponsibility: {
    authenticate: (token) => auth.authenticate(token),
    service: externalResponsibilityService,
    root: rootAuthority,
  },
  supplierOnboarding: { authenticate: token => auth.authenticate(token), root: rootAuthority, service: new SupplierOnboardingService(database, todoService) },
  patternRoomPrices: { authenticate: (token) => auth.authenticate(token), service: new PatternRoomPriceService(database), root: rootAuthority },
  patternRoomOrders: { authenticate: (token) => auth.authenticate(token), service: patternOrders, attachments, root: rootAuthority },
  wages: {
    authenticate: (token) => auth.authenticate(token),
    service: wageService,
    exportService: new WageExportService(database),
    root: rootAuthority,
  },
  todos: { authenticate: (token) => auth.authenticate(token), service: todoService,root:rootAuthority,
    transferContractReconciliation:new SourcingTransferContractReconciliation(database),
    sourcingReconciliation:new SourcingTodoReconciliationService(database,todoService) },
  reporting: {
    authenticate: (token) => auth.authenticate(token),
    service: reportingService,
    exportService: new ReportExportService(reportingService, database, config.gitSha),
    root: rootAuthority,
  },
  adminAudit: { authenticate: (token) => auth.authenticate(token), service: new AdminAuditService(database) },
  adminConsole: {
    authenticate: (token) => auth.authenticate(token),
    service: new AdminConsoleService(database),
    root: rootAuthority,
  },
});
registerDatabasePoolErrorHandler(database, app.log);

const runtimeOperationalMonitor = new RuntimeOperationalMonitor(database, app.log);

const todoProvider = config.todoRuntime.deliveryEnabled
  ? new OfficialDingTalkTodoProvider({
      appKey: config.dingtalk.h5AppKey,
      appSecret: config.dingtalk.h5AppSecret,
      agentId: config.dingtalk.h5AgentId!,
      nodeEnv: config.nodeEnv,
    })
  : undefined;
const todoRuntime = new TodoRuntimeLifecycle(database, {
  enabled: config.todoRuntime.enabled,
  deliveryEnabled: config.todoRuntime.deliveryEnabled,
  timingEnabled: config.todoRuntime.timingEnabled,
  ...(config.todoRuntime.publicBaseUrl
    ? { todoPublicBaseUrl: config.todoRuntime.publicBaseUrl }
    : {}),
  ...(config.todoRuntime.actorId ? { runtimeActorId: config.todoRuntime.actorId } : {}),
  deliveryIntervalMs: config.todoRuntime.deliveryIntervalMs,
  timingIntervalMs: config.todoRuntime.timingIntervalMs,
  ...(todoProvider ? { provider: todoProvider } : {}),
  logger: app.log,
});

const ATTACHMENT_CLEANUP_INTERVAL_MS = 6 * 60 * 60 * 1000;
let attachmentCleanupTimer: ReturnType<typeof setInterval> | undefined;
let attachmentCleanup: Promise<void> | undefined;
let contractResume: Promise<void> | undefined;
const backgroundAbort = new AbortController();
const runAttachmentCleanup = async (): Promise<void> => {
  try {
    const result = await attachments.cleanupExpiredUnbound();
    if (result.candidates > 0) {
      app.log.info({ attachmentCleanup: result }, "expired unbound attachment cleanup completed");
    }
  } catch {
    app.log.warn("expired unbound attachment cleanup failed");
  }
};

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  app.log.info({ signal }, "graceful shutdown started");
  const requestsDrained = app.close();
  backgroundAbort.abort();
  if (attachmentCleanupTimer) clearInterval(attachmentCleanupTimer);
  await runtimeOperationalMonitor.stop();
  await todoRuntime.stop();
  await attachmentCleanup;
  await contractResume;
  await requestsDrained;
  backgroundLease?.close();
  await database.end();
}

process.once("SIGTERM", () => void shutdown("SIGTERM"));
process.once("SIGINT", () => void shutdown("SIGINT"));

const startBackground = (): void => {
  contractResume = sourcingContractService.resumePendingContracts(50, backgroundAbort.signal).catch(error => {
    app.log.warn({ err: error }, "pending contract resume failed");
  });
  runtimeOperationalMonitor.start();
  todoRuntime.start();
  const cleanup = (): void => {
    if (attachmentCleanup || shuttingDown) return;
    attachmentCleanup = runAttachmentCleanup().finally(() => { attachmentCleanup = undefined; });
  };
  cleanup();
  attachmentCleanupTimer = setInterval(cleanup, ATTACHMENT_CLEANUP_INTERVAL_MS);
  attachmentCleanupTimer.unref();
};
const backgroundLease = process.env.DX_REWORK_BACKGROUND_LOCK
  ? new BackgroundLease(process.env.DX_REWORK_BACKGROUND_LOCK, startBackground, error => {
      app.log.fatal({ err: error }, "background lease failed");
      void shutdown("background lease failure");
    })
  : undefined;

try {
  await app.listen({ host: config.host, port: config.port });
  if (backgroundLease) backgroundLease.acquire();
  else startBackground();
} catch (error: unknown) {
  app.log.fatal({ err: error }, "API startup failed");
  backgroundAbort.abort();
  await runtimeOperationalMonitor.stop();
  await todoRuntime.stop();
  await attachmentCleanup;
  await contractResume;
  await app.close();
  backgroundLease?.close();
  await database.end();
  process.exitCode = 1;
}
