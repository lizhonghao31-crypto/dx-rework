/** Keep contract diagnostics out of the business page without weakening validation. */
export async function readExternalResponsibilityResponse<T>(
  response: Response,
  schema: { parse: (value: unknown) => T },
  operation: "read" | "write",
): Promise<T> {
  try {
    return schema.parse(await response.json());
  } catch (error: unknown) {
    const requestId = response.headers.get("x-request-id");
    console.error("external-responsibility-response", { operation, requestId, error });
    const message = operation === "read"
      ? "扣款资料加载失败，请刷新重试。"
      : "已收到回复，结果暂时无法显示。请刷新核对扣款记录，勿重复登记。";
    throw new Error(`${message}${requestId ? `（请求编号：${requestId}）` : ""}`);
  }
}
