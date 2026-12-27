export type ContractReturnUpload = {
  files: File[];
  attachmentIds: string[];
  key: string;
  expectedContractDocumentId?: string | null;
  expectedLatestDocumentId?:string;
};

export function contractReturnFileError(files: readonly Pick<File, "type" | "size">[], existingCount = 0, existingBytes = 0): string | null {
  return files.length < 1 || files.length + existingCount > 2
    || files.some(file => !["application/pdf", "image/jpeg", "image/png"].includes(file.type))
    || existingBytes + files.reduce((size, file) => size + file.size, 0) > 20 * 1024 * 1024
    ? "当前合同版本回签文件累计最多 2 个 PDF/JPG/PNG，合计不超过 20 MB" : null;
}

// Keep ready uploads during a partial failure. Submit the business event only after all files are ready.
export async function finishContractReturnUpload(
  pending: ContractReturnUpload,
  upload: (file: File) => Promise<string>,
): Promise<SourcingContractReturnSubmission> {
  while (pending.attachmentIds.length < pending.files.length) {
    const file = pending.files[pending.attachmentIds.length]!;
    pending.attachmentIds.push(await upload(file));
  }
  return { attachmentIds: [...pending.attachmentIds], key: pending.key,
    ...(pending.expectedLatestDocumentId?{expectedLatestDocumentId:pending.expectedLatestDocumentId}:{}),
    ...(pending.expectedContractDocumentId !== undefined ? {expectedContractDocumentId:pending.expectedContractDocumentId} : {}) };
}
import {SourcingContractReturnResponseSchema} from '@dx-rework/contracts';
import {requestSubmission} from './sourcing-api-client.js';

export type SourcingContractReturnSubmission={attachmentIds:string[];key:string;expectedContractDocumentId?:string|null;expectedLatestDocumentId?:string};


export function submitSourcingContractReturn(sourcingCaseId:string,submission:SourcingContractReturnSubmission){
  return requestSubmission(`sourcing/cases/${sourcingCaseId}/contract-return`,SourcingContractReturnResponseSchema,{
    method:'POST',headers:{'idempotency-key':submission.key},
    body:JSON.stringify({attachmentIds:submission.attachmentIds,expectedContractDocumentId:submission.expectedContractDocumentId,expectedLatestDocumentId:submission.expectedLatestDocumentId}),
  });
}
