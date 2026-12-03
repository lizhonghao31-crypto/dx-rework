import type {PoolClient} from 'pg';
import type {DevelopmentDocument} from '@dx-rework/contracts/digital-development';
import {OrderNumberRepository} from './order-number-repository.js';
import {ApplicationError} from '../platform/errors.js';

/** Called only by the native publication action under its source and lifecycle locks. */
export async function bindFirstDevelopmentNumber(db:PoolClient,sourceId:string,designerId:string,document:DevelopmentDocument,preorder:boolean){
 const draft=document.customerOrderDraft,order=draft?.order;
 if(!draft||!order||order.designStyleNo)throw new ApplicationError('DIGITAL_ORDER_NUMBER_CONFLICT','请从当前未发号草稿发布，不能手填订单ID',409);
 const number=await new OrderNumberRepository(db).bind(sourceId,{
  designerId,kind:preorder?'preorder':draft.withOrder?'formal':'development',customerCode:order.customerCode||null,
  productGroup:order.productGroup,salesYear:order.salesYear??null,salesSeries:order.salesSeries??null,
 },true);
 if(!number)throw new ApplicationError('DIGITAL_ORDER_NUMBER_CONFLICT','请先补齐本单品牌、设计师代码、分组、年份或系列等发号资料',409);
 return {...document,customerOrderDraft:{...draft,order:{...order,designStyleNo:number}}};
}
