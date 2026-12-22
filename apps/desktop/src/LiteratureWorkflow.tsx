import {t as tr} from './i18n';
import {useQuery} from './useQuery';
import {useEffect,useState} from 'react';
import {ArrowRight,Database,Download,FileText,FolderOpen,LoaderCircle,Play,RefreshCw,Square,Trash2,Settings2,Import} from 'lucide-react';
import {ChunkBrowser,IndexProgress,type VectorStatus} from './Vector';
import {useApp} from './context';
import {rpc,message} from './research-api';
import {downloadChanged,type DownloadState} from './download-api';
import {type MarkdownStatus} from './markdown-api';
import {ProjectFilesActions} from './ProjectStorage';
import {taskResult} from './task-state';
import StageMenu from './StageMenu';
import {Modal} from './ui';
import './literature-workflow.css';
type Flow=import('./task-state').Pipeline & {id:string;mode:string;state:string;stage:string;error?:string;unindexed?:string[];stages:{stage:string;state:string;failed:number;completed:number;error?:string}[]};
type Scope='pdf'|'markdown'|'index'|'rebuild'|'recompute';
type Plan={counts:Record<string,number>};
const active=(state?:string)=>!!state&&['queued','running','stopping'].includes(state);
const stageNames:Record<string,string>={pipeline:'流水线处理',waiting:'等待开始',reconcile:'检查项目文件',download:'获取 PDF',markdown:'转换全文',index:'更新检索索引',stopping:'等待后台任务退出',clearing:'清理项目数据'};
const scopeNames:Record<Scope,string>={pdf:'删除 PDF 及相关处理文件',markdown:'删除转换文本及检索数据',index:'清除检索数据',rebuild:'重建检索索引',recompute:'重新分析全部文献'};
export default function LiteratureWorkflow({downloads,markdown,total,error,vectors,vectorError}:{vectors:VectorStatus|null;vectorError:string;downloads:DownloadState;markdown:MarkdownStatus|null;total:number;error:string}){
 const {project,notify,setPage,openSettings}=useApp();const [busy,setBusy]=useState(false),[inspect,setInspect]=useState(false);
 const flowQuery=useQuery<{job:Flow|null}>('library.status',{project:project.id},10000,1500,d=>active(d.job?.state));const flow=flowQuery.data?.job||null,flowError=flowQuery.error;
 const [scope,setScope]=useState<Scope|null>(null),[redundant,setRedundant]=useState(false),[plan,setPlan]=useState<Plan|null>(null),[maintenanceError,setMaintenanceError]=useState('');

 useEffect(()=>{if(!scope)return;let live=true;setPlan(null);setMaintenanceError('');void rpc<Plan>('library.plan',{project:project.id,scope,includeRedundant:redundant}).then(p=>{if(live)setPlan(p);}).catch(e=>{if(live)setMaintenanceError(message(e));});return()=>{live=false;};},[scope,redundant,project.id]);
 const indexing=active(vectors?.job?.state),converting=active(markdown?.job?.state),flowActive=active(flow?.state);
 const batch=downloads.batches.find(b=>['queued','running','paused'].includes(b.state));
 const locked=!markdown||!vectors||!flowQuery.data||busy||flowActive||indexing||converting||!!batch;
 const pdf=markdown?.pdfCount||0,md=markdown?.latestCount||0,abstracts=markdown?.abstractCount||0;
 const missing=Math.max(0,total-pdf),pending=markdown?.items.filter(i=>i.pdf&&(!i.ready||i.needsCleaning||i.needsConversion)).length||0;
 const pdfLatest=!!total&&(markdown?.downloadStatus?.latest??(pdf===total));
 const pdfPending=markdown?.downloadStatus?.pending??missing;
 const pdfStatus=!markdown?'正在读取下载状态…':batch?batch.state==='paused'?'下载已暂停':'正在下载':!total?'尚无文献':pdfLatest?'本轮下载已完成':tr("{p0} 篇待下载处理",{p0:pdfPending});
 const unprepared=Math.max(0,total-pdf-abstracts);
 const eligible=vectors?.eligibleDocuments??total;
 const connected=!!vectors?.configured&&(!vectors.connection||vectors.connection.state==='ready');
 const vectorLatest=!!eligible&&vectors?.readyDocuments===eligible&&!vectors?.metadataPending;
 async function run(action:string,args:Record<string,unknown>={}){setBusy(true);try{const result=await rpc<{registered?:number;invalid?:unknown[]}>(action,{project:project.id,...args});downloadChanged();if(action==='markdown.reconcile')notify(tr("本地文件已检查 · 新增或替换 {p0} 篇 PDF{p1}",{p0:result.registered||0,p1:result.invalid?.length?tr(' · {p0} 个文件无效',{p0:result.invalid.length}):''}));}catch(e){notify(message(e),{tone:'error'});}finally{setBusy(false);}}
 function progress(kind:'download'|'markdown'|'index'){
  const step=flow?.progress?.[kind];
  if(!flowActive||flow?.stage!=='pipeline'||!step)return null;
  const count=step.completed+step.skipped+step.failed;
  const waiting=kind==='markdown'?'等待可转换 PDF':'等待可索引文本';
  const name=step.state==='waiting'?waiting:step.state==='queued'&&kind==='markdown'?'等待转换设备':taskResult(step.state,step.failed);
  return <small className="workflow-stage-progress" title={tr(step.error||name)}>
   {tr(name)}{step.total>0?` · ${count}/${step.total}`:''}
   {!!step.total&&<progress aria-label={tr(stageNames[kind])} value={count} max={step.total}/>}
  </small>;
 }
 const status=!markdown||!vectors?'正在核对文献状态…':flowActive?`${flow?.mode==='clear'?tr('清理项目'):tr('一键更新')} · ${tr(stageNames[flow?.stage||'waiting']||flow?.stage)}`:batch?batch.state==='paused'?'下载已暂停':'正在下载缺失的 PDF':converting?'正在转换全文':indexing?'正在准备文献检索':!total?'先从检索工作台添加文献':!connected&&vectors.connection?.message?vectors.connection.message:vectorLatest&&!pending&&!unprepared?'当前文献均已准备完成':tr("{p0} 篇缺少可用材料 · {p1} 篇待转换 · {p2} / {p3} 篇可用于问答",{p0:unprepared,p1:pending,p2:vectors?.readyDocuments??'—',p3:total});
 function maintenance(value:Scope){setRedundant(false);setScope(value);}
 return <section className="literature-workflow" aria-label={tr("文献准备流程")}>
  <div className="workflow-top"><div><h2>{tr("准备文献")}</h2><p>{tr("下载全文，为问答和综述准备文献。")}</p></div><button className="button primary" disabled={locked||!total} onClick={()=>void run('library.start')}>{flowActive?<LoaderCircle className="spin" size={16}/>:<RefreshCw size={16}/>}{tr("一键更新文献")}</button></div>
  <div className="workflow-summary" aria-label={tr("文献准备概况")}>
   <div><span><FileText size={15}/>{tr("文献")}</span><strong>{total}</strong><small>{tr("已纳入当前项目")}</small><footer><button className="button secondary compact" onClick={()=>setPage('search')}>{tr("管理检索结果")}</button><StageMenu label={tr("文献操作")}><ProjectFilesActions disabled={locked}/></StageMenu></footer></div>
   <div><span><Download size={15}/>PDF</span><strong>{markdown?pdf:'—'} <small>/ {total}</small></strong>{progress('download')||<small>{tr(pdfStatus)}</small>}{!!missing&&<small>{missing} {tr("篇未获取全文")}{abstracts?tr(" · {p0} 篇使用摘要",{p0:abstracts}):''}</small>}<footer><button className="button secondary compact" disabled={locked||!missing} onClick={()=>void run('download.start',!pdfLatest&&markdown?.downloadStatus?{pmids:markdown.downloadStatus.pendingPmids}:{pmids:markdown?.items.filter(i=>!i.pdf).map(i=>i.pmid)})}><Download size={13}/>{pdfLatest&&missing?tr("重试未获取项"):tr("下载")}</button><StageMenu label={tr("PDF 操作")}><button className="text-button" disabled={locked||!missing} onClick={()=>void run('download.start',{mode:'zotero',pmids:markdown?.items.filter(i=>!i.pdf).map(i=>i.pmid)})}><Import size={14}/>{tr("从 Zotero 导入")}</button><button className="text-button" disabled={locked} onClick={()=>void run('markdown.reconcile')}><RefreshCw size={13}/>{tr("检查本地文件")}</button><button className="text-button" onClick={()=>void run('markdown.folder',{redundant:true})}><FolderOpen size={14}/>{tr("未纳入的 PDF")}<span className="stage-menu-count">{markdown?.files.redundant||0}</span></button><button className="text-button danger" disabled={busy||flowActive} onClick={()=>maintenance('pdf')}><Trash2 size={14}/>{tr("删除 PDF 及相关处理文件")}</button></StageMenu></footer></div>
   <div><span><FileText size={15}/>{tr("转换")}</span><strong>{markdown?md:'—'} <small>/ {markdown?pdf:'—'}</small></strong>{progress('markdown')||<small>{markdown?.job?.waitingForModel&&converting?tr('等待转换设备'):!markdown?tr("正在读取转换状态…"):pending?tr("{p0} 篇待转换",{p0:pending}):!total?tr("尚无文献"):!pdf?tr("当前材料使用摘要"):tr("全文转换已完成")}</small>}<footer><button className="button secondary compact" disabled={locked||!pending||!markdown?.ready} onClick={()=>void run('markdown.start')}><Play size={13}/>{tr("转换全文")}</button><StageMenu label={tr("转换操作")}><button className="text-button" disabled={locked||!markdown?.items.some(i=>i.raw)} onClick={()=>void run('markdown.start',{mode:'clean'})}><RefreshCw size={14}/>{tr("重新整理文本")}</button><button className="text-button" onClick={()=>void run('markdown.folder')}><FolderOpen size={13}/>{tr("转换文本文件夹")}</button><button className="text-button danger" disabled={busy||flowActive} onClick={()=>maintenance('markdown')}><Trash2 size={14}/>{tr("删除转换文本及检索数据")}</button></StageMenu></footer></div>
   <div><span><Database size={15}/>{tr("索引")}</span><strong>{vectors?.readyDocuments??'—'} <small>/ {eligible}</small></strong>{progress('index')||<small>{!vectors?tr("正在读取索引状态…"):indexing?tr("正在建立索引"):vectors.refreshing?tr("正在刷新材料状态…"):!connected&&!!vectors.storedIndex?.documents?tr("索引已保存 · 待连接模型"):vectorLatest&&connected?tr("可用于问答和综述"):connected?tr("待建立 / 更新"):tr("待配置模型")}</small>}<footer><button className="button secondary compact" disabled={locked||!connected||!total} onClick={()=>void run('vector.start')}><Database size={13}/>{tr("建立 / 更新")}</button><StageMenu label={tr("索引操作")}><span className="quiet small">{vectors?.chunks??'—'} {tr("段参考原文 ·")}{vectors?.readyChunks??'—'} {tr("段可检索")}</span><button className="text-button" onClick={()=>setInspect(true)}><FileText size={14}/>{tr("查看参考片段")}</button>{!connected&&<button className="text-button" onClick={()=>openSettings('vectors')}><Settings2 size={14}/>{tr("设置文献检索模型")}</button>}<button className="text-button" disabled={locked||!connected} onClick={()=>maintenance('rebuild')}><Database size={14}/>{tr("重建检索索引")}</button><button className="text-button" disabled={locked||!connected} onClick={()=>maintenance('recompute')}><RefreshCw size={14}/>{tr("重新分析全部文献")}</button><button className="text-button danger" disabled={busy||flowActive} onClick={()=>maintenance('index')}><Trash2 size={14}/>{tr("清除检索数据")}</button></StageMenu></footer></div>
  </div>
  {flow&&!flowActive&&flow.state!=='done'&&<p className={flow.state==='failed'?'wb-inline-error':'quiet small'}>{flow.mode==='clear'?tr("清理"):tr("一键更新")}：{tr(({done:'已完成',partial:'部分完成',failed:'失败',stopped:'已停止',interrupted:'已中断'} as Record<string,string>)[flow.state])||flow.state}{flow.unindexed?.length?tr(" · {p0} 篇尚未索引",{p0:flow.unindexed.length}):''}{flow.error?` · ${tr(flow.error)}`:''}{flow.stages.filter(s=>s.failed||s.error).map(s=>` · ${tr(stageNames[s.stage]||s.stage)}: ${s.error?tr(s.error):tr('{p0} 篇失败',{p0:s.failed})}`).join('')}</p>}

  {!!vectors?.storedIndex?.documents&&!vectorLatest&&<p className="quiet small">{tr("本地已保存 {p0} 篇文献的索引；上方显示当前模型和材料的可用数量。",{p0:vectors.storedIndex.documents})}</p>}
  <IndexProgress job={vectors?.job||null}/>{!indexing&&total>eligible&&<p className="quiet small">{total-eligible} {tr("篇缺少全文或摘要")}</p>}
  <div className="workflow-status" role="status"><span>{tr(status)}</span><div>{flowActive&&batch?.state==='paused'&&<button className="text-button" disabled={busy} onClick={()=>void run('download.control',{id:batch.id,command:'resume'})}>{tr("继续下载")}</button>}{flowActive?<button className="text-button" disabled={busy||flow?.stage==='clearing'} onClick={()=>void run('library.stop')}><Square size={12}/>{tr("停止流程")}</button>:<>{batch?.state==='paused'&&<button className="text-button" disabled={busy} onClick={()=>void run('download.control',{id:batch.id,command:'resume'})}>{tr("继续下载")}</button>}{converting&&<button className="text-button" disabled={busy} onClick={()=>void run('markdown.stop')}>{tr("完成当前篇后停止")}</button>}{indexing&&<button className="text-button" disabled={busy} onClick={()=>void run('vector.stop')}>{tr("停止索引")}</button>}</>}<button className="text-button" onClick={()=>setPage('tasks')}>{tr("任务与报告")}<ArrowRight size={13}/></button></div></div>
  {(error||vectorError||flowError||markdown?.job?.error||vectors?.job?.error)&&<p className="wb-inline-error" role="alert">{tr(error||vectorError||flowError||markdown?.job?.error||vectors?.job?.error)}</p>}
  {inspect&&<ChunkBrowser onClose={()=>setInspect(false)}/>}
  {scope&&<Modal title={tr(scopeNames[scope])} subtitle={project.name} onClose={()=>{if(!busy)setScope(null);}}><p>{scope==='pdf'?tr("删除 PDF、转换文本、提取的图片、摘要文件、文献包和检索数据。"):scope==='markdown'?tr("删除转换文本、提取的图片和检索数据，保留 PDF。"):scope==='index'?tr("删除文献检索数据，保留 PDF、转换文本和已有综述。再次问答前需重新准备文献。"):scope==='rebuild'?tr("重建检索数据，尽量使用已完成的分析结果。补充分析可能产生模型费用。"):tr("重新分析全部可用文献，会再次调用模型并可能产生费用。")}</p>{scope==='pdf'&&<label className="wb-check"><input type="checkbox" checked={redundant} onChange={e=>setRedundant(e.target.checked)}/>{tr("同时删除未纳入的 PDF 备份")}</label>}{plan?<p className="quiet small">{tr("当前项目：")}{plan.counts.pdf} {tr("份 PDF ·")}{plan.counts.markdown} {tr("份转换文本 ·")}{plan.counts['markdown/raw']} {tr("份原稿 ·")}{plan.counts.chunks} {tr("段参考原文 ·")}{plan.counts['pdf/redundant']} {tr("份未纳入的 PDF")}</p>:<p>{tr("正在核对文件…")}</p>}<p className="quiet small">{['pdf','markdown','index'].includes(scope)?tr("文献条目、检索式、笔记和已保存综述保留。当前综述可能需要更新材料。删除无法撤销，之后需手动重新准备文献。"):tr("PDF、转换文本和已有综述保留。")}</p>{maintenanceError&&<p className="wb-inline-error" role="alert">{tr(maintenanceError)}</p>}<div className="modal-actions"><button className="button secondary" disabled={busy} onClick={()=>setScope(null)}>{tr("取消")}</button><button className="button primary" disabled={busy||!plan} onClick={async()=>{setBusy(true);setMaintenanceError('');try{if(scope==='rebuild'||scope==='recompute')await rpc('vector.start',{project:project.id,mode:scope,confirm:project.id});else await rpc('library.clear',{project:project.id,scope,includeRedundant:redundant,confirm:project.id});setScope(null);downloadChanged();}catch(e){setMaintenanceError(message(e));}finally{setBusy(false);}}}>{busy?tr("启动中…"):tr("确认执行")}</button></div></Modal>}
 </section>;
}
