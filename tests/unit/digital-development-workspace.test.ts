import { describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { JOURNEY_NODES, JOURNEY_STAGES, type JourneyNode, type OrderJourney } from "@dx-rework/contracts/digital-production-journey";
import { DevelopmentWorkspaceFilterSchema, PatternWorkspaceFilterSchema,PATTERN_GROUPS,PATTERN_LANES } from "@dx-rework/contracts/digital-development-workspace";
import { DevelopmentWorkspaceQuery, developmentView, patternTasks } from "../../apps/api/src/production-platform/development-workspace-query.js";
import {prioritizeWithinRushGroups} from '../../apps/api/src/production-platform/development-order-rush.js';
import type { DigitalJourneyQuery } from "../../apps/api/src/production-platform/journey-query.js";
import type { TrustedActorContext } from "../../apps/api/src/tools/repositories.js";
import { developmentWorkspaceReturnUrl } from "../../apps/web/src/development-workspace-return.js";
import {initialAnalysisContext,analysisContextQuery} from '../../apps/web/src/digital-analysis-workspace-model.js';

const node = (key: string, state: JourneyNode["state"] = "active", patch: Partial<JourneyNode> = {}): JourneyNode => {
  const definition = JOURNEY_NODES.find(node => node.key === key)!;
  const id = randomUUID();
  return {key, instanceId: id, label: definition.label, stage: definition.stage, state, round: 1, occurrence: 1, current: true, owner: null, operator: null, assignmentHistory: [], expectedAt: null, expectedKind: "unset", expectedPrecision: "missing", actualAt: null, actualQuality: "missing", enteredAt: null, sla: "not_started", completionResult: null, overdueSeconds: null, risks: [], blockers: [], records: [{domain: "task", id, url: `/ui/digital-production?task=${id}`, mode: "handle", version: 1, lineId: null}], inheritedFrom: null, countsInProgress: definition.count, unavailableReason: null, ...patch};
};
const journey = (nodes: JourneyNode[], patch: Partial<OrderJourney> = {}): OrderJourney => ({id: randomUUID(), sourceId: randomUUID(), orderId: null, designStyleNo: "TEST-view", temporaryStyleNo: null, customer: "PD", category: "上衣", designer: "TEST", styleName: null, merchandisers: [], orderNumbers: [], createdAt: "2026-10-01T00:00:00Z", deliveryDate: null, selectedRound: 1, adoptedRound: null, sourceVersion: 1, instructionVersion: null, lines: [], links: [], stages: JOURNEY_STAGES.map(stage => ({...stage, state: "active", nodes: nodes.filter(node => node.stage === stage.key)})), progress: {development: null, bulk: null}, hitReasons: [], ...patch});
const actor: TrustedActorContext = {actorId: randomUUID(), actorRoles: ["sample_designer"], authorizationCapability: "pattern_room:orders:create", authorizationCapabilities: ["pattern_room:orders:create"], requestId: "TEST-workspace"};

it('prioritizes urgent work only within the same actionable group, preserving waiting and normal relative order',()=>{
 const rows=[
  {name:'普通纸样 1',group:'paper',rush:false},{name:'待前置',group:null,rush:true},
  {name:'普通裁板',group:'cutting',rush:false},{name:'普通纸样 2',group:'paper',rush:false},
  {name:'急单纸样',group:'paper',rush:true},{name:'急单裁板',group:'cutting',rush:true},
 ];
 expect(prioritizeWithinRushGroups(rows,row=>row.group,row=>row.rush).map(row=>row.name)).toEqual([
  '急单纸样','待前置','急单裁板','普通纸样 1','普通纸样 2','普通裁板',
 ]);
});

describe("pattern task business observation",()=>{
  it("retains each original journey clock across mixed board rows, previews and risks while list snapshot stays real",async()=>{
    const wall="2026-10-27T19:36:00.000Z",times=["2026-10-20T09:57:00.000Z",wall,"2026-11-01T09:57:00.000Z"];
    const items=times.map(asOf=>journey([node("development_sewing","active",{owner:{id:actor.actorId,name:"TEST师傅"},risks:["overdue"]})],{asOf}));
    const query=new DevelopmentWorkspaceQuery({list:async()=>({asOf:wall,items})} as unknown as DigitalJourneyQuery);
    const result=await query.pattern({...actor,actorRoles:["development_clerk"]},PatternWorkspaceFilterSchema.parse({scope:"all"}));
    expect(result.asOf).toBe(wall);
    for(const rows of [result.items,result.boardPreview!,result.risks!])expect(rows.map(row=>Reflect.get(row,"asOf"))).toEqual(times);
    expect(result.total).toBe(3);expect(result.archiveTotal).toBe(3);
  });
});

describe("bulk paper tasks share the read-only workroom projection", () => {
  it("previews three recent tasks in every full-range lane without changing totals or full-lane paging",async()=>{
    const items=Array.from({length:19},(_,index)=>journey(PATTERN_LANES.map(lane=>node(PATTERN_GROUPS.find(group=>group.key===lane.groups[0])!.nodes[0],"active",{owner:{id:actor.actorId,name:"TEST师傅"}})),{designStyleNo:`TEST-newest-${index}`}));
    const query=new DevelopmentWorkspaceQuery({list:async()=>({asOf:"TEST",items})} as unknown as DigitalJourneyQuery);
    const manager={...actor,actorRoles:["development_clerk"]};
    const overview=await query.pattern(manager,PatternWorkspaceFilterSchema.parse({scope:"all"}));
    expect(overview.total).toBe(19*6);expect(overview.archiveTotal).toBe(19);expect(overview.items).toHaveLength(15);expect(overview.boardPreview).toHaveLength(18);
    for(const lane of PATTERN_LANES){
      const preview=overview.boardPreview!.filter(task=>(lane.groups as readonly string[]).includes(task.group));
      expect(preview.map(task=>task.designStyleNo)).toEqual(["TEST-newest-0","TEST-newest-1","TEST-newest-2"]);
      expect(lane.groups.reduce((total,group)=>total+overview.counts[group],0)).toBe(19);
      const page2=await query.pattern(manager,PatternWorkspaceFilterSchema.parse({scope:"all",lane:lane.key,page:2}));
      expect(page2.total).toBe(19);expect(page2.items).toHaveLength(4);expect(page2.items[0]?.designStyleNo).toBe("TEST-newest-15");
    }
    const mine=await query.pattern({...actor,actorRoles:["pattern_room_worker"]},PatternWorkspaceFilterSchema.parse({search:"newest-0"}));
    expect(mine.total).toBe(6);expect(mine.boardPreview).toHaveLength(6);expect(mine.boardPreview!.every(task=>task.node.owner?.id===actor.actorId)).toBe(true);
  });
  it("keeps development defaults, counts authorized bulk task IDs before paging, and omits fact-only markers", async () => {
    const owner = {id:actor.actorId,name:"TEST师傅"};
    const paper=node("development_pattern","active",{owner});
    const bulk=Array.from({length:23},()=>node("bulk_pattern","pending",{owner,enteredAt:null,sla:"not_started",risks:["due_soon"]}));
    const marker=node("bulk_marker","pending",{instanceId:"fact:marker",records:[]});
    const items=[journey([paper]),journey([...bulk,marker],{orderId:randomUUID()})];
    const query=new DevelopmentWorkspaceQuery({list:async()=>({asOf:"TEST",items})} as unknown as DigitalJourneyQuery);
    const manager={...actor,actorRoles:["pattern_room_supervisor"]};
    const original=await query.pattern(manager,PatternWorkspaceFilterSchema.parse({scope:"all"}));
    expect(original.total).toBe(1);expect(original.items[0]?.node).toEqual(paper);
    const result=await query.pattern(manager,PatternWorkspaceFilterSchema.parse({business:"bulk",scope:"all",page:2}));
    expect(result.total).toBe(23);expect(result.counts.pattern).toBe(23);expect(result.riskCounts.pattern.dueSoon).toBe(23);
    expect(result.items.map(item=>item.node.instanceId)).toEqual(bulk.slice(15).map(item=>item.instanceId));
    expect(result.items[0]?.node).toEqual(bulk[15]);expect(result.items[0]?.node.enteredAt).toBeNull();
    const combined=await query.pattern(manager,PatternWorkspaceFilterSchema.parse({business:"all",scope:"all"}));expect(combined.total).toBe(24);
    const worker={...actor,actorRoles:["pattern_room_worker"]};
    expect((await query.pattern(worker,PatternWorkspaceFilterSchema.parse({business:"bulk"}))).total).toBe(23);
    await expect(query.pattern(worker,PatternWorkspaceFilterSchema.parse({business:"bulk",scope:"all"}))).rejects.toMatchObject({statusCode:403});
  });
});

describe("development workspaces preserve original business facts", () => {
  it("uses publication/route facts for views, keeps inherited completion and separates a certain order from sample approval", () => {
    expect(developmentView(journey([]))).toBe("draft");
    const published = node("development_publish", "completed");
    expect(developmentView(journey([published, node("development_pattern", "pending")]))).toBe("developing");
    expect(developmentView(journey([published, node("development_pattern", "inherited", {countsInProgress: false}), node("development_shipping", "completed")]))).toBe("awaiting_order");
    const ordered = journey([node("development_publish", "uncreated"), node("customer_sample", "uncreated")], {orderId: randomUUID()});
    expect(developmentView(ordered)).toBe("ordered");
    expect(ordered.stages.flatMap(stage => stage.nodes).find(node => node.key === "customer_sample")?.state).toBe("uncreated");
  });
  it("keeps live review, external paper and pre-wash tasks on their own board lanes", async () => {
    const groups = {
      development_size_review: "pattern", development_external_pattern: "pattern",
      development_pre_wash_check: "washing",
    };
    const rows = Object.keys(groups).map(key => node(key, "active", {owner: {id: actor.actorId, name: "TEST"}}));
    const other = node("development_size_review", "active", {owner: {id: randomUUID(), name: "TEST other"}});
    const items = [journey([...rows, other, node("development_size_review", "cancelled"),
      node("development_external_pattern", "uncreated"), node("development_positioning", "active", {current: false}),
      node("development_pre_wash_check", "pending", {records: []})])];
    const query = new DevelopmentWorkspaceQuery({list: async () => ({asOf: "TEST", items})} as unknown as DigitalJourneyQuery);
    const mine = await query.pattern(actor, PatternWorkspaceFilterSchema.parse({scope: "mine"}));
    expect(mine.items.map(task => [task.node.instanceId,task.group])).toEqual(rows.map((row,i) => [row.instanceId,Object.values(groups)[i]]));
    const all = await query.pattern({...actor,actorRoles:["pattern_room_supervisor"]}, PatternWorkspaceFilterSchema.parse({scope:"all"}));
    expect(all.counts).toMatchObject({pattern:3, washing:1});
    expect(all.items.map(task => task.node.instanceId)).toEqual([...rows,other].map(row => row.instanceId));
  });
  it("keeps genuine board work while excluding non-board tasks, plans, history and placeholders", () => {
    expect(PATTERN_LANES.map(lane=>lane.label)).toEqual(["核配与补料","纸样","裁板","车板","洗前检查与送收","尾查与确认"]);
    const excluded = ["development_printing","development_embroidery","development_print_embroidery","development_positioning",
      "development_craft_dispatch","development_craft_confirmation","development_shipping"].map(key=>node(key));
    const paper=node("development_pattern"),sewing=node("development_sewing");
    const tasks = patternTasks([journey([...excluded, paper, sewing, node("development_pattern", "inherited"), node("development_cutting", "completed", {current: false}), node("development_material_supply", "pending", {instanceId: `material:${randomUUID()}:1`, records: []}), node("development_tail_check", "cancelled")])]);
    expect(tasks.map(task => [task.node.instanceId, task.group])).toEqual([[paper.instanceId, "pattern"], [sewing.instanceId, "sewing"]]);
  });
  it("counts authorized archives/views before paging, rejects non-designers, and confirms only the source owner", async () => {
    const items = Array.from({length: 21}, (_, index) => journey([node("product_development", "completed", {owner: {id: actor.actorId, name: "TEST"}})], {designStyleNo: `TEST-${index}`}));
    let calls = 0;
    const query = new DevelopmentWorkspaceQuery({list: async (_actor, _filter, all) => {expect(all).toBe(true); calls++; return {asOf: "TEST", items};}} as unknown as DigitalJourneyQuery);
    const result = await query.designer(actor, DevelopmentWorkspaceFilterSchema.parse({page: 2, view: "draft"}));
    expect(result.counts).toEqual({all: 21, draft: 21, developing: 0, awaiting_order: 0, ordered: 0});
    expect(result.items).toHaveLength(6); expect(result.items[0]?.canConfirm).toBe(true);
    await expect(query.designer({...actor, actorRoles: ["pattern_room_worker"]}, DevelopmentWorkspaceFilterSchema.parse({}))).rejects.toMatchObject({statusCode: 403});
    expect(calls).toBe(1);
  });
  it("distinguishes task and archive counts and applies node risk/owner filters before pagination", async () => {
    const id = randomUUID(), owner = {id: actor.actorId, name: "TEST 主办"};
    const items = [journey([node("development_pattern", "active", {owner, risks: ["overdue"]}), node("development_cutting", "pending", {owner})], {id}), journey([node("development_pattern", "active", {risks: ["overdue"]})])];
    const query = new DevelopmentWorkspaceQuery({list: async () => ({asOf: "TEST", items})} as unknown as DigitalJourneyQuery);
    const all = await query.pattern({...actor,actorRoles:["development_clerk"]}, PatternWorkspaceFilterSchema.parse({scope:"all",})); expect(all.total).toBe(3); expect(all.archiveTotal).toBe(2);
    const filtered = await query.pattern({...actor,actorRoles:["development_clerk"]}, PatternWorkspaceFilterSchema.parse({scope:"all",owner: owner.id, risk: "overdue"}));
    expect(filtered.total).toBe(1); expect(filtered.counts.pattern).toBe(1); expect(filtered.counts.cutting).toBe(0);
  });
  it("matches the single keyword against current owner names without broadening task scope, including duplicate names",async()=>{
    const own={id:actor.actorId,name:"TEST 同名主办"},other={id:randomUUID(),name:own.name};
    const tasks=[node("development_pattern","active",{owner:own}),node("development_cutting","active",{owner:other})];
    const query=new DevelopmentWorkspaceQuery({list:async(_actor,_filter,_all,_page,options)=>{expect(options).toEqual({details:false,patternBusiness:"development"});return{asOf:"TEST",items:[journey(tasks)]};}} as unknown as DigitalJourneyQuery);
    const worker=await query.pattern({...actor,actorRoles:["pattern_room_worker"]},PatternWorkspaceFilterSchema.parse({search:"同名主办"}));
    expect(worker.items.map(item=>item.node.owner?.id)).toEqual([own.id]);
    const manager=await query.pattern({...actor,actorRoles:["development_clerk"]},PatternWorkspaceFilterSchema.parse({scope:"all",search:"同名主办"}));
    expect(manager.items.map(item=>item.node.owner?.id)).toEqual([own.id,other.id]);expect(manager.total).toBe(2);
  });
  it("ignores retired board filters without discarding the old bookmark's access or search context",()=>{
    const filters={scope:"mine",owner:actor.actorId,state:"active",search:"TEST"};
    for(const key of ["craft","shipping"]){
      const parsed=PatternWorkspaceFilterSchema.parse({...filters,lane:key,group:key});
      expect(parsed).toMatchObject(filters);
      expect(parsed.lane).toBeUndefined();
      expect(parsed.group).toBeUndefined();
    }
    expect(PatternWorkspaceFilterSchema.safeParse({...filters,lane:"unknown"}).success).toBe(false);
  });
  it("accepts local validated workspace returns and rejects executable/external/duplicate or nested targets", () => {
    const task = randomUUID();
    expect(developmentWorkspaceReturnUrl(`/ui/digital-pattern-room?search=TEST&page=2&task=${task}`)).toContain(`task=${task}`);
    expect(developmentWorkspaceReturnUrl("/ui/digital-production?workspace=designer&view=ordered&page=2")).toContain("view=ordered");
    expect(developmentWorkspaceReturnUrl(`/ui/digital-production?workspace=designer&selected=${task}&designer=TEST&startDate=2026-10-01`)).toContain(`selected=${task}`);
    expect(developmentWorkspaceReturnUrl(`/ui/digital-pattern-room?lane=craft&task=${task}&taskView=correct`)).toContain("lane=craft");
    expect(developmentWorkspaceReturnUrl('/ui/digital-analysis?from=2026-11-01&to=2026-11-05&view=timing&page=2')).toContain('view=timing');
    expect(developmentWorkspaceReturnUrl('/ui/digital-analysis?from=2026-11-05&to=2026-11-01&view=timing')).toBeNull();
    expect(developmentWorkspaceReturnUrl(`/ui/digital-analysis?from=2026-11-01&to=2026-11-05&view=timing&snapshotId=${task}`)).toBeNull();
    for (const value of ["//evil.invalid/ui/digital-pattern-room", "javascript:alert(1)", "/ui/digital-production?workspace=designer&returnTo=/ui/orders", "/ui/digital-pattern-room?page=1&page=2", "/ui/digital-pattern-room?task=bad", "/ui/digital-pattern-room#script"]) expect(developmentWorkspaceReturnUrl(value)).toBeNull();
  });
  it('preserves the original sandbox view, dates, customer and page when production-only API filters are added',()=>{
    const original=initialAnalysisContext('?view=timing&from=2026-10-01&to=2026-10-31&customer=TEST-PD&page=3&scope=completed','2026-11-06','2026-11-01');expect(original).toMatchObject({view:'timing',filters:{from:'2026-10-01',to:'2026-10-31',customer:'TEST-PD',page:3,scope:'completed'}});
    expect(initialAnalysisContext('?'+analysisContextQuery(original.filters,original.view),'2026-11-06','2026-11-01')).toEqual(original);
  });
  it("filters designers before totals/paging and preserves authorized facets and date semantics", async () => {
    const items = [journey([], {designer:"甲"}), journey([], {designer:"乙"})];
    const query = new DevelopmentWorkspaceQuery({list:async (_actor, filter) => {
      expect(filter.startDate).toBe("2026-10-01"); expect(filter.endDate).toBe("2026-10-02");
      return {asOf:"TEST", items};
    }} as unknown as DigitalJourneyQuery);
    const result = await query.designer(actor, DevelopmentWorkspaceFilterSchema.parse({designer:"甲",startDate:"2026-10-01",endDate:"2026-10-02"}));
    expect(result.total).toBe(1); expect(result.counts.all).toBe(1); expect(result.designers).toEqual(["乙","甲"]);
    expect(result.items[0]?.journey.designer).toBe("甲");
    expect(DevelopmentWorkspaceFilterSchema.safeParse({startDate:"2026-10-02",endDate:"2026-10-01"}).success).toBe(false);
  });
  it("retains washing handoffs and excludes craft and shipping from all board counts, risks and owners", async () => {
    const designer={id:randomUUID(),name:"TEST 设计师"};
    const printing=node("development_printing", "active", {risks:["overdue"]}), washing=node("development_washing");
    const sent=node("development_washing_dispatch","active",{risks:["due_soon"]});
    const transfer=node("development_sewing_transfer"), sewing=node("development_sewing");
    const items=[journey([printing,sent,washing,transfer,sewing]),journey([node("development_shipping","active",{owner:designer,risks:["overdue"]})])];
    const query = new DevelopmentWorkspaceQuery({list:async () => ({asOf:"TEST",items})} as unknown as DigitalJourneyQuery);
    const manager={...actor,actorRoles:["development_clerk"]};
    const all=await query.pattern(manager, PatternWorkspaceFilterSchema.parse({scope:"all"}));
    expect(all.total).toBe(4);expect(all.archiveTotal).toBe(1);expect(all.owners).not.toContainEqual(designer);
    expect(all.risks?.map(row=>row.node.instanceId)).toEqual([sent.instanceId]);
    expect(all.boardPreview?.map(row=>row.node.instanceId)).toEqual([transfer.instanceId,sewing.instanceId,sent.instanceId,washing.instanceId]);
    expect(all.counts).toEqual({materials:0,pattern:0,cutting:0,dispatch:1,sewing:1,washing:2,check:0});
    expect(all.riskCounts.washing).toEqual({dueSoon:1,overdue:0});
    const wash=await query.pattern(manager, PatternWorkspaceFilterSchema.parse({scope:"all",lane:"washing"}));
    expect(wash.items.map(item=>item.node.instanceId)).toEqual([sent.instanceId,washing.instanceId]);
    expect(wash.total).toBe(2);expect(wash.archiveTotal).toBe(1);
    const work=await query.pattern({...actor,actorRoles:["development_clerk"]}, PatternWorkspaceFilterSchema.parse({scope:"all",lane:"sewing"}));
    expect(work.items.map(item=>item.node.instanceId)).toEqual([transfer.instanceId,sewing.instanceId]);
    expect(work.total).toBe(2);
  });
  it("counts every authorized risk before the 15-row preview or pagination",async()=>{
    const owner={id:actor.actorId,name:"TEST本人"};
    const items=Array.from({length:45},(_,index)=>journey([node("development_pattern","active",{owner,risks:index<25?["overdue"]:["due_soon"]})]));
    const query=new DevelopmentWorkspaceQuery({list:async()=>({asOf:"TEST",items})} as unknown as DigitalJourneyQuery);
    const result=await query.pattern(actor,PatternWorkspaceFilterSchema.parse({page:3}));
    expect(result.total).toBe(45);expect(result.counts.pattern).toBe(45);
    expect(result.riskCounts.pattern).toEqual({dueSoon:20,overdue:25});
    expect(result.items).toHaveLength(15);expect(result.risks).toHaveLength(15);
  });
  it("defaults to the actor's own effective tasks and refuses a worker's broader scope before reading",async()=>{
    let reads=0;const own=node("development_pattern","active",{owner:{id:actor.actorId,name:"TEST本人"}}),other=node("development_pattern","active",{owner:{id:randomUUID(),name:"TEST别人"}});
    const query=new DevelopmentWorkspaceQuery({list:async()=>{reads++;return{asOf:"TEST",items:[journey([own,other])]};}} as unknown as DigitalJourneyQuery);
    const worker={...actor,actorRoles:["pattern_room_worker"]};
    const result=await query.pattern(worker,PatternWorkspaceFilterSchema.parse({}));
    expect(result.items.map(item=>item.node.instanceId)).toEqual([own.instanceId]);expect(result.owners.map(person=>person.id)).toEqual([actor.actorId]);
    await expect(query.pattern(worker,PatternWorkspaceFilterSchema.parse({scope:"all"}))).rejects.toMatchObject({statusCode:403});
    await expect(query.pattern({...worker,actorRoles:["development_clerk"]},PatternWorkspaceFilterSchema.parse({scope:"dispatch"}))).rejects.toMatchObject({statusCode:403});
    expect(reads).toBe(1);
    expect((await query.pattern({...worker,actorRoles:["root_superuser"]},PatternWorkspaceFilterSchema.parse({scope:"all"}))).total).toBe(2);
  });
  it("uses original pending orders for formal dispatch without changing clerk transfer readiness",async()=>{
    const sourceId=randomUUID(),orderId=randomUUID(),transfer=node("development_sewing_transfer","pending",{owner:{id:randomUUID(),name:"TEST文员"}}),paper=node("development_pattern");
    const noPending=journey([node("development_sewing_transfer")]);
    const query=new DevelopmentWorkspaceQuery({list:async()=>({asOf:"TEST",items:[journey([paper,transfer],{sourceId}),noPending]}),pendingPatternAssignments:async(_actor,ids)=>{expect(ids).toContain(sourceId);return[{sourceId,orderId}];}} as unknown as DigitalJourneyQuery);
    const result=await query.pattern({...actor,actorRoles:["pattern_room_supervisor"]},PatternWorkspaceFilterSchema.parse({scope:"dispatch"}));
    expect(result.items).toHaveLength(1);expect(result.items[0]).toMatchObject({node:{instanceId:transfer.instanceId,state:"pending",owner:transfer.owner},nativeAssignment:{orderId}});
    expect(transfer.state).toBe("pending");expect(result.counts.dispatch).toBe(1);expect(result.counts.pattern).toBe(0);
    await expect(query.pattern({...actor,actorRoles:["production_management"]},PatternWorkspaceFilterSchema.parse({scope:"dispatch"}))).rejects.toMatchObject({statusCode:403});
  });

});
