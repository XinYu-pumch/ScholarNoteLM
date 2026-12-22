import {t as tr} from './i18n';
import DateRange,{dateRangeError} from './DateRange';
import NumberInput from './NumberInput';
import Field from './Field';
import {useRef,useState} from 'react';
import {Check,LoaderCircle} from 'lucide-react';

import DraftModal,{DraftCancel} from './DraftModal';
import {defaultFilters,message,type Filters,type Query} from './research-api';

export type FilterBatch={limit?:number;dates?:Pick<Filters,'start'|'end'>;jcr?:Pick<Filters,'jcr'|'quartiles'|'unknown'>};
export default function QueryFilterBatch({queries,onApply,onClose,locked=false}:{queries:Query[];locked?:boolean;onApply:(filters:FilterBatch)=>Promise<void>;onClose:()=>void}){
 const targets=queries.filter(q=>!q.archived&&q.source!=='zotero'),searchable=targets.filter(q=>q.source!=='import');
 const [filters,setFilters]=useState(()=>{
  const f=defaultFilters();
  if(searchable.length&&searchable.every(q=>q.filters.limit===searchable[0].filters.limit))f.limit=searchable[0].filters.limit;
  if(searchable.length&&searchable.every(q=>q.filters.start===searchable[0].filters.start&&q.filters.end===searchable[0].filters.end))Object.assign(f,{start:searchable[0].filters.start,end:searchable[0].filters.end});
  if(targets.length&&targets.every(q=>q.filters.jcr===targets[0].filters.jcr&&JSON.stringify([...q.filters.quartiles].sort())===JSON.stringify([...targets[0].filters.quartiles].sort())&&q.filters.unknown===targets[0].filters.unknown))Object.assign(f,{jcr:targets[0].filters.jcr,quartiles:targets[0].filters.quartiles,unknown:targets[0].filters.unknown});
  return f;
 });
 const [limit,setLimit]=useState(false),[dates,setDates]=useState(false),[jcr,setJcr]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const jcrLocked=locked&&targets.length>searchable.length;
 const baseline=useRef(JSON.stringify({filters,limit,dates,jcr}));
 async function persist(){
  if(jcr&&jcrLocked)throw new Error('文献库任务运行中，暂时不能更改当前文献集合');
  if(!limit&&!dates&&!jcr)throw new Error('至少选择一种筛选条件');
  if(limit&&(!Number.isInteger(filters.limit)||filters.limit<1||filters.limit>10000))throw new Error('目标文献数须为 1–10000 的整数');
  const dateError=dateRangeError(filters.start,filters.end);
  if(dates&&dateError)throw new Error(dateError);
  await onApply({...limit?{limit:filters.limit}:{},...dates?{dates:{start:filters.start,end:filters.end}}:{},...jcr?{jcr:{jcr:filters.jcr,quartiles:filters.quartiles,unknown:filters.unknown}}:{}});onClose();
 }
 async function save(){if(dates&&dateRangeError(filters.start,filters.end)){setError('');return;}setBusy(true);setError('');try{await persist();}catch(e){setError(message(e));}finally{setBusy(false);}}
 return <DraftModal dirty={JSON.stringify({filters,limit,dates,jcr})!==baseline.current} busy={busy} save={persist} title={tr("批量筛选")} subtitle={tr("应用到当前 {p0} 条未归档检索式（含停用条目），之后仍可逐条调整。",{p0:targets.length})} onClose={()=>{if(!busy)onClose();}}>
  <form className="batch-filter-form" onSubmit={e=>{e.preventDefault();void save();}}>
   <section><label className="batch-filter-toggle"><input type="checkbox" checked={limit} disabled={busy||!searchable.length} onChange={e=>setLimit(e.target.checked)}/>{tr("统一目标文献数")}</label><fieldset disabled={busy||!limit}><Field>{tr("目标文献数")}<NumberInput min={1} max={10000} disabled={busy||!limit} value={filters.limit} onValueChange={limit=>setFilters({...filters,limit})}/></Field></fieldset></section>
   <section><label className="batch-filter-toggle"><input type="checkbox" checked={dates} disabled={busy||!searchable.length} onChange={e=>setDates(e.target.checked)}/>{tr("统一日期")}</label><fieldset disabled={busy||!dates}><DateRange start={filters.start} end={filters.end} disabled={busy||!dates} onChange={range=>setFilters({...filters,...range})}/><p className="quiet small">{tr("留空表示不限日期。日期改变后，已有检索结果需重新执行。")}</p></fieldset></section>
   <section><label className="batch-filter-toggle"><input type="checkbox" checked={jcr} disabled={busy||jcrLocked&&!jcr} onChange={e=>setJcr(e.target.checked)}/>{tr("统一 JCR 分区")}</label><fieldset disabled={busy||!jcr||jcrLocked}><div className="wb-quartiles">{['Q1','Q2','Q3','Q4'].map(q=><label key={q}><input type="checkbox" checked={filters.jcr&&filters.quartiles.includes(q)} onChange={e=>{const quartiles=e.target.checked?[...(filters.jcr?filters.quartiles:[]),q]:filters.quartiles.filter(v=>v!==q);setFilters({...filters,quartiles,jcr:!!quartiles.length});}}/>{q}</label>)}</div><p className="quiet small">{tr("未匹配期刊或无分区的文献不计入目标数量。")}</p><p className="quiet small">{tr("不选表示不限分区。数量不足时，可点击“更新检索”。")}</p></fieldset></section>
   {targets.length>searchable.length&&<p className="quiet small">{tr("其中")}{targets.length-searchable.length} {tr("条为导入 XML，仅立即应用 JCR，保留原数量和日期。")}</p>}
   <p className="quiet small">{tr("只替换勾选的条件。更新检索成功后，PubMed 来源才会变更纳入文献。")}</p>
   {jcrLocked&&<p className="quiet small">{tr("文献库任务运行中，暂时不能更改当前文献集合")}</p>}
   {error&&(!dates||error!==dateRangeError(filters.start,filters.end))&&<div className="wb-alert" role="alert">{tr(error)}</div>}
   <div className="modal-actions"><DraftCancel className="button secondary" disabled={busy}>{tr("取消")}</DraftCancel><button type="submit" className="button primary" disabled={busy||jcr&&jcrLocked||(!limit&&!dates&&!jcr)||!targets.length}>{busy?<LoaderCircle className="spin" size={15}/>:<Check size={15}/>} {busy?tr("正在应用…"):tr("应用到全部检索式")}</button></div>
  </form>
 </DraftModal>;
}
