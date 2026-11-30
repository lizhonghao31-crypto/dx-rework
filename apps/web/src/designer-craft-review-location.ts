import {DigitalIdSchema} from '@dx-rework/contracts/digital-production';

export function requestedDesignerCraftReview(params:URLSearchParams,sourceId:string){
 if(params.getAll('development').length!==1||params.get('development')!==sourceId
  ||params.getAll('craftReview').length!==1)return null;
 const step=DigitalIdSchema.safeParse(params.get('craftReview'));
 return step.success?step.data:null;
}
