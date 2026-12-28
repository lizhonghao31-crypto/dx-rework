import type { SourcingContractReturnResponse } from "@dx-rework/contracts";
import { SubmissionRequestError } from "./submission-validation.js";

export type ContractReturnSubmission = {
  expectedLatestDocumentId?:string;
  attachmentIds: string[];
  key: string;
  expectedContractDocumentId: string | null;
};

type UploadPhase = "prepare" | "transfer" | "verify";

export function contractReturnUploadFailure(file: File, phase: UploadPhase, error: unknown): string {
  const prefix = `本次回签未保存：《${file.name}》`;
  const chooseAgain = "请从原上传入口重新选择本批文件。";
  if (error instanceof SubmissionRequestError) {
    if (error.status === 401) return `${prefix}未完成上传，登录已失效。请重新登录后回传。`;
    if (error.status === 403) return `${prefix}未完成上传，账号无回传权限或订单已转厂。请核对订单及权限。`;
    if (error.status === 409 && error.code === "INVALID_STATE_TRANSITION") {
      return `${prefix}未完成上传，订单或合同版本已变化。请刷新合同版本再选文件。`;
    }
    if (phase === "verify" && error.status === 422 && error.code === "ATTACHMENT_METADATA_MISMATCH") {
      return `${prefix}未通过校验，文件内容或上传信息不符。请先确认原文件可打开，再从原上传入口重新选择本批文件。`;
    }
  }
  const reason = phase === "transfer" ? "未传输成功，请检查网络。" : phase === "verify"
    ? "未能完成文件校验。" : "未能开始上传。";
  return `${prefix}${reason}${chooseAgain}`;
}

export const CONTRACT_RETURN_MAX_FILES = 3;
export const CONTRACT_RETURN_MAX_BYTES = 20 * 1024 * 1024;
export function contractReturnAtLimit(count: number, bytes: number): boolean {
  return count >= CONTRACT_RETURN_MAX_FILES || bytes >= CONTRACT_RETURN_MAX_BYTES;
}
const CONTRACT_RETURN_MIME_TYPES = ["application/pdf", "image/jpeg", "image/png"];

// This particular rejection is issued after the server checks the original
// idempotency key. Other 409 responses do not prove the old upload was unsaved.
export function isContractReturnVersionConflict(error: unknown): boolean {
  return error instanceof SubmissionRequestError && error.status === 409 && error.code === "INVALID_STATE_TRANSITION"
    && error.message === "合同版本已变化，请重新打开当前合同并回传对应版本";
}

// These rejections occur after the key lookup, under the original order lock.
// A replay with a previously committed key would instead return its receipt.
export function isContractReturnSaveRejected(error: unknown): error is SubmissionRequestError {
  return error instanceof SubmissionRequestError && (
    error.status === 400 && error.code === "VALIDATION_ERROR"
      && ["当前合同版本回签须为 1 至 3 个 PDF/JPG/PNG 文件，累计不超过 20 MB，且文件必须属于当前上传人",
       "每版合同共可传 1–3 份 PDF、JPG 或 PNG，合计不超过 20 MB。请选择本人上传的文件。"].includes(error.message)
    || error.status === 409 && error.code === "INVALID_STATE_TRANSITION" && [
      "当前转厂合同尚未生成完成，请生成后再回传签署文件",
      "旧版回签附件不能用于当前合同，请重新上传新版签署文件",
      "这是旧版回签件，请上传当前版本的签署文件。",
      "当前合同版本回签文件累计最多 3 个，已保存文件和历史版本保留，不能再追加",
    ].includes(error.message)
  );
}

