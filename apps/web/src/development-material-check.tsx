import {useTodoContentRead} from './todo-content-read.js';
import type {DigitalTask} from '@dx-rework/contracts/digital-production-tasks';
import {Button} from '@dx-rework/ui';
import type {useDevelopmentExecution} from './digital-development-execution-panel.js';
import {DevelopmentMaterialVerification} from './development-material-verification.js';
export function DevelopmentMaterialCheck({controller,task}:{controller:ReturnType<typeof useDevelopmentExecution>;task:DigitalTask}){
 const readRef=useTodoContentRead({routeName:'digital_production_task',entityId:task.taskId,developmentRound:task.routeVersion},Boolean(controller.state?.materialVerification&&!controller.readError));
 if(controller.state?.materialVerification)return <div ref={readRef}><DevelopmentMaterialVerification controller={controller} task={task}/></div>;
 return <section role="status"><h3>核料输入功能尚未就绪</h3><p>核料资料没加载完整，暂不能保存或提交。请重新加载，仍失败请联系管理员。</p>{controller.state?.sheet.document?.materials.some(item=>!item.requiredThisRound)&&<p>旧标记“不需”不代表文员已确认不用。</p>}<Button type="button" disabled={controller.busy||controller.reading} onClick={()=>void controller.recheck()}>重新读取核料资料</Button></section>;
}
