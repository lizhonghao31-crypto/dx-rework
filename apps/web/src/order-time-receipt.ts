import {OrderTimeReceiptStateSchema,type OrderTimeReceiptQuery} from '@dx-rework/contracts/order-time-requests';
import {digitalRequest} from './digital-production-api.js';

export async function orderTimeReceipt(target:OrderTimeReceiptQuery,key:string){
 const query=new URLSearchParams({...target});
 return OrderTimeReceiptStateSchema.parse(await digitalRequest('order-time/receipt?'+query,'GET',undefined,key));
}
