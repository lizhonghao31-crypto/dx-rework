import type {JourneyDiagnostic} from './platform/journey-diagnostic.js';
import { publicErrorMessage } from "./platform/public-error-message.js";
import {isDigitalProductionReadRequest} from '@dx-rework/contracts/digital-production-read-requests';
import {registerAcceptanceClockRoutes} from './acceptance-clock/routes.js';
import type {AcceptanceClockRuntime} from './acceptance-clock/runtime.js';
import { configureChineseValidation } from "@dx-rework/contracts/validation-language";
import { registerDigitalIdentityRoutes, type DigitalIdentityDependencies } from "./production-platform/identity-routes.js";
import { registerMemberModuleHttpGuard } from "./access/member-module-http.js";
import { registerPmcReadonlyHttpGuard } from "./access/pmc-readonly-http.js";
import { registerSupplierOnboardingRoutes, type SupplierOnboardingDependencies } from "./access/supplier-onboarding-routes.js";
import { registerPatternRoomPriceRoutes, type PatternRoomPriceDependencies } from "./pattern-room/price-routes.js";
import { registerPatternRoomOrderRoutes, type PatternRoomOrderDependencies } from "./pattern-room/order-routes.js";
import {registerOperationDiagnostics,type DiagnosticRecord} from "./platform/operation-diagnostics.js";
import { registerRequestOutcomeObservability } from "./platform/runtime-observability.js";
import { registerBrowserMutationOriginGuard } from "./platform/browser-request-protection.js";
import {registerSampleImportRoutes,type SampleImportDependencies} from "./samples/sample-import-routes.js";
import {registerSampleDisposalRoutes,type SampleDisposalDependencies} from "./samples/sample-disposal-routes.js";
import { randomUUID } from "node:crypto";
import { registerSampleWorkflowRoutes, type SampleWorkflowDependencies } from "./samples/sample-workflow-routes.js";
import { registerSampleReadRoutes, type SampleReadHttpDependencies } from "./samples/sample-read-routes.js";
import { registerSampleCreateRoutes, type SampleCreateHttpDependencies } from "./samples/sample-create-routes.js";

import type { AppConfig } from "@dx-rework/config";
import type {
  ErrorResponse,
  LiveHealthResponse,
  ReadyHealthResponse,
  VersionResponse,
} from "@dx-rework/contracts";
import Fastify, { type FastifyInstance } from "fastify";

import type { AppliedSchemaState } from "./platform/database.js";
import { ApplicationError } from "./platform/errors.js";
import { registerAuthRoutes } from "./auth/routes.js";
import type { AuthService } from "./auth/service.js";
import { authenticateForRequest } from "./auth/request-identity-context.js";
import { AuthDeniedError } from "./auth/service.js";
import { EXPECTED_SCHEMA_VERSION, migrationHistoriesMatch } from "./platform/schema-version.js";
import { registerToolsRoutes, type ToolsHttpDependencies } from "./tools/routes.js";
import { registerAccessRoutes, type AccessHttpDependencies } from "./access/routes.js";
import {registerAuxiliaryCatalogRoutes} from './access/auxiliary-catalog-routes.js';
import { registerDataExportAuthorizationRoutes } from "./access/data-export-authorization-routes.js";
import { redactPermissionSensitivePayload } from "./access/permission-sensitive-field-policy.js";
import {
  registerEmployeeAccessRoutes,
  type EmployeeAccessHttpDependencies,
} from "./access/employee-access-routes.js";
import { registerReceivingRoutes, type ReceivingHttpDependencies } from "./receiving/receiving-routes.js";
import { registerCuttingRoutes, type CuttingHttpDependencies } from "./cutting/cutting-routes.js";
import { registerSourcingRoutes, type SourcingHttpDependencies } from "./sourcing/sourcing-routes.js";
import { registerReworkRoutes, type ReworkHttpDependencies } from "./rework/routes.js";
import {
  registerProcessConfigurationRoutes,
  type ProcessConfigurationHttpDependencies,
} from "./rework/process-configuration-routes.js";
import { registerWorkReportingRoutes, type WorkReportingHttpDependencies } from "./rework/work-reporting-routes.js";
import { registerTailInspectionRoutes, type TailInspectionHttpDependencies } from "./rework/tail-inspection-routes.js";
import { registerWholeOrderReviewRoutes, type WholeOrderReviewHttpDependencies } from "./rework/whole-order-review-routes.js";
import { registerResponsibilityDeterminationRoutes, type ResponsibilityDeterminationHttpDependencies } from "./rework/responsibility-determination-routes.js";
import { registerOwnFactoryApprovalRoutes, type OwnFactoryApprovalHttpDependencies } from "./rework/own-factory-approval-routes.js";
import { registerExternalResponsibilityRoutes, type ExternalResponsibilityHttpDependencies } from "./rework/external-responsibility-routes.js";
import { registerWageRoutes, type WageHttpDependencies } from "./wages/wage-routes.js";
import { registerTodoRoutes, type TodoHttpDependencies } from "./todos/routes.js";
import { registerManagementReportingRoutes, type ManagementReportingHttpDependencies } from "./reporting/management-reporting-routes.js";
import { registerAdminAuditRoutes, type AdminAuditHttpDependencies } from "./admin-audit-routes.js";
import { registerAdminConsoleRoutes, type AdminConsoleHttpDependencies } from "./admin-console-routes.js";

