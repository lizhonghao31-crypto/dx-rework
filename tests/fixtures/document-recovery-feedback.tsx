import {createRoot} from 'react-dom/client';
import {ProductionInstructionPanel} from '../../apps/web/src/production-instruction-panel.js';
import {OrderReceiptFacts} from '../../apps/web/src/order-receipt-facts.js';
import {initialInstruction} from '@dx-rework/contracts/production-instruction';
import '@dx-rework/ui/tokens.css';import '@dx-rework/ui/components.css';import '../../apps/web/src/styles.css';import '../../apps/web/src/workflow-shell.css';import '../../apps/web/src/dialog-visual-system.css';import '../../apps/web/src/workflow-state-visual.css';import '../../apps/web/src/ui-polish.css';
const params=new URLSearchParams(location.search),view=params.get('view')??'instruction',mode=params.get('mode')??'lost',id=(n:number)=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`,now='2026-10-20T00:00:00.000Z';
const order={productionOrderId:id(1),sourceId:id(2),version:1,designStyleNo:'TEST-DOCUMENT',temporaryStyleNo:null,customerCode:'TEST',productGroup:'男装',primaryMerchandiserId:id(3),orderDate:'2026-10-20',contractDeliveryDate:'2099-12-01',lines:[]};
let instruction={order,currentOrderVersion:1,currentDeliveryDate:'2099-12-01',document:{...initialInstruction(),styleName:'TEST原款名',category:'TEST上衣',date:'2026-10-20',preshrink:'无需预缩'},version:1,publishedVersion:0,isPublishedSnapshot:false,sourceRound:1,latestSourceRound:1,versions:[],canEdit:true,cutStarted:false,merchandiserName:'TEST跟单',customerPoDates:[],dateRequests:[],canRequestDate:false,canApproveDate:false,printedBy:'TEST跟单'};
const facts={orderId:id(1),
 lines:[{lineId:id(4),poNumber:'TEST-PO-01',color:'黑',orderedQuantity:100,actualQuantity:98,documentQuantity:98,
  defectiveQuantity:0,receiptCount:1,packingQuantity:98,receivingBatchId:id(5),
  receipts:[{receiptId:id(6),receivedAt:now,actualQuantity:98,defectiveQuantity:0}],reworks:[]}],
 quality:[{lineId:id(4),receiptId:id(6),quantityVersion:id(7),quantity:98,receivedAt:now,inspected:true,
  eventId:id(8),attachmentIds:[id(9)],qualifiedQuantity:98}],
 collection:{status:'待收齐',expected:100,received:98,remaining:2,excess:0,shipmentQuantity:98},
 outstanding:['TEST保留原业务未清事项'],canOpenReceiving:false,canOpenWages:false,
 closed:mode==='history'?{reason:'TEST保留原结案原因',outstanding:['TEST结案时未完'],closedBy:'TEST总监',closedAt:now}:null};
const requests:Array<{path:string;method:string;key:string|null;body:unknown}>=[],commands=new Map<string,unknown>();let failed=false,commits=0,offset=0;const clock=Date.now.bind(Date);Date.now=()=>clock()+offset;
Object.assign(window,{documentRecoveryFixture:{requests,get commits(){return commits;},advance:()=>{offset+=24*3600*1000;}}});
window.fetch=async(input,init)=>{
 await new Promise(resolve=>setTimeout(resolve,0));const path=new URL(String(input),location.origin).pathname,method=init?.method??'GET',key=new Headers(init?.headers).get('idempotency-key'),body=init?.body?JSON.parse(String(init.body)):null;requests.push({path,method,key,body});
 if(view==='receipts'){
   if(method!=='GET'||!path.endsWith('/receipt-facts'))throw Error('Unexpected receipt request '+method+' '+path);
   return Response.json(facts);
 }
 if(method==='GET')return Response.json(instruction);
 if(mode==='denied')return Response.json({error:{code:'FORBIDDEN',message:'TEST请原有权岗位在本单办理'}},{status:403});
 const previous=structuredClone(instruction);const scope=path+':'+key;if(commands.has(scope))return Response.json(commands.get(scope));
 instruction={...instruction,version:instruction.version+1,document:body.document};const reply=instruction;
 commits++;commands.set(scope,reply);if(!failed&&mode!=='success'){failed=true;if(mode==='stale')return Response.json(previous);if(mode==='wrong-content')return Response.json({...instruction,document:previous.document});if(mode==='malformed')return Response.json({});throw new TypeError('TEST receipt lost after commit');}return Response.json(reply);
};
createRoot(document.getElementById('root')!).render(view==='instruction'?<ProductionInstructionPanel orderId={id(1)} onClose={()=>undefined}/>:<OrderReceiptFacts orderId={id(1)} anchor={location.hash.slice(1)}/>);
