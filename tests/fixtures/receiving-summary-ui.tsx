import {createRoot} from 'react-dom/client';
import {OrderReceiptFacts} from '../../apps/web/src/order-receipt-facts.js';
import type {OrderReceiptFacts as ReceiptFacts} from '@dx-rework/contracts/order-closure';
import '../../packages/ui/src/tokens.css';import '../../packages/ui/src/components.css';import '../../apps/web/src/styles.css';
const sheet=Reflect.get(window,'factoryInput') as ReceiptFacts;
const requests:unknown[]=[];
Reflect.set(window,'qualityRequests',requests);
window.fetch=async(path,init)=>{
 if(init?.method!=='GET'||!String(path).endsWith('/receipt-facts')){
  requests.push(path);throw Error('Unexpected request '+String(path));
 }
 return Response.json(sheet);
};
createRoot(document.getElementById('root')!).render(<main className="pattern-golden" style={{maxWidth:1200,margin:'0 auto',padding:16}}><OrderReceiptFacts orderId={sheet.orderId}/></main>);
