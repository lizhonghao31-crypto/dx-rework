import { describe, expect, it } from "vitest";
import { ApplicationError } from "../../apps/api/src/platform/errors.js";
import { hasInvalidDeclaredImageError } from "../../apps/web/src/attachment-upload.js";
import { publicErrorMessage } from "../../apps/api/src/platform/public-error-message.js";
describe("HTTP public error language", () => {
  it('keeps an explicit read failure separate from a possibly committed command without changing domain errors',()=>{
    for(const status of [408,500,502]){
      const error=new ApplicationError('TEST_READ','TEST internal query',status);
      expect(publicErrorMessage(error,status,'read')).toContain('资料没加载完整');
      expect(publicErrorMessage(error,status,'read')).not.toContain('结果待核对');
      expect(publicErrorMessage(error,status)).toContain('结果待核对');
    }
    expect(publicErrorMessage(new ApplicationError('VALIDATION_ERROR','Invalid input',400),400,'read')).toContain('读取条件');
    expect(publicErrorMessage(new ApplicationError('TEST','请设计师补齐本单信息',409),409,'read')).toBe('请设计师补齐本单信息');
  });
  it('keeps unmapped rolled-back 4xx definite while 408 and server failures stay unknown', () => {
    const message='Outbox idempotency key was used with different semantics';
    expect(publicErrorMessage(new ApplicationError('CONFLICT',message,409))).toContain('未被接受');
    for(const statusCode of [400,403,404,409,422,429]) expect(publicErrorMessage({code:'TEST',message,statusCode})).not.toContain('结果待核对');
    for(const statusCode of [408,500,502]) expect(publicErrorMessage({code:'TEST',message,statusCode})).toContain('结果待核对');
    expect(publicErrorMessage({code:'TEST',message},409)).not.toContain(message);
  });
  it("keeps domain errors unchanged and translates at the response boundary without losing cause", () => {
    const error = new ApplicationError("ATTACHMENT_NOT_READY", "Attachment is not ready", 409);
    expect(publicErrorMessage(error)).toBe("附件尚未完成校验，请稍后重试");
    expect(error.message).toBe("Attachment is not ready");
    expect(error.code).toBe("ATTACHMENT_NOT_READY"); expect(error.statusCode).toBe(409);
    expect(publicErrorMessage(new ApplicationError("VALIDATION_ERROR", "PO 2 客户交期不能早于本月", 400))).toBe("PO 2 客户交期不能早于本月");
  });
  it("has a Chinese recovery hint and retains error codes for unknown internal messages", () => {
    expect(publicErrorMessage({ code: "AUTH_BUSY", message: "Busy" })).not.toContain("AUTH_BUSY");
    expect(publicErrorMessage({code:"SQL_PRIVATE_ID",message:"SELECT secret FROM private_data"})).not.toMatch(/SQL_PRIVATE_ID|SELECT|private_data/);
    expect(publicErrorMessage({code:"SQL_PRIVATE_ID",message:"SELECT secret FROM private_data"})).toContain("结果待核对");
    expect(publicErrorMessage({ code: "VALIDATION_ERROR", message: "Invalid input" })).not.toContain("Invalid input");
    const imageError = { code: "VALIDATION_ERROR", message: "Uploaded object is not a valid file of the declared type" };
    expect(publicErrorMessage(imageError)).toBe("文件内容与类型不符，请重新选择原文件。");
    expect(hasInvalidDeclaredImageError(new Error(publicErrorMessage(imageError)))).toBe(true);
  });
});
