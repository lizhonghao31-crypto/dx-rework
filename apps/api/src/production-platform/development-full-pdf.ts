import { customerPoDate } from "@dx-rework/contracts/digital-production";
import {fileURLToPath} from 'node:url';
import PDFDocument from 'pdfkit';
import {developmentCraftRequirementOptions,type DevelopmentPublishedVersion} from '@dx-rework/contracts/digital-development';
import {ApplicationError} from '../platform/errors.js';

export type DevelopmentPdfAsset={filename:string;bytes:Buffer;width:number;height:number}|{filename:string;href:string};
type Cell=string|number|null|undefined;
const show=(value:Cell)=>value===null||value===undefined||value===''?'—':String(value);
const yesNo=(value:boolean)=>value?'有':'无';
const labelByKind={款图:'款图',局部图:'局部图',菲林:'二次工艺图',工艺开发板:'二次工艺定位图'} as const;

export const developmentPdfFileLabel=(value:string)=>Array.from(value,c=>c.charCodeAt(0)<32||c.charCodeAt(0)===127?' ':c).join('').trim();

export function developmentFullPdfName(exact:DevelopmentPublishedVersion){
 const number=developmentPdfFileLabel(exact.numberedIdentity?.orderNumber||exact.designStyleNo||exact.temporaryStyleNo||exact.sourceId).replace(/[\\/:*?"<>|]/g,'-');
 return `${number}-第${exact.roundNumber}轮-v${exact.documentVersion}-完整版.pdf`;
}

class DevelopmentPdfLayout{
 private y=0;
 private pageContentTop=0;
 private readonly margin=32;
 private readonly line=14;
 private readonly pad=5;
 private readonly fontSize=10;
 readonly width:number;
 private readonly bottom:number;
 private pages=0;
 constructor(private readonly pdf:PDFKit.PDFDocument,private readonly identity:string,private readonly signal:AbortSignal){
  pdf.font(fileURLToPath(new URL('../assets/contract-chinese.ttf',import.meta.url))).fontSize(this.fontSize);
  this.width=pdf.page.width-2*this.margin;
  this.bottom=pdf.page.height-50;
  this.header();
 }
 private header(){
  this.signal.throwIfAborted();
  if(++this.pages>120)throw new ApplicationError('DEVELOPMENT_PDF_LIMIT','该版本的明细超过一次 PDF 的页数上限，未生成文件。',422);
  this.y=this.margin;
  this.pdf.fontSize(10).fillColor('#334155');
  const lines=this.wrap(this.identity,this.width);
  this.drawLines(lines,this.margin,this.y,this.width);
  this.y+=lines.length*this.line+12;
  this.pageContentTop=this.y;
 }
 private page(){this.pdf.addPage();this.header();}
 private ensure(height:number){if(this.y+height>this.bottom)this.page();}
 private wrap(value:Cell,width:number){
  const lines:string[]=[];
  for(const part of show(value).split(/\r\n|\r|\n/)){
   let line='';
   for(const ch of part){
    if(line&&this.pdf.widthOfString(line+ch)>width){lines.push(line);line=ch;}
    else line+=ch;
   }
   lines.push(line);
  }
  return lines;
 }
 private drawLines(lines:readonly string[],x:number,y:number,width:number,link?:string){
  for(const [i,line] of lines.entries())this.pdf.text(line,x,y+i*this.line,{width,lineBreak:false,...(link?{link,underline:true}:{})});
 }
 private heading(title:string){
  this.pdf.fontSize(13).fillColor('#13294b');
  this.pdf.text(title,this.margin,this.y,{width:this.width,lineBreak:false});
  this.pdf.fontSize(this.fontSize);
  this.y+=22;
 }
 table(title:string,headers:readonly string[],ratios:readonly number[],rows:readonly (readonly Cell[])[]){
  const widths=ratios.map(ratio=>ratio*this.width);
  const wrap=(row:readonly Cell[])=>widths.map((width,index)=>this.wrap(row[index],width-2*this.pad));
  const render=(cells:readonly (readonly string[])[],lines:number,header=false)=>{
   const height=lines*this.line+2*this.pad;
   let x=this.margin;
   for(const [i,width] of widths.entries()){
    if(header)this.pdf.rect(x,this.y,width,height).fill('#edf1f7');
    this.pdf.rect(x,this.y,width,height).lineWidth(.5).stroke('#a4adbf');
    this.pdf.fillColor('#17243c');
    this.drawLines(cells[i]!,x+this.pad,this.y+this.pad,width-2*this.pad);
    x+=width;
   }
   this.y+=height;
  };
  const columns=wrap(headers),headerLines=Math.max(...columns.map(cell=>cell.length));
  const rowsToDraw=rows.length?rows:[['—']];
  const freshCapacity=Math.floor((this.bottom-this.pageContentTop-22-headerLines*this.line-4*this.pad)/this.line);
  const firstLines=Math.max(...wrap(rowsToDraw[0]!).map(cell=>cell.length));
  this.ensure(headerLines*this.line+4*this.pad+this.line*(firstLines<=freshCapacity?firstLines:1)+22);
  this.heading(title);
  render(columns,headerLines,true);
  for(const [rowIndex,row] of rowsToDraw.entries()){
   const cells=wrap(row);
   const count=Math.max(...cells.map(cell=>cell.length));
   let start=0;
   while(start<count){
    this.signal.throwIfAborted();
    let available=Math.floor((this.bottom-this.y-2*this.pad)/this.line);
    const continuation=start?1:0;
    // Keep a normal row together. Split only a row that cannot fit even on
    // a fresh page with its section heading and repeated table headers.
    if(available<1+continuation||(!start&&count<=freshCapacity&&available<count)){
     this.page();this.heading(title+'（续）');render(columns,headerLines,true);
     available=Math.floor((this.bottom-this.y-2*this.pad)/this.line);
    }
    const lines=Math.min(count-start,available-continuation);
    const fragment=cells.map(cell=>cell.slice(start,start+lines));
    // Repeat both the table heading and a stable row reference on a split row.
    if(start)for(const [index,cell] of fragment.entries())cell.unshift(index===0?`续 #${rowIndex+1}`:'');
    render(fragment,lines+continuation);
    start+=lines;
   }
  }
  this.y+=12;
 }
 private assetCaption(lines:readonly string[],href?:string){
  for(let start=0;start<lines.length;){
   this.signal.throwIfAborted();
   this.ensure(this.line+10);
   const available=Math.floor((this.bottom-this.y-10)/this.line);
   if(available<1)throw new ApplicationError('DEVELOPMENT_PDF_LIMIT','该版本图注无法放入 PDF 页面，未生成文件。',422);
   const part=lines.slice(start,start+available);
   this.pdf.fillColor(href?'#204e80':'#17243c');
   this.drawLines(part,this.margin,this.y,this.width,href);
   this.y+=part.length*this.line+10;
   start+=part.length;
  }
 }
 asset(title:string,asset:DevelopmentPdfAsset){
  const lines=this.wrap(title+' · '+asset.filename,this.width);
  if('href' in asset){
   this.assetCaption(lines,asset.href);
   return;
  }
  // Keep the full original at its usual size where possible. Paginate the
  // surplus caption first and keep its last lines with the uncut image.
  const freshHeight=this.bottom-this.pageContentTop;
  const imageHeight=Math.min(530,Math.floor(freshHeight-this.line-12));
  if(imageHeight<=0)throw new ApplicationError('DEVELOPMENT_PDF_LIMIT','该版本图片无法放入 PDF 页面，未生成文件。',422);
  const extent=Math.min(this.width/asset.width,imageHeight/asset.height);
  const width=asset.width*extent,height=asset.height*extent;
  const extra=Math.max(0,lines.length-Math.floor((freshHeight-height-12)/this.line));
  if(extra)this.assetCaption(lines.slice(0,extra));
  const last=lines.slice(extra);
  this.ensure(last.length*this.line+height+12);
  this.pdf.fillColor('#17243c');
  this.drawLines(last,this.margin,this.y,this.width);
  this.y+=last.length*this.line+2;
  this.pdf.image(asset.bytes,this.margin,this.y,{width,height});
  this.y+=height+10;
 }
 close(){
  for(let index=0;index<this.pages;index++){
   this.pdf.switchToPage(index);
   this.pdf.fontSize(9).fillColor('#44536b');
   this.pdf.text(`以系统发布版为准    第 ${index+1} / ${this.pages} 页`,this.margin,this.pdf.page.height-32,{width:this.width,align:'right',lineBreak:false});
  }
  this.pdf.end();
 }
}

export async function renderDevelopmentFullPdf(exact:DevelopmentPublishedVersion,assets:ReadonlyMap<string,DevelopmentPdfAsset>,signal:AbortSignal){
 const d=exact.document,workbench=d.workbenchSheet;
 const number=exact.numberedIdentity?.orderNumber||exact.designStyleNo||exact.temporaryStyleNo||exact.sourceId;
 const revision=exact.printRevision;
 const identity=[number,revision?.revisionNumber?`复版${revision.revisionNumber}`:null,`本单第 ${exact.roundNumber} 轮`,
  `资料 v${exact.documentVersion}`,revision?`原开发轮次 第 ${revision.sourceRound} 轮`:null,
  revision?.motherOrderNumber?`母单号 ${revision.motherOrderNumber}`:null,'开发单完整版'].filter(Boolean).join(' · ');
 const pdf=new PDFDocument({size:'A4',margin:0,bufferPages:true,info:{Title:identity}});
 const chunks:Buffer[]=[];
 const result=new Promise<Buffer>((resolve,reject)=>{
  pdf.on('data',(chunk:Buffer)=>chunks.push(chunk));
  pdf.once('end',()=>resolve(Buffer.concat(chunks)));
  pdf.once('error',reject);
 });
 try{
  const layout=new DevelopmentPdfLayout(pdf,identity,signal);
  const fields=(title:string,rows:readonly (readonly Cell[])[])=>layout.table(title,['项目','原发布资料'],[.25,.75],rows);
  fields('款图与制作说明',[['款号',exact.designStyleNo],['客户',exact.customerCode],['设计师',exact.designerName],['款式（品名）',workbench?.styleName],['品牌',workbench?.brand],['制作说明',d.instructions]]);
  const requirements=developmentCraftRequirementOptions(d);
  for(const kind of ['款图','局部图','菲林','工艺开发板'] as const){
   for(const [index,file] of d.files.filter(file=>file.kind===kind).entries()){
    const asset=assets.get(file.attachmentId);
    if(!asset)throw Error('Incomplete development PDF attachment set');
    const uses=requirements.filter(step=>d.craftRequirements?.find(craft=>craft.stepKey===step.key)?.attachmentIds.includes(file.attachmentId)).map(step=>step.label);
    layout.asset(`${labelByKind[kind]} ${index+1}${uses.length?' · '+uses.join(' / '):''}`,asset);
   }
  }
  fields('打板信息',[['衣类',d.templateConfirmed?d.template:null],['性别',workbench?.gender],['打板类型',workbench?.boardType??exact.developmentType],
   ['开发下单日期',d.orderDate],['预计样板完成日期',d.returnDate],['本轮打板数量',d.quantity],['历史打样尺码',d.sampleSize],['参考款说明',workbench?.referenceNote]]);
  if(workbench?.sewingRows.length)layout.table('颜色、尺码与制作数量',['颜色','尺码','制作数量（件）'],[.38,.32,.3],workbench.sewingRows.map(row=>[row.color,row.size,row.quantity]));
  const order=d.customerOrderDraft?.withOrder?d.customerOrderDraft.order:undefined;
  if(order?.lines.length)layout.table('发布资料中的原订单明细',['PO','款号','颜色','尺码','数量','客户交期'],[.19,.19,.16,.14,.14,.18],
   order.lines.flatMap(row=>row.sizes.map(size=>[row.formalPoNo||row.poNumber,row.formalStyleNo||row.temporaryStyleNo,row.color,size.size,size.quantity,customerPoDate(row)])));

  for(let index=0;index<Math.max(d.sizes.length,1);index+=5){
   const sizes=d.sizes.slice(index,index+5),unit=d.unit;
   const columns=[.25,.1,...sizes.map(()=>.65/sizes.length)];
   if(!sizes.length)columns[0]=.9;
   layout.table(d.sizes.length>5?`尺寸表 · 第 ${index+1}–${index+sizes.length} 列`:'尺寸表',
    ['尺寸项目','单位',...sizes.map((name,i)=>name||`第 ${index+i+1} 列`)],columns,[
     ...(sizes.length?[['制作数量（件）','件',...sizes.map((_,i)=>d.documentFormatVersion===2?d.sizeQuantities?.[index+i]:'历史未分码')]]:[]),
     ...d.measurements.map(row=>[row.name,unit,...sizes.map((_,i)=>row.values[index+i])]),
    ]);
  }
  const details=(values:readonly (readonly [string,Cell])[])=>values.filter(([,value])=>value!==undefined&&value!==null&&value!=='').map(([key,value])=>`${key}：${show(value)}`).join('\n');
  const prices=d.materials.some(row=>row.unitPrice||row.lineTotal||row.auxiliaryCatalog?.referencePricing);
  layout.table('面辅料',['序号 / 类别','品名 / 规格','供应与规格资料',prices?'数量 / 用量及原价':'数量 / 用量'],[.13,.27,.32,.28],d.materials.map((row,index)=>{
   const position=d.files.filter(file=>file.kind==='局部图').findIndex(file=>file.attachmentId===row.sampleAttachmentId);
   const ref=row.auxiliaryCatalog?.referencePricing;
   return [`${index+1} · ${row.category}`,details([['品名',row.name],['规格',row.specification],['材料标记',row.label],['辅料类型',row.auxiliaryKind]]),
    details([['供应商',row.supplier],['幅宽',row.width],['克重',row.weight],['成分',row.composition],['物料颜色',row.color],
     ['款式颜色',row.garmentColor],['使用部位',row.part],['已绑定实样',position>=0?`局部图 ${position+1}`:null],['设计预计到料',row.expectedDate]]),
    details([['数量',row.quantity?[row.quantity,row.quantityUnit].filter(Boolean).join(' '):null],['单件用量',row.consumption],
     ['材料单价',row.unitPrice?[row.unitPrice,'元',row.pricingUnit?`/ ${row.pricingUnit}`:''].filter(Boolean).join(' '):null],
     ['总价',row.lineTotal],['目录参考价',ref?`${ref.amount} 元 / ${ref.unit}`:null]])];
  }));
  fields('唛类',[['主唛',yesNo(d.mainLabel)],['主唛车法',d.mainLabelMethod],['码唛',yesNo(d.sizeLabel)],['洗水唛',yesNo(d.careLabel)]]);
  fields('工艺要求',[['工艺',requirements.filter(step=>step.key!=='外洗').map(step=>step.label).join(' / ')||d.craft],
   ['洗水',d.washing],['洗水方法',d.washing==='免洗'?null:d.washingMethod],['原洗水整烫说明',d.washingIroning],
   ['整烫方法',d.ironing],['包装方法',d.packaging],['朴号',d.interlining],['门筒朴',d.placketInterlining],['车缝线',d.sewingThread],
   ['纽门线',d.buttonholeThread],['针距',d.stitchDensity],['正装尺码',d.formalSizes],['休闲尺码',d.casualSizes]]);
  for(const step of requirements){
   const item=d.craftRequirements?.find(row=>row.stepKey===step.key);
   if(item)fields(step.label,[['部位',item.part],['规格 / 效果',item.specification],['制作说明',item.instructions],
    ['定位图',item.attachmentIds.map(id=>d.files.filter(file=>file.kind==='工艺开发板').findIndex(file=>file.attachmentId===id)+1).filter(index=>index>0).join('、')]]);
  }
  signal.throwIfAborted();
  layout.close();
  return await result;
 }catch(error){
  void result.catch(()=>undefined);
  pdf.destroy();
  throw error;
 }
}
