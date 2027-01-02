import {StatusBadge} from '@dx-rework/ui';
import type {QualityDirectoryItem,ReceiptWorkStage} from '@dx-rework/contracts/production-readiness';

export function WorkStatus({stage}:{stage:ReceiptWorkStage|null|undefined}){
 switch(stage){
  case 'configure': return <StatusBadge tone="warning">待配置工序</StatusBadge>;
  case 'quantity_review': return <StatusBadge tone="warning">待 IE 核量</StatusBadge>;
  case 'finishing': return <StatusBadge tone="danger">正在做尾</StatusBadge>;
  case 'reworking': return <StatusBadge tone="danger">正在返工</StatusBadge>;
  case 'done': return <StatusBadge tone="success">已完成</StatusBadge>;
  default: return null;
 }
}

export function InspectionStatus({row}:{row:QualityDirectoryItem}){
 if(row.source.kind==='garment'&&row.hasWork&&row.workStage==='reworking')return <WorkStatus stage={row.workStage}/>;
 if(!row.inspected)return <StatusBadge tone="warning">待检查</StatusBadge>;
 if(row.source.kind==='garment'&&row.result)return <StatusBadge tone="success">已检查</StatusBadge>;
 if(row.result==='passed')return <StatusBadge tone="success">本批检查合格</StatusBadge>;
 if(row.result==='problem')return <StatusBadge tone="warning">需处理</StatusBadge>;
 return <StatusBadge>已检查，结论待核</StatusBadge>;
}
