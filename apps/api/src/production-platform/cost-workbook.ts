import {costLayout,type CostReview} from '@dx-rework/contracts/digital-quotation';
import {zip} from '../reporting/xlsx-workbook.js';

const ss='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const rel='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const drawing='http://schemas.openxmlformats.org/drawingml/2006';
const types='application/vnd.openxmlformats-officedocument.';
const relationships=(items:string[][])=>`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items.map(([type,path],i)=>
 `<Relationship Id="rId${i+1}" Type="${rel}/${type}" Target="${path}"/>`).join('')}</Relationships>`;
const widths=[14,22,13,13,17,12,13,10,10,12,20];
const fonts=[10,11,16].map((size,i)=>`<font>${i?'<b/>':''}<sz val="${size}"/><name val="Microsoft YaHei"/></font>`);
const formats=[[0,0,0],[0,0,4],[1,2,4],[2,0,0],[1,3,0],[1,2,0]];
const styles=`<styleSheet xmlns="${ss}"><fonts count="3">${fonts.join('')}</fonts><fills count="4">
 <fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>
 ${['FFFFFF00','FFF1F5F9'].map(color=>`<fill><patternFill patternType="solid"><fgColor rgb="${color}"/></patternFill></fill>`).join('')}</fills>
 <borders count="1"><border><left style="thin"/><right style="thin"/><top style="thin"/><bottom style="thin"/></border></borders>
 <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
 <cellXfs count="6">${formats.map(([font,fill,num])=>`<xf fontId="${font}" numFmtId="${num}" fillId="${fill}" borderId="0" xfId="0" applyNumberFormat="1" applyFill="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>`).join('')}</cellXfs>
 <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
const picture=`<xdr:wsDr xmlns:xdr="${drawing}/spreadsheetDrawing" xmlns:a="${drawing}/main" xmlns:r="${rel}">
 <xdr:twoCellAnchor editAs="twoCell"><xdr:from><xdr:col>8</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>1</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from>
 <xdr:to><xdr:col>11</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>6</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to>
 <xdr:pic><xdr:nvPicPr><xdr:cNvPr id="1" name="款图"/><xdr:cNvPicPr/></xdr:nvPicPr>
 <xdr:blipFill><a:blip r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill>
 <xdr:spPr><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:twoCellAnchor></xdr:wsDr>`;
const xml=(s:string)=>Array.from(s).filter(c=>c>=' '||'\n\r\t'.includes(c)).join('').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');

export function costWorkbook(review:CostReview,image?:Buffer){
 const grid=costLayout(review),merges:string[]=['I2:K6'];
 const data=grid.map((cells,i)=>{
  let col=0,height=24;
  const body=cells.map(c=>{
   const at=String.fromCharCode(65+col)+(i+1);
   const width=widths.slice(col,col+c.span).reduce((a,b)=>a+b,0);
   height=Math.min(409,Math.max(height,c.kind==='title'?32:16*c.text.split('\n').reduce((n,v)=>n+Math.max(1,Math.ceil(v.replace(/[^ -~]/g,'aa').length/(width-1))),0)));
   col+=c.span;
   if(c.span>1&&c.kind!=='image')merges.push(at+':'+String.fromCharCode(64+col)+(i+1));
   const style={plain:0,amount:1,total:c.numeric?2:5,title:3,label:4,image:0}[c.kind];
   const numeric=c.numeric&&c.numeric.replace(/[^0-9]/g,'').length<=15;
   return `<c r="${at}" s="${style}" ${numeric?`t="n"><v>${c.numeric}</v>`:`t="inlineStr"><is><t xml:space="preserve">${xml(c.numeric??c.text)}</t></is>`}</c>`;
  }).join('');
  return `<row r="${i+1}" ht="${height}" customHeight="1">${body}</row>`;
 }).join('');
 const sheet=`<worksheet xmlns="${ss}" xmlns:r="${rel}"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>
 <cols>${widths.map((w,i)=>`<col min="${i+1}" max="${i+1}" width="${w}" customWidth="1"/>`).join('')}</cols>
 <sheetData>${data}</sheetData><mergeCells count="${merges.length}">${merges.map(ref=>`<mergeCell ref="${ref}"/>`).join('')}</mergeCells>
 <pageMargins left="0.25" right="0.25" top="0.35" bottom="0.35" header="0" footer="0"/>
 <pageSetup paperSize="9" orientation="portrait" fitToWidth="1" fitToHeight="0"/>${image?'<drawing r:id="rId1"/>':''}</worksheet>`;
 const overrides=[['workbook','spreadsheetml.sheet.main'],['styles','spreadsheetml.styles'],['worksheets/sheet1','spreadsheetml.worksheet']];
 if(image)overrides.push(['drawings/drawing1','drawing']);
 return zip([
  {name:'[Content_Types].xml',content:`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  ${overrides.map(([path,type])=>`<Override PartName="/xl/${path}.xml" ContentType="${types}${type}+xml"/>`).join('')}</Types>`},
  {name:'_rels/.rels',content:relationships([['officeDocument','xl/workbook.xml']])},
  {name:'xl/workbook.xml',content:`<workbook xmlns="${ss}" xmlns:r="${rel}"><sheets><sheet name="成本核价单" sheetId="1" r:id="rId1"/></sheets><definedNames><definedName name="_xlnm.Print_Area" localSheetId="0">'成本核价单'!$A$1:$K$${grid.length}</definedName></definedNames></workbook>`},
  {name:'xl/_rels/workbook.xml.rels',content:relationships([['worksheet','worksheets/sheet1.xml'],['styles','styles.xml']])},
  {name:'xl/styles.xml',content:styles},{name:'xl/worksheets/sheet1.xml',content:sheet},
  ...image?[{name:'xl/media/style.png',content:image},{name:'xl/drawings/drawing1.xml',content:picture},
   {name:'xl/worksheets/_rels/sheet1.xml.rels',content:relationships([['drawing','../drawings/drawing1.xml']])},
   {name:'xl/drawings/_rels/drawing1.xml.rels',content:relationships([['image','../media/style.png']])}]:[],
 ]);
}
