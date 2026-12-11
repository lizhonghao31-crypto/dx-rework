export type TailReturnEvidence={
 note:string;returnNodes:string[];problemCategories:string[];
 photos:Array<{attachmentId:string;name:string}>;
};

export function TailReturnEvidencePanel({evidence,photoUrl}:{evidence:TailReturnEvidence;photoUrl:(id:string)=>string}){
 return <section aria-label="原尾查退回依据">
  <h3>原尾查退回依据</h3>
  <dl>
   <div><dt>受影响工序</dt><dd>{evidence.returnNodes.join("、")}</dd></div>
   <div><dt>问题类别</dt><dd>{evidence.problemCategories.join("、")}</dd></div>
   <div><dt>原尾查说明</dt><dd>{evidence.note}</dd></div>
  </dl>
  {!!evidence.photos.length&&<ul aria-label="原尾查照片">
   {evidence.photos.map(photo=><li key={photo.attachmentId}>
    <a href={photoUrl(photo.attachmentId)} target="_blank" rel="noreferrer">{photo.name}</a></li>)}
  </ul>}
 </section>;
}
