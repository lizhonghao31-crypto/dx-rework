import type {Pool,PoolClient} from 'pg';
import type {DevelopmentDocument} from '@dx-rework/contracts/digital-development';

type CustomerEvidence={source:string|null;order?:string|null;published?:string|null;preorder?:string|null;directoryName?:string|null;original?:string|null;generic?:boolean};

/** Only identifiers prove a binding. Free text is retained solely as evidence. */
export function developmentCustomerIdentity({source,order,published,preorder,directoryName,original,generic}:CustomerEvidence){
 const codes=new Set([order,source,preorder,published].filter((v):v is string=>Boolean(v)));
 const code=order||source||preorder||published||null;
 const snapshot=original?.trim();
 const conflict=codes.size>1||Boolean(code&&!directoryName)||Boolean(snapshot&&snapshot!==directoryName&&snapshot!==code);
 if(!code&&!snapshot&&generic)return {customerCode:null,customerLabel:'通用开发'};
 if(!code||conflict){
  const originalText=[...new Set([snapshot,...codes].filter(Boolean))].join(' · ');
  return {customerCode:code,customerLabel:(originalText?originalText+' · ':'')+'客户待核'};
 }
 return {customerCode:code,customerLabel:directoryName&&directoryName!==code?code+' · '+directoryName:code};
}

/** Do not expose a linked order to an actor restricted to development data. */
export async function readDevelopmentCustomer(db:Pick<Pool|PoolClient,'query'>,source:string|null,document:DevelopmentDocument|null,orderId?:string|null,original?:string,preorderSourceId?:string){
 const published=document?.customerOrderDraft?.withOrder?document.customerOrderDraft.order.customerCode:null;
 // A converted pre-order can mask the original source code on the read model.
 const preorder=preorderSourceId?source:null;
 if(preorderSourceId)source=(await db.query('SELECT customer_code FROM digital_production_sources WHERE source_id=$1',[preorderSourceId])).rows[0]?.customer_code??null;
 const evidence=(await db.query(`SELECT o.customer_code,c.name
    FROM (SELECT $1::uuid AS id) linked LEFT JOIN digital_production_orders o ON o.production_order_id=linked.id
    LEFT JOIN digital_production_customers c ON c.code=coalesce(o.customer_code,$2,$3,$4)`,[orderId??null,source,preorder,published])).rows[0];
 return developmentCustomerIdentity({source,order:evidence?.customer_code,preorder,published,directoryName:evidence?.name,
   original:original??document?.workbenchSheet?.brand??null,generic:!orderId&&!preorder&&!document?.customerOrderDraft?.withOrder});
}
