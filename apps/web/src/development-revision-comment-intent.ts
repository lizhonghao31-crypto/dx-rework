import {createContext} from 'react';
import type {DevelopmentCommentRevisionLink} from '@dx-rework/contracts/digital-development-technical';
import type {DevelopmentRevision} from '@dx-rework/contracts/digital-development-rounds';

export type RevisionCommentIntent={
 ref:NonNullable<DevelopmentRevision['customerCommentRef']>;
 text:string;
 evidenceRefs:readonly string[];
 repeatBase?:{sourceId:string;roundNumber:number};
};
export const RevisionCommentIntentContext=createContext<{
 target:RevisionCommentIntent|null;
 start:(intent:RevisionCommentIntent)=>void;
 clear:(intent:RevisionCommentIntent)=>void;
}|null>(null);

export function originalCommentRevisionEntry(link:Pick<DevelopmentCommentRevisionLink,'sourceId'|'roundNumber'|'status'|'timeRequestId'>){
 if(link.timeRequestId)return {path:`ui/digital-production?timeRequest=${link.timeRequestId}`,label:'查看复版时效审批'};
 return {path:`ui/digital-production?workspace=designer&section=workspace&area=development&development=${link.sourceId}&round=${link.roundNumber}`,
  label:link.status==='published'?'查看复版结果':'继续原复版单'};
}
