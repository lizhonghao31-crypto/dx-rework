/** Preserve real server reasons; an HTTP fallback cannot invent state changes. */
export function requestFailureMessage(status:number,message?:string,method?:string):string {
 const reading=method?.toUpperCase()==='GET'||method?.toUpperCase()==='HEAD';
 if(message==='Uploaded object is not a valid file of the declared type')message='文件内容与类型不符，请重新选择原文件。';
 if(message&&(!/[\u3400-\u9fff]/u.test(message)||/SQLSTATE|ZodError|(?:^|\n)\s*(?:at\s|SELECT\s|UPDATE\s|INSERT\s|DELETE\s)|duplicate key|violates .*constraint|syntax error|relation .*does not exist/iu.test(message)))message=undefined;
 if(method&&!reading&&(status>=500||status===408)){
  if(message?.includes('结果待核对')&&message.includes('勿重复提交'))return message;
  return `${message?.trim()?message.trim().replace(/[。！]+$/u,'')+'。':''}提交结果待核对，请先查原记录，勿重复提交。`;
 }
 if(message?.trim())return message;
 return status===401?'登录已失效。重新登录后，先查看原记录。':status===403?reading?'你无权查看此资料。':'你没有办理权限。':status===404?'找不到这条记录，或你无权查看。请返回列表核对。':status===409?'这次操作未被接受，请先核对原记录。':status===400||status===422?reading?'请检查查询条件后再试。':'提交资料未通过校验，请检查填写内容':reading?'暂时查不到资料，请稍后重试。':'服务暂时不可用，请稍后核对原记录';
}
export function transportFailure(method:string):Error {
 return new Error(['GET','HEAD'].includes(method.toUpperCase())?'网络连接失败，请重试。':'提交结果待核对，请勿重复提交。');
}
