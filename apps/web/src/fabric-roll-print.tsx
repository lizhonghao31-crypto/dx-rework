import {useRef} from 'react';
import {fabricDefects,fabricLoss,rollScore,rollTotals,type InspectionReport} from '@dx-rework/contracts/bulk-preparation';
import {measure,percent} from './fabric-roll-report.js';
import './fabric-roll-print.css';

type Report=InspectionReport&{result:string|null;inspectedAt:string|null;note:string;material:string};
const day=(value?:string|null)=>value?new Date(Date.parse(value)+8*3600000).toISOString().slice(0,10):'—';
const headers=['匹号','客来重量','','客来长度','','实收长度','','差距','可用布封','',...fabricDefects,'备注','总分','损耗'];
export function FabricPrint({report}:{report:Report}){
 const root=useRef<HTMLDivElement>(null),sheet=report.worksheet,info=report.reportHeader;
 if(!sheet)return report.result?<small>{report.material} · 原报告未留存逐匹明细</small>:null;
 const {rolls}=sheet,sum=rollTotals(rolls);
 const sheets=Array.from({length:Math.ceil(rolls.length/10)},(_,i)=>rolls.slice(i*10,i*10+10));
 const print=()=>{
  const host=root.current;if(!host)return;
  const out=document.createElement('iframe');out.title='验布报告打印';out.className='fr-print-frame';
  host.appendChild(out);
  const doc=out.contentDocument,win=out.contentWindow;
  if(!doc||!win){out.remove();return;}
  doc.title='验布报告 · '+report.material;
  const rule=document.createElement('style');
  rule.textContent=printStyle;doc.head.appendChild(rule);
  for(const page of host.querySelectorAll(':scope > .fr-paper'))doc.body.appendChild(page.cloneNode(true));
  win.addEventListener('afterprint',()=>out.remove(),{once:true});
  void doc.fonts.ready.then(()=>{if(out.isConnected){win.focus();win.print();}});
 };
 return <details className="fr-preview"><summary>查看验布报告 · {report.material} · {rolls.length} 匹</summary>
  <button type="button" onClick={print}>打印验布报告</button>
  <div className="fr-scroll" ref={root}><style>{paper}</style>
   {sheets.map((rows,idx)=><section className="fr-paper" key={idx}>
    <h2>验布报告</h2>
    <div><span>布号 {sheet.fabricNo||'—'}</span><span>总匹数 {sheet.total??'—'}</span><span>检验匹数 {rolls.length}</span><span>供应商 {info?.supplier||'—'}</span></div>
    <div><span>款号 {info?.styles.join('、')||'—'}</span><span>厂单号 {sheet.factoryNo||'—'}</span><span>来布日期 {day(info?.arrival)}</span></div>
    <table><colgroup>{[8,9,6,9,6,9,6,9,9,6,...fabricDefects.map(()=>7.5),49,9,16].map((n,i)=><col key={i} style={{width:n+'mm'}}/>)}</colgroup>
     <thead><tr>{headers.map((name,i)=>name?<th key={i} colSpan={headers[i+1]===''?2:1}>{name}</th>:null)}</tr></thead>
     <tbody>{rows.map((r,i)=>{
      const score=rollScore(r);
      return <tr key={i}><td>{r.number}</td><td>{measure(r.weight)}</td><td>kg</td><td>{measure(r.expected)}</td><td>M</td><td>{measure(r.measured)}</td><td>M</td><td>{measure(r.measured-r.expected)}</td><td>{measure(r.width)}</td><td>CM</td>
       {fabricDefects.map(name=><td key={name}>{r.points[name]}</td>)}<td className="fr-note">{r.remark}</td><td>{measure(score)}</td><td>{percent(fabricLoss(score,r.measured))}</td></tr>;
     })}
     {idx===sheets.length-1&&<>
      <tr className="fr-total"><td>合计</td><td>{measure(sum.weight)}</td><td>kg</td><td>{measure(sum.expected)}</td><td>M</td><td>{measure(sum.measured)}</td><td>M</td><td>{measure(sum.difference)}</td><td colSpan={18}/><td>{measure(sum.score)}</td><td>—</td></tr>
      <tr className="fr-total"><td colSpan={27}>平均损耗</td><td>{percent(sum.average)}</td></tr></>}
     </tbody></table>
    {idx===sheets.length-1&&<aside>总备注 {report.note}</aside>}
    <div><span>检验结论 {report.result??'检验中'}</span><span>验布人 {info?.inspector||'—'}</span><span>日期 {day(report.inspectedAt)}</span><span>{idx+1} / {sheets.length}</span></div>
   </section>)}
  </div>
 </details>;
}
const paper=`
.fr-paper{font:10pt/1.35 "Microsoft YaHei","Noto Sans CJK SC",sans-serif;width:279mm;color:#101927;background:white;overflow-wrap:anywhere;break-after:page}
.fr-paper:last-child{break-after:auto}
.fr-paper h2{text-align:center;margin:0 0 3mm;font:bold 18pt/1.4 sans-serif;letter-spacing:3mm;color:#101927}
.fr-paper>div{display:flex;justify-content:space-between;gap:5mm;min-height:6mm;padding:0 1mm;align-items:center}
.fr-paper table{border-collapse:collapse;width:100%;margin:1mm 0;table-layout:fixed}
.fr-paper td,.fr-paper th{border:.24mm solid #555;text-align:center;padding:0 .3mm;line-height:1.1;height:9.05mm;font-size:8pt;white-space:normal;color:#101927;background:white}
.fr-paper th{height:14mm;font-size:9pt}
.fr-paper .fr-note{text-align:left;font-size:7pt;white-space:pre-wrap}
.fr-paper .fr-total td,.fr-paper th{background:#f5f7f9;font-weight:bold}
.fr-paper .fr-total td{height:7.6mm}
.fr-paper tr{break-inside:avoid}
.fr-paper aside{border:.24mm solid #666;padding:2mm;white-space:pre-wrap;min-height:10mm;margin:2mm 0}
`;
const printStyle='@page{size:A4 landscape;margin:10mm 9mm}body{margin:0;print-color-adjust:exact}'+paper;