export type AppDependencies = Readonly<{
  config: AppConfig;
  journeyDiagnostic?: JourneyDiagnostic;
  checkDatabase: () => Promise<void>;
  getAppliedSchemaHistory: () => Promise<AppliedSchemaState[] | null>;
  auth?: AuthService;
  acceptanceClock?: AcceptanceClockRuntime;
  digitalIdentity?: DigitalIdentityDependencies;
  tools?: ToolsHttpDependencies;
  access?: AccessHttpDependencies;
  employeeAccess?: EmployeeAccessHttpDependencies;
  receiving?: ReceivingHttpDependencies;
  cutting?: CuttingHttpDependencies;
  sourcing?: SourcingHttpDependencies;
  samples?: SampleReadHttpDependencies;
  sampleCreation?: SampleCreateHttpDependencies;
  sampleImport?: SampleImportDependencies;
  sampleDisposal?: SampleDisposalDependencies;
  sampleWorkflow?: SampleWorkflowDependencies;
  rework?: ReworkHttpDependencies;
  processConfiguration?: ProcessConfigurationHttpDependencies;
  workReporting?: WorkReportingHttpDependencies;
  tailInspection?: TailInspectionHttpDependencies;
  wholeOrderReview?: WholeOrderReviewHttpDependencies;
  responsibilityDetermination?: ResponsibilityDeterminationHttpDependencies;
  ownFactoryApproval?: OwnFactoryApprovalHttpDependencies;
  externalResponsibility?: ExternalResponsibilityHttpDependencies;
  supplierOnboarding?: SupplierOnboardingDependencies;
  patternRoomPrices?: PatternRoomPriceDependencies;
  patternRoomOrders?: PatternRoomOrderDependencies;
  wages?: WageHttpDependencies;
  todos?: TodoHttpDependencies;
  reporting?: ManagementReportingHttpDependencies;
  adminAudit?: AdminAuditHttpDependencies;
  operationDiagnostics?: (row: DiagnosticRecord) => Promise<void>;
  adminConsole?: AdminConsoleHttpDependencies;
}>;

const SAFE_REQUEST_ID = /^[A-Za-z0-9._:-]{1,128}$/;

const permissionCookieToken = (cookieHeader: string | undefined): string | undefined =>
  cookieHeader
    ?.split(";")
    .map((value) => value.trim())
    .find((value) => value.startsWith("dx_rework_session="))
    ?.slice("dx_rework_session=".length);

export function serializeRequestForLog(request: { id?: string; method?: string; url?: string }): Record<string, string | undefined> {
  return {
    requestId: request.id,
    method: request.method,
    path: request.url?.split("?", 1)[0],
  };
}

