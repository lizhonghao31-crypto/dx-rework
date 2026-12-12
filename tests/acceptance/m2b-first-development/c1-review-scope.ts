import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import type {FastifyInstance} from "fastify";
import type {Pool,PoolClient} from "pg";
import type {SourcingService} from "../../../apps/api/src/sourcing/sourcing-service.ts";
import {readQuoteAnalysis} from "../../../apps/api/src/sourcing/sourcing-analysis.ts";

type Role="financeRead"|"financeDirector"|"otherMerch"|"merch"|"other";
type Response={status:number;body:{items?:{sourcingCaseId?:string}[];error?:{code?:string};
  sourcingCaseId?:string;status?:string;daxingUnitPrice?:string;downloadUrl?:string}};
type Http=(app:FastifyInstance,role:Role,method:"GET"|"POST",path:string,key:string,body?:unknown)=>Promise<Response>;

export async function verifyC1ReviewScope({db,on,sourcing,http,report,merchId,original,beforeSecondReview}:{
  db:Pool;on:FastifyInstance;sourcing:SourcingService;http:Http;
  report:{caseId:string;orderId:string;documentId:string;legacyCaseId?:string};merchId:string;
  beforeSecondReview?:{service:SourcingService;readQuoteAnalysis:typeof readQuoteAnalysis}|undefined;
  original?:{app:FastifyInstance;service:SourcingService}|undefined;
}){
  const {caseId,orderId,documentId,legacyCaseId}=report;
  const ids=(await db.query<{design:string;po:string;pdf:string;returned:string;motherTemporary:string|null;poTemporary:string|null}>(`SELECT o.design_style_no design,o.temporary_style_no AS "motherTemporary",
    (SELECT temporary_style_no FROM digital_production_po_lines WHERE production_order_id=o.production_order_id AND po_number IS NULL) AS "poTemporary",
    (SELECT po_number FROM digital_production_po_lines WHERE production_order_id=o.production_order_id ORDER BY position LIMIT 1) po,
    d.pdf_attachment_id::text pdf,
    (SELECT attachment_id::text FROM attachments WHERE entity_type='sourcing_contract_return' AND entity_id=$2 ORDER BY created_at LIMIT 1) returned
    FROM digital_production_orders o JOIN sourcing_contract_documents d ON d.sourcing_contract_document_id=$3
    WHERE o.production_order_id=$1 AND d.sourcing_case_id=$2::uuid AND d.status='ready'`,[orderId,caseId,documentId])).rows[0]!;
  assert.ok(ids.pdf&&ids.returned&&ids.po&&ids.design&&ids.po.toLowerCase()!==ids.design.toLowerCase());
  const order="/sourcing/cases/"+caseId;
  const routes=[order,order+"/timeline",order+"/history/owner",order+"/contract",order+"/contract-return",
    "/tools/attachments/"+ids.pdf+"/download","/tools/attachments/"+ids.returned+"/download"];
  const priceHidden=(value:unknown):boolean=>!
    (value && typeof value==="object" && ("daxingUnitPrice" in value||Object.values(value).some(v=>!priceHidden(v))));
  async function reads(app:FastifyInstance,role:Role){
    const items=await http(app,role,"GET","/sourcing/cases","c1r1-list");
    const replies=await Promise.all(routes.map(path=>http(app,role,"GET",path,"c1r1-read")));
    return {list:items.status,listed:!!items.body.items?.some(item=>item.sourcingCaseId===caseId),
      routes:replies.map(x=>x.status),priceHidden:priceHidden(items.body)&&replies.every(x=>priceHidden(x.body)),
      grantedFiles:replies.slice(-2).filter(x=>typeof x.body.downloadUrl==="string").length};
  }
  const probeCases=[
    ["正式款号识别母单",{styleNo:" "+ids.design.toLowerCase()+" ",alternateStyleNo:null}],
    ["代用款号识别母单",{styleNo:null,alternateStyleNo:" "+ids.design.toLowerCase()+" "}],
    ["正式款号识别PO",{styleNo:" "+ids.po.toLowerCase()+" ",alternateStyleNo:null}],
    ["代用款号识别PO",{styleNo:null,alternateStyleNo:" "+ids.po.toLowerCase()+" "}],
    ["两字段均存在时识别PO",{styleNo:"R1-NONDIGITAL-OTHER",alternateStyleNo:ids.po}],
    ...(legacyCaseId?[
      ["母单临时款号",{styleNo:null,alternateStyleNo:" "+ids.motherTemporary!.toLowerCase()+" "}],
      ["无正式号的PO临时款号",{styleNo:null,alternateStyleNo:" "+ids.poTemporary!.toLowerCase()+" "}],
    ] as const:[]),
    ["普通旧单",{styleNo:"R1-LEGACY-SYNTHETIC",alternateStyleNo:"R1-LEGACY-ALTERNATE"}],
  ] as const;
  // Compare the prior and current classifier without admitting any baseline
  // write. Its only SQL uses the same read and lifecycle lock as production.
  async function classifier(service:SourcingService){
    const check=service as unknown as {forbidDigitalFallback(c:PoolClient,lines:readonly {styleNo:string|null;alternateStyleNo:string|null}[]):Promise<unknown>};
    const result:Record<string,string>={};
    const client=await db.connect();
    try{
      await client.query("BEGIN READ ONLY");
      for(const [name,line] of probeCases){
        try{await check.forbidDigitalFallback(client,[line]);result[name]="manual";}
        catch(error){if((error as {code?:string}).code!=="BUDGET_CONFLICT")throw error;result[name]="blocked";}
      }
      return result;
    }finally{await client.query("ROLLBACK");client.release();}
  }
  if(legacyCaseId)assert.deepEqual([ids.motherTemporary,ids.poTemporary],["DOC-BROWSER-FIRST","C1-R2-PO-TEMP-2"]);
  const before=original?{finance:await reads(original.app,"financeRead"),classifier:await classifier(original.service)}:undefined;
  if(before){
    assert.equal(before.finance.listed,false);
    assert.equal(before.finance.routes[0],404);
    assert.equal(before.classifier["代用款号识别PO"],"manual");
  }
  const finance=await reads(on,"financeRead"),director=await reads(on,"financeDirector"),otherMerch=await reads(on,"otherMerch");
  assert.deepEqual(finance,{list:200,listed:true,routes:[200,200,200,200,200,200,200],priceHidden:true,grantedFiles:2});
  assert.deepEqual(finance,director);
  assert.equal(otherMerch.listed,false);
  assert.ok(otherMerch.routes.every(status=>[403,404].includes(status)),JSON.stringify(otherMerch));
  assert.equal((await http(on,"other","GET",order,"c1r1-no-sourcing-role")).status,403);
  const classification=await classifier(sourcing);
  assert.deepEqual(Object.values(classification),probeCases.map((_,i)=>i===probeCases.length-1?"manual":"blocked"));
  let review2;
  if(legacyCaseId){
    const active=await readQuoteAnalysis(db,{q:caseId});
    assert.equal(active.total,1);
    assert.equal(active.missingInitialCount,0);
    assert.equal(active.items[0]?.initialPriceExpected,false);
    const basis=(await db.query(`SELECT o.contract_delivery_date::text AS "contractDate",
      jsonb_agg(jsonb_build_array(l.po_number,l.temporary_style_no,l.customer_warehouse_arrival_date::text,
       p.factory_delivery_date::text) ORDER BY p.position) AS po
      FROM digital_sourcing_budget_bindings b JOIN digital_production_orders o USING(production_order_id)
      JOIN digital_sourcing_po_bindings p USING(sourcing_case_id)
      JOIN digital_production_po_lines l ON l.line_id=p.line_id
      WHERE b.sourcing_case_id=$1 GROUP BY o.production_order_id`,[caseId])).rows[0];
    assert.deepEqual(basis,{contractDate:"2027-04-20",po:[
      ["FORMAL-SYNTHETIC-1","DOC-BROWSER-FIRST","2027-04-20","2027-04-18"],
      [null,"C1-R2-PO-TEMP-2","2027-04-20","2027-04-19"]
    ]});
    let oldSource;
    if(beforeSecondReview){
      const oldClassification=await classifier(beforeSecondReview.service);
      assert.equal(oldClassification["母单临时款号"],"manual");
      assert.equal(oldClassification["无正式号的PO临时款号"],"manual");
      const old=await beforeSecondReview.readQuoteAnalysis(db,{q:caseId});
      assert.equal(old.total,1);
      assert.equal(old.missingInitialCount,1);
      assert.equal(old.items[0]?.initialPriceExpected,true);
      oldSource={temporaryClassification:[oldClassification["母单临时款号"],oldClassification["无正式号的PO临时款号"]],
        missingInitialCount:old.missingInitialCount,initialPriceExpected:true,readOnly:true};
    }
    review2={basis,oldSource,missingInitialCount:active.missingInitialCount,initialPriceExpected:false};
  }
  const snapshot=async()=>(await db.query(`SELECT
    (SELECT count(*)::int FROM sourcing_cases) cases,
    (SELECT count(*)::int FROM digital_sourcing_budget_bindings) bindings,
    (SELECT count(*)::int FROM digital_sourcing_po_bindings) po,
    (SELECT count(*)::int FROM sourcing_case_transitions) transitions,
    (SELECT count(*)::int FROM sourcing_contract_documents) contracts,
    (SELECT count(*)::int FROM cutting_orders) cuts,
    (SELECT count(*)::int FROM message_outbox) queued,
    (SELECT count(*)::int FROM operation_events) operations,
    (SELECT count(*)::int FROM export_jobs) exports`)).rows[0];
  const image=randomUUID();
  await db.query(`INSERT INTO attachments(attachment_id,object_key,original_filename,mime_type,size_bytes,sha256,uploaded_by,status,ready_at)
     VALUES($1,$2,'synthetic-r1.png','image/png',128,$3,$4,'ready',CURRENT_TIMESTAMP)`,
  [image,"r1-fixture/"+image,"a".repeat(64),merchId]);
  const payload={gender:"男装",styleName:"合成 R1 旧手工",
    estimatedCutPieceSendDate:"2027-04-17",deliveryDate:"2027-04-18",daxingUnitPrice:"12",attachmentIds:[image]};
  const prior=await snapshot();
  const found:Array<{name:string;status:number;code?:string|undefined}>=[];
  for(const [name,x] of probeCases.slice(0,-1)){
    const line={...(x.styleNo!==null?{styleNo:x.styleNo}:{}),...(x.alternateStyleNo!==null?{alternateStyleNo:x.alternateStyleNo}:{}),color:"蓝色",quantity:5};
    const answer=await http(on,"merch","POST","/sourcing/cases",randomUUID(),{...payload,lineItems:[line]});
    found.push({name,status:answer.status,code:answer.body.error?.code});
    assert.deepEqual([answer.status,answer.body.error?.code],[409,"BUDGET_CONFLICT"],name);
  }
  const legacyPayload={...payload,lineItems:[{styleNo:"R1-LEGACY-SYNTHETIC",alternateStyleNo:"R1-LEGACY-ALTERNATE",color:"蓝色",quantity:5}]};
  const noWrite=await http(on,"financeRead","POST","/sourcing/cases",randomUUID(),legacyPayload);
  const noApprove=await http(on,"financeRead","POST",order+"/owner-decisions",randomUUID(),{decision:"approved"});
  const noExport=await http(on,"financeRead","POST","/tools/exports",randomUUID(),{exportType:"sourcing-cases",filters:{},idempotencyKey:randomUUID()});
  assert.deepEqual([noWrite.status,noApprove.status,noExport.status],[403,403,403]);
  assert.deepEqual(await snapshot(),prior);
  const legacy=legacyCaseId?await http(on,"merch","GET","/sourcing/cases/"+legacyCaseId,"c1r2-original-ui-old-read")
    :await http(on,"merch","POST","/sourcing/cases",randomUUID(),legacyPayload);
  assert.equal(legacy.status,legacyCaseId?200:201);
  assert.equal(legacy.body.status,"pending_ie_quote");
  assert.ok(legacy.body.sourcingCaseId);
  assert.equal((await http(on,"merch","GET","/sourcing/cases/"+legacy.body.sourcingCaseId,"c1r1-old-read")).status,200);
  const end=await snapshot();
  assert.equal(end.cases,prior.cases+(legacyCaseId?0:1));
  for(const key of ["bindings","po","contracts","cuts","exports"])assert.equal(end[key],prior[key],key);
  return {before,finance,director,otherMerch,classification,blockedCreate:found,deniedActions:[noWrite.status,noApprove.status,noExport.status],
    rejectedWritesLeftLedgerUnchanged:true,review2,oldManual:{created:legacy.status,status:legacy.body.status,read:200},beforeWrites:prior,afterOldManual:end};
}
