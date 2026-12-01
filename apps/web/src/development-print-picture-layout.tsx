import type {CSSProperties} from 'react';
import type {DevelopmentPrintImage,DevelopmentPrintLayers} from '@dx-rework/contracts/development-print-sheets';

export const defaultPrintPictureHeight=55*96/25.4;
const gap=2*96/25.4;
const padding=96/25.4;

const coordinate=(value:number)=>`${value*100}%`;
function PrintMarks({picture,anchor}:{picture:DevelopmentPrintImage;anchor:'image'|'tile'}){
 const arrows=anchor==='image'?picture.marks.filter(mark=>mark.kind==='arrow'):[];
 return <>
  {arrows.length>0&&<svg className="development-print-arrows" viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-label="图上箭头">
   {arrows.map(mark=><g key={mark.id}>
    <defs><marker id={`arrow-${mark.id}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="#262626"/></marker></defs>
    <line x1={mark.from.x*1000} y1={mark.from.y*1000} x2={mark.to.x*1000} y2={mark.to.y*1000} stroke="#262626"
     strokeWidth="1.25" vectorEffect="non-scaling-stroke" markerEnd={`url(#arrow-${mark.id})`}/>
   </g>)}
  </svg>}
  {picture.marks.flatMap(mark=>mark.kind==='text'&&mark.anchor===anchor?
   [<span key={mark.id} data-print-mark={mark.id} className="development-print-image-text"
    style={{left:coordinate(mark.at.x),top:coordinate(mark.at.y),fontSize:`${mark.size}pt`}}>{mark.text}</span>]:[])}
 </>;
}
export function DevelopmentPrintPictures({layers,imageUrl,files}:{layers:DevelopmentPrintLayers;imageUrl:(id:string)=>string;files:Map<string,string>}){
 const {areaHeight,images}=layers,inner=areaHeight-2*padding;
 const rightRatio=(inner-gap)/(3*inner-gap);
 const style={'--print-area-height':`${areaHeight}px`,'--print-photo-gap':`${gap}px`,'--print-photo-padding':`${padding}px`,
  '--print-right-ratio':rightRatio} as CSSProperties;
 return <>
  <h3 className="development-paper-bar development-print-selected-heading">款式图
   <small>{images.map((picture,index)=>`${index+1} · ${files.get(picture.attachmentId)??'款图'}`).join('　')}</small>
  </h3>
  <div className="development-print-image-area" data-print-picture-area data-count={images.length} style={style}>
   {!images.length&&<p>未登记款图</p>}
   {images.map((picture,index)=><div className="development-print-image-tile" key={picture.attachmentId} data-print-picture={picture.attachmentId} aria-label={`图 ${index+1}`}>
    <div className="development-print-original-image" style={{'--print-image-ratio':picture.width/picture.height} as CSSProperties}>
     <img draggable={false} src={imageUrl(picture.attachmentId)} alt={files.get(picture.attachmentId)??'款图'}/>
     <PrintMarks picture={picture} anchor="image"/>
    </div>
    <PrintMarks picture={picture} anchor="tile"/>
   </div>)}
  </div>
 </>;
}

export function measuredDevelopmentPictureHeight(root:HTMLElement){
 const flow=root.querySelector<HTMLElement>('.development-print-page[data-print-document="版单"] .development-print-page__content');
 const area=flow?.querySelector<HTMLElement>('[data-print-picture-area]');
 if(!flow||!area)return defaultPrintPictureHeight;
 const column=area.closest('.development-paper-left')!;
 const inside=column.getBoundingClientRect().bottom-(column.lastElementChild?.getBoundingClientRect().bottom??0);
 const after=flow.getBoundingClientRect().bottom-(flow.lastElementChild?.getBoundingClientRect().bottom??0);
 return Math.max(defaultPrintPictureHeight,Math.min(84*96/25.4,Math.floor(area.getBoundingClientRect().height+Math.max(0,inside)+Math.max(0,after)-3)));
}
