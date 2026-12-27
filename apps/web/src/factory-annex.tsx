import type {InstructionSheet} from '@dx-rework/contracts/production-instruction';

export function FactoryAnnexTable({sheet,editor=false}:{sheet:InstructionSheet;editor?:boolean}){
 const annex=sheet.factoryAnnex;
 if(!annex)return <p>{sheet.isPublishedSnapshot?'本版没有可查看的工厂附表，未套用当前资料。':'暂无可查看的工厂资料。'}</p>;
 const {allocations,factories,steps,cutting}=annex;
 const pieces=allocations.reduce((s,line)=>s+line.quantity,0);
 const sewing=factories.filter(row=>row.work.includes('车缝加工'));
 const processing=factories.filter(row=>row.work.some(step=>step!=='车缝加工'));
 const sequence=[
  ...(sheet.document.preshrink==='需要预缩'?[{label:'预缩',factory:'按制单要求'}]:[]),
  {label:'裁床',factory:cutting==='in_house'?'本厂裁剪':cutting==='outsourced'?'外厂裁剪':'选厂待确认'},
  ...steps,{label:'车缝加工',factory:allocations.length?'见分厂明细':'待选厂'},{label:'回仓',factory:'本厂仓库'}];
 const summary=<div className="annex-summary"><strong>内部用表</strong><span>{sheet.isPublishedSnapshot?'发布时资料':'本单当前资料'} · {sheet.document.styleName||'款名待补'} · {sheet.order.lines.length} 个 PO</span><span>对外打印不含本表</span></div>;
 // Old snapshots may contain identical display names. Never combine those,
 // or regroup separate PO rows in the print document.
 const groups:Array<typeof allocations>=[];
 for(const row of allocations){
  const prev=groups.at(-1);
  if(editor&&prev?.[0]?.factory===row.factory&&sewing.filter(f=>f.name===row.factory).length===1)prev.push(row);
  else groups.push([row]);
 }
 return <section className="factory-annex" aria-label="工艺路线与工厂附表">
  {!editor&&summary}
  <h4>工艺路线</h4>
  <ol>{sequence.map(({label,factory},i)=><li key={i}><b>{editor?<i>{i+1}</i>:i+1} {label}</b><span>{factory||'工厂待确认'}</span></li>)}</ol>
  <h4>加工厂分配 <span>{editor&&sewing.length>0?sewing.length+' 家加工厂 · ':''}{pieces} 件</span></h4>
  {allocations.length?<table className="annex-lines"><thead><tr>{['加工厂','PO 号','颜色','件数','工厂交期'].map(x=><th key={x}>{x}</th>)}</tr></thead>
   {groups.map((rows,key)=><tbody key={key}>{rows.map((r,i)=><tr key={i}>
    {i===0&&<td rowSpan={rows.length} data-label="加工厂">{r.factory}{rows.length>1&&<small>{rows.reduce((sum,row)=>sum+row.quantity,0)} 件</small>}</td>}
    <td data-label="PO 号">{r.po||'—'}</td><td data-label="颜色">{r.color}</td><td data-label="件数">{r.quantity}</td><td data-label="工厂交期">{r.factoryDate||'待确认'}</td>
   </tr>)}</tbody>)}</table>:<p>暂无已核实的加工厂分配</p>}
  <h4>工厂通讯录{editor&&factories.length>0&&<span>加工厂 {sewing.length} 家 · 工艺厂 {processing.length} 家</span>}</h4>
  {factories.length?<table className="annex-contacts"><thead><tr>{['工厂名称 / 编号','负责工序','联系人','电话','工厂地址'].map(x=><th key={x}>{x}</th>)}</tr></thead>
   <tbody>{factories.map((r,i)=><tr key={i}><td data-label="工厂">{r.name}<small>{r.code}</small></td><td data-label="负责工序">{r.work.join('、')}</td>
    <td data-label="联系人">{r.person||'—'}</td><td data-label="电话">{r.phone||'—'}</td><td data-label="工厂地址">{r.address||'—'}</td></tr>)}</tbody></table>:<p>暂无已核实的工厂资料</p>}
  {editor&&summary}
 </section>;
}
