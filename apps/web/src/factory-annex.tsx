import type {InstructionSheet} from '@dx-rework/contracts/production-instruction';

export function FactoryAnnexTable({sheet}:{sheet:InstructionSheet}){
 const annex=sheet.factoryAnnex;
 if(!annex)return <p>{sheet.isPublishedSnapshot?'本版没有可查看的工厂附表，未套用当前资料。':'暂无可查看的工厂资料。'}</p>;
 const {allocations,factories,steps,cutting}=annex;
 const pieces=allocations.reduce((s,line)=>s+line.quantity,0);
 const sequence=[
  ...(sheet.document.preshrink==='需要预缩'?[{label:'预缩',factory:'按制单要求'}]:[]),
  {label:'裁床',factory:cutting==='in_house'?'本厂裁剪':cutting==='outsourced'?'外厂裁剪':'选厂待确认'},
  ...steps,{label:'车缝加工',factory:allocations.length?'见分厂明细':'待选厂'},{label:'回仓',factory:'本厂仓库'}];
 return <section className="factory-annex" aria-label="工艺路线与工厂附表">
  <div className="annex-summary"><strong>内部用表</strong><span>{sheet.isPublishedSnapshot?'发布时资料':'本单当前资料'} · {sheet.document.styleName||'款名待补'} · {sheet.order.lines.length} 个 PO</span><span>对外打印不含本表</span></div>
  <h4>工艺路线</h4>
  <ol>{sequence.map(({label,factory},i)=><li key={i}><b>{i+1} {label}</b><span>{factory||'工厂待确认'}</span></li>)}</ol>
  <h4>加工厂分配 {pieces} 件</h4>
  {allocations.length?<table><thead><tr>{['加工厂','PO 号','颜色','件数','工厂交期'].map(x=><th key={x}>{x}</th>)}</tr></thead>
   <tbody>{allocations.map((r,i)=><tr key={i}><td>{r.factory}</td><td>{r.po||'—'}</td><td>{r.color}</td><td>{r.quantity}</td><td>{r.factoryDate||'待确认'}</td></tr>)}</tbody></table>:<p>暂无已核实的加工厂分配</p>}
  <h4>工厂通讯录</h4>
  {factories.length?<table><thead><tr>{['工厂名称 / 编号','负责工序','联系人','电话','工厂地址'].map(x=><th key={x}>{x}</th>)}</tr></thead>
   <tbody>{factories.map((r,i)=><tr key={i}><td>{r.name}<small>{r.code}</small></td><td>{r.work.join('、')}</td>
    <td>{r.person||'—'}</td><td>{r.phone||'—'}</td><td>{r.address||'—'}</td></tr>)}</tbody></table>:<p>暂无已核实的工厂资料</p>}
 </section>;
}
