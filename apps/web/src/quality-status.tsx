import {StatusBadge} from '@dx-rework/ui';
import type {QualityDirectoryItem,ReceiptWorkStage} from '@dx-rework/contracts/production-readiness';

export function WorkStatus({stage}:{stage:ReceiptWorkStage|null|undefined}){
 switch(stage){
  case 'configure': return <StatusBadge tone="warning">待配置工序</StatusBadge>;
  case 'finishing': return <StatusBadge tone="danger">正在做尾</StatusBadge>;
  case 'reworking': return <StatusBadge tone="danger">正在返工</StatusBadge>;
  case 'done': return <StatusBadge tone="success">已完成</StatusBadge>;
  default: return null;
 }
}

export function InspectionStatus({row}:{row:QualityDirectoryItem}){
 if(row.source.kind==='garment'&&row.hasWork&&row.workStage&&
    (row.workStage!=='done'||row.inspected))return <WorkStatus stage={row.workStage}/>;
 if(!row.inspected)return <StatusBadge tone="warning">待检查</StatusBadge>;
 if(row.result==='passed')return <StatusBadge tone="success">{row.source.kind==='garment'?'已检查':'本批检查合格'}</StatusBadge>;
 // The garment row already has the action for the original inspection.
 if(row.source.kind==='garment'&&row.result==='problem')return null;
 if(row.result==='problem')return <StatusBadge tone="warning">需处理</StatusBadge>;
 return <StatusBadge>已检查，结论待核</StatusBadge>;
}