export function buildApp(dependencies: AppDependencies): FastifyInstance {
  configureChineseValidation();
  const { config } = dependencies;
  const app = Fastify({
    trustProxy: (address) => address === "127.0.0.1" || address === "::1" || address === "::ffff:127.0.0.1",
    logger:
      config.nodeEnv === "test"
        ? false
        : {
            level: config.logLevel,
            serializers: { req: serializeRequestForLog },
            redact: {
              paths: [
                "req.headers.authorization",
                "req.headers.cookie",
                "res.headers.set-cookie",
                "databaseUrl",
                "password",
                "token",
                "secret",
              ],
              censor: "[REDACTED]",
            },
          },
    genReqId: (request) => {
      const incoming = request.headers["x-request-id"];
      return typeof incoming === "string" && SAFE_REQUEST_ID.test(incoming) ? incoming : randomUUID();
    },
  });

  dependencies.journeyDiagnostic?.register(app);

  registerBrowserMutationOriginGuard(app, new URL(config.dingtalk.qrRedirectUri).origin);

  if(dependencies.acceptanceClock){
    if(config.nodeEnv==='production'||!config.acceptanceLab.enabled||!dependencies.auth||!dependencies.digitalIdentity)throw new Error('Acceptance clock is unavailable in this server configuration');
    registerAcceptanceClockRoutes(app,dependencies.acceptanceClock,dependencies.auth,dependencies.digitalIdentity.root);
  }else{
    app.addHook('onRequest',async request=>{
      if(request.headers['x-acceptance-scenario']!==undefined)throw new ApplicationError('ACCEPTANCE_ISOLATION','本运行环境不接受测试场景请求',403);
    });
  }

  if (dependencies.auth) {
    registerMemberModuleHttpGuard(app, (token, context) => dependencies.auth!.authenticate(token, context));
    registerPmcReadonlyHttpGuard(app, (token, context) => dependencies.auth!.authenticate(token, context), id => dependencies.access?.root.isRootUser(id) ?? Promise.resolve(false));
    app.addHook("onResponse", async request => { dependencies.auth!.releaseRequestIdentity(request); });
  }

  if (dependencies.operationDiagnostics) registerOperationDiagnostics(app,dependencies.operationDiagnostics);

  registerRequestOutcomeObservability(app);

  app.addHook("onRequest", async (request, reply) => {
    void reply.header("x-request-id", request.id);
  });

  if (dependencies.access) {
    app.addHook("preSerialization", async (request, reply, payload) => {
      const path = request.url.split("?", 1)[0] ?? request.url;
      const sensitiveResponse = path === "/master-data/suppliers"
        || path.startsWith("/master-data/suppliers/")
        || path === "/sourcing"
        || path.startsWith("/sourcing/");
      if (!sensitiveResponse || reply.statusCode >= 400) return payload;

      const user = await authenticateForRequest(dependencies.access!.authenticate, permissionCookieToken(request.headers.cookie), request, "response");
      const isRoot = await dependencies.access!.root.isRootUser(user.id);
      return redactPermissionSensitivePayload(path, payload, user.businessRoles ?? [], isRoot);
    });
  }

  app.get<{ Reply: LiveHealthResponse }>("/health/live", async () => ({
    status: "ok",
    service: config.serviceName,
    timestamp: new Date().toISOString(),
  }));

  if (dependencies.auth) {
    registerAuthRoutes(app, dependencies.auth, {
      secureCookie: config.sessionCookieSecure,
      ttlSeconds: config.sessionTtlSeconds,
      appBasePath: config.appBasePath,
      corpId: config.dingtalk.corpId,
      mobileClientId: config.dingtalk.h5AppKey,
      webClientId: config.dingtalk.webClientId,
      qrRedirectUri: config.dingtalk.qrRedirectUri,
      ...(dependencies.access ? {
        isRootUser: (userId: string) => dependencies.access!.root.isRootUser(userId),
      } : {}),
    });
  }
  if (dependencies.digitalIdentity) {
    const publicOrigin=new URL(config.todoRuntime.publicBaseUrl??config.dingtalk.qrRedirectUri).origin;
    registerDigitalIdentityRoutes(app,dependencies.digitalIdentity,new URL(`${config.appBasePath}api`,publicOrigin).href);
  }
  if (dependencies.tools) registerToolsRoutes(app, dependencies.tools);
  if (dependencies.access) {
    registerAccessRoutes(app, dependencies.access);
    if(dependencies.access.auxiliaryCatalog)registerAuxiliaryCatalogRoutes(app,{authenticate:dependencies.access.authenticate,root:dependencies.access.root,service:dependencies.access.auxiliaryCatalog});
    registerDataExportAuthorizationRoutes(app, dependencies.access);
  }
  if (dependencies.employeeAccess) registerEmployeeAccessRoutes(app, dependencies.employeeAccess);
  if (dependencies.receiving) registerReceivingRoutes(app, dependencies.receiving);
  if (dependencies.cutting) registerCuttingRoutes(app, dependencies.cutting);
  if (dependencies.sourcing) registerSourcingRoutes(app, dependencies.sourcing);
  if (dependencies.samples) registerSampleReadRoutes(app, dependencies.samples);
  if (dependencies.sampleImport) registerSampleImportRoutes(app, dependencies.sampleImport);
  if (dependencies.sampleDisposal) registerSampleDisposalRoutes(app, dependencies.sampleDisposal);
  if (dependencies.sampleWorkflow) registerSampleWorkflowRoutes(app, dependencies.sampleWorkflow);
  if (dependencies.sampleCreation) registerSampleCreateRoutes(app, dependencies.sampleCreation);
  if (dependencies.rework) registerReworkRoutes(app, dependencies.rework);
  if (dependencies.processConfiguration) {
    registerProcessConfigurationRoutes(app, dependencies.processConfiguration);
  }
  if (dependencies.workReporting) registerWorkReportingRoutes(app, dependencies.workReporting);
  if (dependencies.tailInspection) registerTailInspectionRoutes(app, dependencies.tailInspection);
  if (dependencies.wholeOrderReview) registerWholeOrderReviewRoutes(app, dependencies.wholeOrderReview);
  if (dependencies.responsibilityDetermination) registerResponsibilityDeterminationRoutes(app, dependencies.responsibilityDetermination);
  if (dependencies.ownFactoryApproval) registerOwnFactoryApprovalRoutes(app, dependencies.ownFactoryApproval);
  if (dependencies.externalResponsibility) registerExternalResponsibilityRoutes(app, dependencies.externalResponsibility);
  if (dependencies.supplierOnboarding) registerSupplierOnboardingRoutes(app, dependencies.supplierOnboarding);
  if (dependencies.patternRoomPrices) registerPatternRoomPriceRoutes(app, dependencies.patternRoomPrices);
  if (dependencies.patternRoomOrders) registerPatternRoomOrderRoutes(app, dependencies.patternRoomOrders);
  if (dependencies.wages) registerWageRoutes(app, dependencies.wages);
  if (dependencies.todos) registerTodoRoutes(app, dependencies.todos);
  if (dependencies.reporting) registerManagementReportingRoutes(app, dependencies.reporting);
  if (dependencies.adminAudit) registerAdminAuditRoutes(app, {
    ...dependencies.adminAudit,
    root: dependencies.adminAudit.root ?? dependencies.access?.root,
  });
  if (dependencies.adminConsole) registerAdminConsoleRoutes(app, dependencies.adminConsole);

  app.get<{ Reply: ReadyHealthResponse }>("/health/ready", async (_request, reply) => {
    if (process.env.DX_REWORK_BACKGROUND_LOCK) reply.header('X-Dx-Release-Protocol', '2');
    try {
      await dependencies.checkDatabase();
      const schemaHistory = await dependencies.getAppliedSchemaHistory();
      const schemaCurrent = schemaHistory !== null && migrationHistoriesMatch(schemaHistory);
      const response: ReadyHealthResponse = {
        status: schemaCurrent ? "ready" : "not_ready",
        service: config.serviceName,
        checks: {
          database: "up",
          schema: schemaCurrent ? "current" : "drift",
        },
        timestamp: new Date().toISOString(),
      };
      return schemaCurrent ? response : reply.code(503).send(response);
    } catch (error: unknown) {
      app.log.warn({ err: error }, "readiness dependency check failed");
      return reply.code(503).send({
        status: "not_ready",
        service: config.serviceName,
        checks: { database: "down", schema: "unavailable" },
        timestamp: new Date().toISOString(),
      });
    }
  });

  app.get<{ Reply: VersionResponse }>("/version", async () => {
    let schemaHistory: AppliedSchemaState[] | null = null;
    try {
      schemaHistory = await dependencies.getAppliedSchemaHistory();
    } catch (error: unknown) {
      app.log.warn({ err: error }, "schema version lookup failed");
    }
    return {
      service: config.serviceName,
      gitSha: config.gitSha,
      buildTime: config.buildTime,
      schemaVersion: schemaHistory?.at(-1)?.version ?? null,
      expectedSchemaVersion: EXPECTED_SCHEMA_VERSION,
    };
  });

  app.setNotFoundHandler(async (request, reply) => {
    const response: ErrorResponse = {
      error: {
        code: "NOT_FOUND",
        message: "请求的资料不存在",
        requestId: request.id,
      },
    };
    return reply.code(404).send(response);
  });

  app.setErrorHandler(async (error, request, reply) => {
    // Use the registered route, not a caller-supplied header or path suffix.
    // The original authorization and business command boundaries stay intact.
    const reading=isDigitalProductionReadRequest(request.method,request.routeOptions.url??'');
    const known = error instanceof ApplicationError;
    const denied = error instanceof AuthDeniedError;
    const frameworkStatusCode = typeof error === "object"
      && error !== null
      && "statusCode" in error
      && typeof error.statusCode === "number"
      && error.statusCode >= 400
      && error.statusCode < 500
      ? error.statusCode
      : null;
    const frameworkClientError = !known && !denied && frameworkStatusCode !== null;
    const statusCode = known ? error.statusCode : denied ? error.code === "AUTH_BUSY" ? 429 : 401 : frameworkStatusCode ?? 500;
    if (denied && error.code === "AUTH_BUSY") reply.header("retry-after", "1");
    if (statusCode >= 500) {
      request.log.error({ err: error }, "request failed");
    }
    const response: ErrorResponse = {
      error: {
        code: known || denied ? error.code : frameworkClientError ? "VALIDATION_ERROR" : "INTERNAL_ERROR",
        message: known || denied ? publicErrorMessage(error,statusCode,reading?'read':'write') : frameworkClientError ? "请求格式不正确，请检查填写内容" : reading?"资料读取未完成，请重新读取；仍失败时请管理员按请求编号核查":"原提交结果尚未确认，请先核对原记录，不要重复提交；仍不明确时请管理员按请求编号核查",
        requestId: request.id,
      },
    };
    return reply.code(statusCode).send(response);
  });

  return app;
}
