import type {ReceiptWorkStage} from '@dx-rework/contracts/production-readiness';

// Project only the current receipt's work. Do not infer execution from a draft
// or from a configuration waiting for price review / task activation.
export function receiptWorkStage(kind:string,status:string):ReceiptWorkStage|null{
 if(status==='completed')return 'done';
 if(status==='draft'||status==='cancelled'||status==='deleted')return null;
 if(kind==='qc_rework')return 'reworking';
 if(kind!=='inhouse_finishing')return null;
 if(status==='pending_final_quantity_ie_review')return 'quantity_review';
 if(status==='pending_process_configuration')return 'configure';
 return status==='in_progress'?'finishing':null;
}