export function formatContractReturnSize(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

// Give the user the exact reason before starting any upload request.
// Keep the same limits as the server and the existing generic validator.
export function contractReturnSelectionError(
  files: readonly Pick<File, "type" | "size" | "name">[], existingCount = 0, existingBytes = 0,
): string | null {
  if (!files.length) return "本次未上传：请选择 PDF/JPG/PNG 文件。";
  if (existingCount + files.length > CONTRACT_RETURN_MAX_FILES) {
    return `本次未上传：当前已保存 ${existingCount} 份，本次选择 ${files.length} 份，`
      + `每个合同版本最多保存 ${CONTRACT_RETURN_MAX_FILES} 份。原有文件不受影响。`;
  }
  const invalid = files.find(file => !CONTRACT_RETURN_MIME_TYPES.includes(file.type));
  if (invalid) {
    return `本次未上传：《${invalid.name}》的格式不支持，仅允许 PDF/JPG/PNG。原有文件不受影响。`;
  }
  const selectedBytes = files.reduce((total, file) => total + file.size, 0);
  if (existingBytes + selectedBytes > CONTRACT_RETURN_MAX_BYTES) {
    const excessBytes = existingBytes + selectedBytes - CONTRACT_RETURN_MAX_BYTES;
    const excess = excessBytes < 1024 * 1024 / 100
      ? `${excessBytes} 字节` : formatContractReturnSize(excessBytes);
    const selected = files.length === 1
      ? `《${files[0]!.name}》大小为 ${formatContractReturnSize(selectedBytes)}`
      : `所选 ${files.length} 份文件合计 ${formatContractReturnSize(selectedBytes)}`;
    return `本次未上传：${selected}，当前合同版本仅剩 `
      + `${formatContractReturnSize(Math.max(0, CONTRACT_RETURN_MAX_BYTES - existingBytes))} 可用空间，超出额度 ${excess}。`
      + `原有 ${existingCount} 份文件不受影响。`;
  }
  return null;
}

// The response must contain every new attachment before announcing a successful save.
export function confirmedContractReturnFiles(
  attachments: readonly { attachmentId: string; filename: string }[], attachmentIds: readonly string[],
): string[] | null {
  const names = new Map<string, string>(attachments.map(file => [file.attachmentId, file.filename]));
  return attachmentIds.length && attachmentIds.every(id => names.has(id))
    ? attachmentIds.map(id => names.get(id)!) : null;
}
export function confirmedContractReturnVersionFiles(
  value: Pick<SourcingContractReturnResponse, "signedContractDocumentId" | "attachments" | "history">,
  attachmentIds: readonly string[], expectedContractDocumentId: string | null,
): string[] | null {
  const signed = value.signedContractDocumentId === expectedContractDocumentId ? value.attachments : [];
  const history = value.history.filter(row => row.signedContractDocumentId === expectedContractDocumentId).flatMap(row => row.attachments);
  return confirmedContractReturnFiles([...history, ...signed], attachmentIds);
}

// A failed HTTP response may still follow a committed business write. Read back
// the exact attachment IDs before permitting another save attempt with the same key.
export async function confirmContractReturnSubmission<T extends {
  attachments: readonly { attachmentId: string; filename: string }[];
}>(attachmentIds: readonly string[], submit: () => Promise<T>, read: () => Promise<T>,
  confirms: (value: T) => boolean = value => confirmedContractReturnFiles(value.attachments, attachmentIds) !== null,
): Promise<T> {
  let submitted: T;
  try {
    submitted = await submit();
  } catch (error) {
    try {
      const current = await read();
      if (confirms(current)) return current;
    } catch { /* Preserve the original write error when readback also fails. */ }
    throw error;
  }
  if (confirms(submitted)) return submitted;
  try {
    const current = await read();
    if (confirms(current)) return current;
  } catch { /* An incomplete response cannot prove rejection either. */ }
  throw new Error("回签保存结果待核对，请用原记录重试保存。");
}

export function contractReturnFileError(files: readonly Pick<File, "type" | "size">[], existingCount = 0, existingBytes = 0): string | null {
  return files.length < 1 || files.length + existingCount > CONTRACT_RETURN_MAX_FILES
    || files.some(file => !CONTRACT_RETURN_MIME_TYPES.includes(file.type))
    || existingBytes + files.reduce((size, file) => size + file.size, 0) > CONTRACT_RETURN_MAX_BYTES
    ? "当前合同版本回签文件累计最多 3 个 PDF/JPG/PNG，合计不超过 20 MB" : null;
}

// The batch exists only for this invocation. No partial result can become a
// save request or be reused by a later file selection.
export async function uploadContractReturnBatch(
  files: readonly File[],
  upload: (file: File) => Promise<string>,
): Promise<string[]> {
  const attachmentIds: string[] = [];
  for (const file of files) attachmentIds.push(await upload(file));
  return attachmentIds;
}

import { SourcingContractReturnResponseSchema } from '@dx-rework/contracts';
import { requestSubmission } from './sourcing-api-client.js';
import { toolsAttachmentApi, uploadAttachmentWithRecovery } from './attachment-upload-recovery.js';
import { createClientRequestId } from './client-request-id.js';

export async function prepareContractReturn(caseId:string, files:File[], current:()=>boolean,
  expectedContractDocumentId:string|null, expectedLatestDocumentId?:string):Promise<ContractReturnSubmission>{
  const key=createClientRequestId();
  const attachmentIds=await uploadContractReturnBatch(files,async file=>{
    if(!current())throw new Error('请从当前账号重新进入合同。');
    try{
      const ready=await uploadAttachmentWithRecovery(file,'contract-return:'+caseId+':'+key,toolsAttachmentApi);
      return ready.attachmentId;
    }catch(error){
      const phase=error instanceof Error&&'stage' in error?error.stage:null;
      throw new Error(contractReturnUploadFailure(file,phase==='transfer'?'transfer':phase==='finalize'?'verify':'prepare',error),{cause:error});
    }
  });
  return {attachmentIds,key,expectedContractDocumentId,...(expectedLatestDocumentId?{expectedLatestDocumentId}:{})};
}

export function submitSourcingContractReturn(caseId:string,submission:ContractReturnSubmission){
  const path='sourcing/cases/'+caseId+'/contract-return';
  const {key, ...body}=submission;
  const check=(value:SourcingContractReturnResponse)=>matchesContractReturnReceipt(value,submission);
  return confirmContractReturnSubmission(submission.attachmentIds,
    ()=>requestSubmission(path,SourcingContractReturnResponseSchema,{
      method:'POST',headers:{'idempotency-key':key},body:JSON.stringify(body),
    }),
    ()=>requestSubmission(path,SourcingContractReturnResponseSchema,{method:'GET'}),check);
}

// A write-only uploader receives the exact request receipt but no signed files.
// A GET after a lost POST can confirm only by matching the files and contract.
export function matchesContractReturnReceipt(value:SourcingContractReturnResponse,submission:ContractReturnSubmission){
  return value.savedRequestId===submission.key ||
    confirmedContractReturnVersionFiles(value,submission.attachmentIds,submission.expectedContractDocumentId)!==null;
}
