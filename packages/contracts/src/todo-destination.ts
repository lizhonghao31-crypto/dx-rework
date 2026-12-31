import {TodoRouteDescriptorSchema,type TodoRouteDescriptor} from "./todos.js";
type ReceiptAnchor="receipts"|"packing"|"special-closure"|`receipt-${string}`|`line-${string}`|`packing-${string}`;
export function orderReceiptDestination(order:string,anchor:ReceiptAnchor,todo?:string):string {
  const query=new URLSearchParams({...(todo?{todo}:{}),order});
  return `/ui/digital-production?${query}#${anchor}`;
}
export function garmentReceiptDestination(orderId:string,receipt:NonNullable<TodoRouteDescriptor["garmentQuality"]>,todo?:string):string {
  const query=new URLSearchParams({...(todo?{todo}:{}),workspace:"quality",kind:"garment",
    qualityReceipt:receipt.receiptId,qualityQuantityVersion:receipt.quantityVersion,orderId});
  return `/ui/digital-production?${query}`;
}

/** Validated destination shared by API notifications and browser todos. */
export function todoDestination(descriptor:TodoRouteDescriptor):string {
  const route = TodoRouteDescriptorSchema.parse(descriptor);
  const fallback = `/ui/tasks/${route.reworkOrderId ?? route.entityId}`;
  let path: string;
  const query = new URLSearchParams({ todo: route.todoId });

  switch (route.routeName) {
    case "rework_detail":
      path = fallback;
      if (route.tab) query.set("node", route.tab);
      break;
    case "process_configuration":
      path = `/ui/my-tasks/${route.todoId}`;
      break;
    case "whole_order_review":
      path = "/ui/work-reporting";
      query.set("rework", route.reworkOrderId ?? route.entityId);
      break;
    case "wage_period_detail":
      path = `/ui/wages/${route.entityId}`;
      break;
    case "digital_bulk_washing":
      path = "/ui/digital-production";
      query.set("factory",route.entityId);
      query.set("factoryAction","washing");
      break;
    case "digital_factory_progress":
      path = "/ui/digital-production";
      query.set("factory", route.entityId);
      query.set("factoryAction", "productionProgress");
      if(route.factoryDecisionId)query.set("factoryDecisionId",route.factoryDecisionId);
      break;
    case "digital_source_material_investment":
    case "digital_order_material_investment":
      path = "/ui/digital-production";
      query.set(route.routeName === "digital_source_material_investment" ? "materialSource" : "materialOrder", route.entityId);
      break;
    case "digital_bulk_preparation":
      path = "/ui/digital-production";
      query.set("bulk", route.entityId);
      break;
    case "digital_production_instruction":
      path = "/ui/digital-production";
      query.set("instruction", route.entityId);
      if (route.developmentRound) query.set("instructionVersion", String(route.developmentRound));
      break;
    case "digital_short_lead":
      path = "/ui/digital-production";
      query.set("shortLead", route.entityId);
      break;
    case "cost_review":
      path = "/ui/finance/cost-reviews";
      query.set("review",route.entityId);
      break;
    case "digital_secondary_craft_order":
    case "digital_secondary_craft_source":
      path="/ui/secondary-craft-quotation";
      query.set("kind",route.routeName==="digital_secondary_craft_order"?"order":"source");
      query.set("id",route.entityId);
      if(route.craftRowId)query.set("craft",route.craftRowId);
      break;
    case "digital_order_time":
      path = "/ui/digital-production";
      query.set("timeRequest", route.entityId);
      break;
    case "digital_development_arrangement":
      path = "/ui/digital-production";
      query.set("arrangement", route.entityId);
      if(route.developmentRound)query.set("round",String(route.developmentRound));
      break;
    case "digital_development":
      path = "/ui/digital-production";
      query.set("development", route.entityId);
      if(route.craftReviewStepId){
        query.set("workspace","designer");query.set("section","workspace");
        query.set("craftReview",route.craftReviewStepId);
      }else if(route.developmentRound)query.set("round",String(route.developmentRound));
      break;
    case "digital_production_closure":
      // The stored task key survives. A generic old task cannot select a receipt.
      return route.garmentQuality
        ? garmentReceiptDestination(route.entityId,route.garmentQuality,route.todoId)
        : orderReceiptDestination(route.entityId,"receipts",route.todoId);
    case "digital_production_task":
      path = "/ui/digital-production";
      query.set("task", route.entityId);
      break;
    case "production_detail":
      path = `/ui/production-dashboard/${route.entityId}`;
      if (route.factoryDecisionId) query.set("factoryDecisionId", route.factoryDecisionId);
      break;
    case "supplier_onboarding":
      path = `/ui/suppliers/requests/${route.entityId}`;
      break;
    case "pattern_room_order":
      path = `/ui/pattern-room/orders/${route.entityId}`;
      if (route.roundId) query.set("round", route.roundId);
      break;
    case "sample_detail":
      path = `/ui/samples/${route.entityId}`;
      break;
    case "sourcing_detail":
      path = `/ui/sourcing/orders/${route.entityId}`;
      if (route.tab === "contract_return") query.set("section", "contract-return");
      if (route.contractReturn) query.set("contractDocumentId",route.contractReturn.documentId);
      if (route.transferContract) query.set("contractDocumentId",route.transferContract.documentId);
      break;
    case "responsibility_detail":
    case "own_factory_approval":
    case "external_responsibility_detail":
      path = fallback;
      query.set("tab", route.tab ?? route.routeName.replace("_detail", ""));
      break;
  }
  return `${path}?${query.toString()}`;
}
