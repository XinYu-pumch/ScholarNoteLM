import {t as tr} from './i18n';
import ContentLanguage from './ContentLanguage';
import {usePanelFocus} from './usePanelFocus';
import {isSendShortcut} from './keyboard';
import {useUnsavedChanges} from './useUnsavedChanges';
import {ReaderLink} from './Reader';
import {useQuery} from './useQuery';
import {usePageState,pageMemory,rememberPage} from './page-memory';
import TurnIndex from './TurnIndex';
import ReviewBody,{type BodyBlock} from './ReviewBody';
import EvidenceResources,{type EvidenceResource} from './EvidenceResources';
import ConversationList from './ConversationList';
import ConversationDialog from './ConversationDialog';
import NumberInput,{validateNumbers} from './NumberInput';
import {memo,useCallback,useEffect,useLayoutEffect,useRef,useState} from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {PanelLeft,GitBranch,RotateCcw,Pencil,Trash2,Sparkles,AlertCircle,SlidersHorizontal,ArrowDownToLine,BookOpen,ChevronDown,Copy,FileText,LoaderCircle,Plus,Search,Send,Square,X} from 'lucide-react';
import {isTauri} from '@tauri-apps/api/core';
import {useApp} from './context';
import {rpc,peekRpc,watchQA,message,type Profile,type SettingsData} from './research-api';
import Select from './Select';
import './qa.css';

type Config={rcsEnabled:boolean;rcsCandidateK:number;evidenceConcurrency:number;maxSteps:number;evidenceProfile:string;evidenceModel:string;topK:number;queriesPerRound:number;minRounds:number;maxRounds:number;toolsPerRound:number;contextChars:number;plannerProfile:string;plannerModel:string;answerProfile:string;answerModel:string};
type Coverage={papers:number;searchablePapers:number;chunks:number;searchableChunks:number;abstractPapers:number;pendingFulltext:number};
type Paper={pmid:string;title:string;sourceKind:string;indexed:boolean;searchableChunks:number;state:string};
type Inventory={papers:Paper[];coverage:Coverage;embeddingVerified:boolean};
type EvidenceCard={status:string;score?:number;summary?:string;context?:string;aspect?:string;relation?:string;reason?:string;quotes?:{quote:string;sourceStart:number}[]};
type Evidence={card?:EvidenceCard;eid:string;pmid:string;title:string;sourceKind:string;sectionPath:string[];lineStart?:number;lineEnd?:number};
type FullEvidence={resources?:EvidenceResource[];card?:EvidenceCard;eid:string;text:string;metadata:{pmid:string;title:string;sourceKind:string;sectionPath:string[];lineStart?:number;lineEnd?:number;documentVersion:string;sourcePath:string}};
type Event={sourceLabel?:string;modelLabel?:string;request?:unknown;reasoning?:string;connectionStatus?:string;connectionAttempts?:number;id?:string;status?:string;stage?:string;model?:string;output?:string;received?:number;reasoningCharacters?:number;created?:number;finished?:number;enough?:boolean;queries?:{query:string;purpose?:string}[];actions?:Record<string,unknown>[];coverage?:{aspect:string;status:string;gap?:string;evidenceIds?:string[]}[];issues?:{eid:string;reason:string}[];evidenceIds?:string[];type:string;round:number;query?:string;purpose?:string;note?:string;reason?:string;newChunks?:number;totalChunks?:number;papers?:number;hits?:{eid:string;score:number}[];action?:Record<string,unknown>;result?:Record<string,unknown>};
type Run={viewRevision?:string;evidenceRevision?:string;evidenceDeferred?:boolean;eventsDeferred?:boolean;intent?:'chat'|'clarify'|'rewrite'|'evidence'|'research';messageId?:string;workflow?:string;answerBlocks?:BodyBlock[];citationRefs?:{id:string;pmid:string}[];mode?:string;rcsEnabled?:boolean;agentStep?:number;readingCoverage?:Coverage&{candidateChunks:number;assessedChunks:number;examinedChunks:number;examinedPapers:number;poolChunks:number;poolPapers:number;citedChunks:number;paperRead:{pmid:string;sourceKind:string;totalChunks:number;readChunks:number;status:string}[]};qualityWarnings?:{stage:string;reason:string}[];answerLabel?:string;plannerLabel?:string;scope?:string[]|null;answerFinished?:number;created?:number;finished?:number;updated?:number;id:string;question:string;state:string;round:number;maxRounds:number;phase:string;answer:string;draft?:string;error?:string;stopReason?:string;plannerModel:string;answerModel:string;coverage:Coverage;events:Event[];evidence:Evidence[];aspects?:string[];compactEvidence?:boolean;usedEvidence?:string[];citationValidation?:{status:string;problems?:{eid:string;problem:string}[];completed?:number;total?:number;note?:string}};
type ActiveJob={id:string;threadId:string;state:string};
type Thread={contentLanguage?:'zh'|'en';revision?:string;parentId?:string;id:string;name:string;runIds:string[];runs?:Run[]};
// Keep unchanged rounds (and their loaded source summaries) by object identity.
function mergeView(value:Thread,previous:Thread|null):Thread{
 const old=new Map(previous?.id===value.id?previous.runs?.map(r=>[r.id,r]):[]);
 const changed=new Map(value.runs?.map(r=>[r.id,r]));
 return {...value,runs:value.runIds.flatMap(id=>{
  const before=old.get(id),incoming=changed.get(id);if(!incoming)return before?[before]:[];
  const r=before&&(before.updated||0)>(incoming.updated||0)?{...before,viewRevision:undefined}:incoming;
  return [{...r,...(before&&!before.evidenceDeferred&&before.evidenceRevision===incoming.evidenceRevision?{evidence:before.evidence,evidenceDeferred:false}:{})}];
 })};
}
async function loadView(project:string,id:string,previous:Thread|null=null){
 const known=previous?.id===id?Object.fromEntries((previous.runs||[]).filter(r=>r.viewRevision).map(r=>[r.id,r.viewRevision])):{};
 return rpc<Thread>('qa.view',{project,threadId:id,known});
}

const active=(state?:string)=>!!state&&['queued','running','stopping'].includes(state);
const stateLabel=(state:string)=>({queued:'等待中',running:'进行中',stopping:'正在停止',done:'已完成',failed:'失败',cancelled:'已取消',interrupted:'已中断'}[state]||state);

function ModelChoice({label,role,cfg,profiles,onChange,disabled=false}:{label:string;role:'planner'|'answer'|'evidence';cfg:Config;profiles:Profile[];onChange:(c:Config)=>void;disabled?:boolean}){
 const pkey=`${role}Profile` as const;const mkey=`${role}Model` as const;
 const value=cfg[pkey]?JSON.stringify([cfg[pkey],cfg[mkey]]):'';
 const choices=profiles.flatMap(p=>(p.models||[p.model]).filter(Boolean).map(m=>({value:JSON.stringify([p.id,m]),label:`${p.name}/${m}`})));
 return <label>{tr(label)}<Select aria-label={tr(label)} disabled={disabled} value={value} onChange={e=>{const [pid,model]=e.target.value?JSON.parse(e.target.value):['',''];onChange({...cfg,[pkey]:pid,[mkey]:model});}}><option value="">{role!=='answer'?tr("沿用回答模型"):tr("使用全局默认模型")}</option>{value&&!choices.some(c=>c.value===value)&&<option value={value}>{cfg[mkey]||tr("所选配置")} {tr("· 请重新选择")}</option>}{choices.map(c=><option key={c.value} value={c.value}>{tr(c.label)}</option>)}</Select></label>;
}

export function QASettings(){
 const {notify}=useApp();const [cfg,setCfg]=useState<Config|null>(null);const [error,setError]=useState('');const [busy,setBusy]=useState(false);const [dirty,setDirty]=useState(false);
 useEffect(()=>{let alive=true;void rpc<Config>('qa.settings').then(c=>{if(alive){setCfg(c);setBaseline(c);}}).catch(e=>{if(alive)setError(message(e));});return()=>{alive=false;};},[]);
 const [baseline,setBaseline]=useState<Config|null>(null);
 const change=(c:Config)=>{setCfg(c);setDirty(true);};
 async function persist(){if(!cfg)return;validateNumbers(cfg.topK,cfg.queriesPerRound,cfg.minRounds,cfg.maxRounds,cfg.contextChars,cfg.evidenceConcurrency,cfg.maxSteps,cfg.toolsPerRound);const {answerProfile,answerModel,plannerProfile,plannerModel,evidenceProfile,evidenceModel,...options}=cfg;const saved=await rpc<Config>('qa.settings.save',options);setCfg(saved);setBaseline(saved);setDirty(false);notify('问答设置已保存，下次提问生效',{tone:'success'});}
 const draftDialog=useUnsavedChanges({label:'文献问答设置',dirty,busy,save:persist,discard:()=>{setCfg(baseline);setDirty(false);}});
 return <div className="qa-settings">{draftDialog}<h2>{tr("文献问答")}</h2><p className="quiet">{tr("调整查找文献的范围和轮数。")}</p><div className="settings-feedback">{error&&<div role="alert" className="wb-alert">{tr(error)}</div>}</div>{cfg&&<form onSubmit={async e=>{e.preventDefault();setBusy(true);setError('');try{await persist();}catch(e){setError(message(e));}finally{setBusy(false);}}}><fieldset disabled={busy} className="wb-form">
 <div className="wb-form-grid">{([['topK','每次检索的参考片段数'],['queriesPerRound','每轮检索次数上限'],['minRounds','最少检索轮数'],['maxRounds','最多检索轮数']] as const).map(([key,label])=><label key={key}>{tr(label)}<NumberInput type="number" min={1} step={1} required value={cfg[key]} onValueChange={n=>change({...cfg,[key]:n})}/></label>)}</div>
 <p className="quiet small">{tr("检索次数越多，通常等待越久。")}</p>
 <details className="model-advanced"><summary>{tr("文献概览设置")}<ChevronDown size={13}/></summary><div className="wb-form-grid">{([['contextChars','每次阅读长度 · 字符'],['evidenceConcurrency','阅读并发数'],['maxSteps','阅读步骤上限'],['toolsPerRound','每步查找次数上限']] as const).map(([key,label])=><label key={key}>{tr(label)}<NumberInput type="number" min={key==='contextChars'?12000:1} step={1} value={cfg[key]} onValueChange={n=>change({...cfg,[key]:n})}/></label>)}</div></details>
 </fieldset><button className="button primary" disabled={busy||!dirty}>{busy?<LoaderCircle size={14} className="spin"/>:null}{tr("保存问答设置")}</button></form>}</div>;
}

const toolNames:Record<string,string>={gather_evidence:'搜集证据',read_context:'读取上下文',find_in_sources:'精确定位',inspect_coverage:'检查覆盖',generate_answer:'生成回答',exact:'精确词语查找',neighbors:'读取相邻段落',section:'读取论文章节',papers:'查询文献目录'};
function toolDescription(action:Record<string,unknown>={}){
 return [action.query?`Query：${action.query}`:'',action.reason?String(action.reason):'',action.text?tr("查找词：{p0}",{p0:action.text}):'',action.pmid?`PMID ${action.pmid}`:'',action.evidenceId?tr("起点：{p0}",{p0:action.evidenceId}):'',action.tool==='section'?tr("章节：{p0}",{p0:action.section||tr('全文')}):'',action.offset!=null?tr("从第 {p0} 项读取",{p0:Number(action.offset)+1}):''].filter(Boolean).join(' · ');
}
// Public structured fields are rendered separately from provider-supplied reasoning.
function liveFields(output:string){
 const labels:Record<string,string>={query:'Query',purpose:'检索目的',reason:'判断理由',note:'说明',finding:'发现',gap:'证据缺口',text:'查找词'};
 return [...output.matchAll(/"(query|purpose|reason|note|finding|gap|text)"\s*:\s*"((?:[^"\\]|\\.)*)(?:"|$)/g)].map(m=>{let text=m[2];try{text=JSON.parse(`"${text}"`);}catch{/* incomplete escape, keep the received fragment */}return {label:labels[m[1]],text};}).filter(v=>v.text).slice(-6);
}
function Reasoning({event}:{event:Event}){
 const [expanded,setExpanded]=useState<boolean|null>(null);const body=useRef<HTMLDivElement>(null);const follow=useRef(true);const live=event.status==='running';const open=expanded??live;
 useEffect(()=>{if(open&&live&&follow.current&&body.current)body.current.scrollTop=body.current.scrollHeight;},[event.reasoning,open,live]);
 if(!event.reasoning)return null;
 return <section className={`qa-reasoning ${live?'is-streaming':''}`}><button type="button" aria-expanded={open} onClick={()=>setExpanded(!open)}><Sparkles size={13}/><strong>{live&&!event.output?tr("正在思考"):tr("模型推理")}</strong><span>{event.reasoningCharacters||event.reasoning.length} {tr("字")}</span><ChevronDown size={13}/></button>{open&&<div className="qa-reasoning-body" ref={body} onScroll={e=>{const el=e.currentTarget;follow.current=el.scrollHeight-el.scrollTop-el.clientHeight<30;}}><Markdown remarkPlugins={[remarkGfm]}>{event.reasoning}</Markdown>{live&&!event.output&&<span className="qa-reasoning-cursor"/>}</div>}</section>;
}
function Trace({run:summary,onEvidence}:{run:Run;onEvidence:(eid:string)=>void}){
 const {project}=useApp();const [details,setDetails]=useState<{revision?:string;events:Event[]}|null>(null);const [error,setError]=useState('');
 const run=summary.eventsDeferred&&details&&details.revision===summary.viewRevision?{...summary,events:details.events}:summary;
 const [expanded,setExpanded]=useState(false);const open=expanded;
 useEffect(()=>{if(!open||!summary.eventsDeferred||details?.revision===summary.viewRevision)return;let live=true;setError('');void rpc<{events:Event[]}>('qa.trace',{project:project.id,runId:summary.id}).then(value=>{if(live)setDetails({revision:summary.viewRevision,events:value.events});}).catch(e=>{if(live)setError(message(e));});return()=>{live=false;};},[open,project.id,summary.id,summary.viewRevision,summary.eventsDeferred]);
 const refs=(ids:string[]=[])=>ids.length>0&&<div className="qa-trace-refs">{ids.map(eid=><button key={eid} onClick={()=>onEvidence(eid)}>{eid}</button>)}</div>;
 const currentStep=[...run.events].reverse().find(e=>e.status==='running');
 const skipped=run.events.filter(e=>e.result?.skipped).length;
 const recoveries=run.events.filter(e=>e.type==='protocol'&&e.status==='done').length;
 return <section className={`qa-trace ${active(run.state)?'is-live':''}`}>
  <button type="button" className="qa-trace-toggle" aria-expanded={open} onClick={()=>setExpanded(!open)}>{active(run.state)?<LoaderCircle size={16} className="spin"/>:<Search size={16}/>}<span><strong>{active(run.state)?(run.intent==='chat'?tr('正在回复'):run.intent==='rewrite'?tr('正在改写回答'):run.draft||run.answer?tr('正在核对回答'):tr('正在查找与阅读文献')):tr("查看处理详情")}</strong><small>{active(run.state)?tr("可以离开页面，稍后查看结果"):tr(stateLabel(run.state))}</small></span><ChevronDown size={15}/></button>
  {open&&<div className="qa-trace-body">{error&&<p role="alert">{tr(error)}</p>}{summary.eventsDeferred&&details?.revision!==summary.viewRevision&&!error&&<p className="quiet">{tr("正在读取对话…")}</p>}<p className="quiet small">{run.phase||run.stopReason}{skipped>0&&tr(" · {p0} 项调用已跳过",{p0:skipped})}{recoveries>0&&tr(" · 格式恢复 {p0} 项",{p0:recoveries})}</p>{run.aspects?.length?<p className="qa-aspects"><strong>{tr("待回答要点")}</strong> {run.aspects.join('；')}</p>:null}{run.events.map((event,i)=>{
   const live=event.status==='running',status=event.status||'done';
   const title=event.type==='intent'?'判断消息意图':event.type==='history_evidence'?'取回历史引用原文':event.type==='model'?(event.stage==='拆解问答问题'?'判断意图与规划问题':event.stage):event.type==='round_start'?tr("第 {p0} 轮 · 开始检索",{p0:event.round}):event.type==='search'?'搜集证据':event.type==='tool'?(toolNames[String(event.action?.tool)]||String(event.action?.tool)):event.type==='round'?'本轮材料汇总':event.type==='decision'?'证据充足性判断':event.type==='gap'?'补查决定':event.type==='request_validation'?'检索参数校验':event.type==='quote_validation'?'摘录原文核对':event.type==='gate'?'回答前复核':event.type==='protocol'?'输出格式恢复':event.type==='material'?'回答材料准备':event.type==='rcs'?'原文相关性评估':event.type==='fulltext'?'补入全文':event.type==='paper_read'?'逐篇阅读':event.type==='cache'?'复用已完成工作':'检索决定';
   const fields=event.type==='model'&&event.output?liveFields(event.output):[];
   const ids=event.hits?.map(h=>h.eid)||(event.result?.evidenceIds as string[]|undefined)||event.evidenceIds;
   return <div key={event.id||i} className={`qa-event qa-event-${event.type} status-${status}`}>
    <div className="qa-event-heading"><span className="qa-step-index">{live?<LoaderCircle size={12} className="spin"/>:String(i+1).padStart(2,'0')}</span><strong>{tr(title)}</strong><small>{event.round?tr("第 {p0} 轮",{p0:event.round}):tr("准备")}</small><span className="qa-step-status">{tr(({running:'执行中',failed:'未完成',cancelled:'已停止',warning:'待核对',timeout:'已超时',done:'完成'} as Record<string,string>)[status])||status}{event.result?.skipped?tr(" · 已跳过"):''}</span></div>
    {event.type==='model'?<><div className="qa-model-meta">{event.modelLabel||event.model}{event.sourceLabel?` · ${event.sourceLabel}`:""}{event.connectionStatus==='retrying'?tr(" · 连接尚未建立，正在重试一次"):''} · {live?tr("已接收 {p0} 字",{p0:event.received||0}):tr("输出 {p0} 字",{p0:event.received||event.output?.length||0})}{live&&!event.output?(event.reasoningCharacters?tr(' · 正在接收推理'):tr(' · 等待模型输出')):''}</div><Reasoning event={event}/>{live&&fields.length>0&&<div className="qa-live-output">{fields.map((f,n)=><p key={n}><b>{tr(f.label)}</b>{f.text}</p>)}</div>}{event.output&&<details className="qa-model-output"><summary>{live?tr("查看实时输出"):tr("查看完整输出")}</summary><pre>{event.output}</pre></details>}</>:<>
     {event.query&&<code className="qa-query">{event.query}</code>}{event.purpose&&<p><b>{tr("检索目的")}</b> {event.purpose}</p>}
     {event.action&&<code className="qa-query">{toolDescription(event.action)||tr("读取当前范围内的文献")}</code>}
     {event.reason&&<p className="qa-step-reason">{event.reason}</p>}
     {event.type==='round'&&<p>{tr("新增")}<b>{event.newChunks}</b> {tr("块 · 累计")}<b>{event.totalChunks}</b> {tr("块 /")}<b>{event.papers}</b> {tr("篇")}</p>}
     {event.type==='search'&&!live&&<p>{tr("返回")}{event.hits?.length||0} {tr("段原文")}{event.note?` · ${event.note}`:''}</p>}
     {event.type==='request_validation'&&<details className="qa-model-output"><summary>{tr("查看未执行的模型请求")}</summary><pre>{JSON.stringify(event.request,null,2)}</pre></details>}{event.result&&<p>{event.result.error?String(event.result.error):tr("匹配 {p0} 项{p1}",{p0:event.result.total??0,p1:event.result.nextOffset!=null?tr(' · 还有后续材料'):''})}</p>}
     {event.coverage?.map((c,n)=><p className="qa-coverage" key={n}><b>{c.aspect}</b><span>{tr(({supported:'已覆盖',partial:'部分覆盖',missing:'待补充',conflicting:'存在分歧'} as Record<string,string>)[c.status])||c.status}</span>{c.gap&&<span>{c.gap}</span>}</p>)}
     {event.type!=='round_start'&&event.queries?.map((q,n)=><div className="qa-next-query" key={n}><small>{tr("建议补查内容")}{q.purpose?` · ${q.purpose}`:''}</small><code>{q.query}</code></div>)}
     {event.type!=='round_start'&&Array.isArray(event.actions)&&event.actions.filter(a=>a&&typeof a==='object').map((a,n)=><p key={n}><b>{tr("建议工具 ·")}{tr(toolNames[String(a.tool)]||String(a.tool))}</b> {tr(toolDescription(a))}</p>)}
     {event.issues?.map((v,n)=><p key={n}>{v.eid} · {v.reason}</p>)}{refs(ids)}
    </>}
   </div>;
  })}{active(run.state)&&!currentStep&&<p className="qa-stream-wait"><LoaderCircle size={13} className="spin"/>{tr("正在执行下一步…")}</p>}</div>}
 </section>;
}

function Validation({run,onEvidence}:{run:Run;onEvidence:(eid:string)=>void}){
 const validation=run.citationValidation;if(!validation)return null;
 const issues=validation.problems||[];
 if(validation.status==='running')return null; // Historical audit metadata has no active workflow.
 if(!issues.length&&validation.status!=='incomplete')return null;
 return <details className="qa-validation"><summary><AlertCircle size={16}/><strong>{issues.length?tr("{p0} 处引用表述待确认",{p0:issues.length}):tr("历史核查未完成")}</strong><span>{tr("查看说明")}</span><ChevronDown size={14}/></summary><div className="qa-validation-body"><p className="qa-validation-note">{validation.status==='incomplete'?tr("额外核查未完成，回答已保留；尚未检查的内容不代表通过。"):tr("以下是模型辅助核查意见，请结合原文判断。")}</p>{issues.map((p,i)=><div key={i}><button onClick={()=>onEvidence(p.eid)}>{p.eid}<BookOpen size={12}/></button><p>{p.problem.replace(/\bdraft\b/gi,'回答')}</p></div>)}</div></details>;
}
function Sources({run,onEvidence}:{run:Run;onEvidence:(eid:string)=>void}){
 const [open,setOpen]=useState(false);
 const evidence=run.evidence.filter(e=>run.citationRefs?run.citationRefs.some(r=>r.id===e.eid):!run.usedEvidence||run.usedEvidence.includes(e.eid));
 const papers=Array.from(new Set(evidence.map(e=>e.pmid))).map(pmid=>({pmid,items:evidence.filter(e=>e.pmid===pmid)}));
 if(!papers.length)return null;
 return <details className="qa-sources" onToggle={e=>setOpen(e.currentTarget.open)}><summary><BookOpen size={15}/><strong>{tr("引用来源")}</strong><span>{papers.length} {tr("篇文献 ·")}{evidence.length} {tr("处原文")}</span><ChevronDown size={14}/></summary>{open&&<div className="qa-source-list">{papers.map(({pmid,items},i)=><div className="qa-source-row" key={pmid}><span className="qa-source-number">{String(i+1).padStart(2,'0')}</span><div><strong>{items[0].title}</strong><small>PMID {pmid} · {items[0].sourceKind==='pubmed_abstract'?tr("摘要"):tr("全文")}</small><div>{items.map(e=><button key={e.eid} onClick={()=>onEvidence(e.eid)}>{e.eid}<BookOpen size={10}/></button>)}</div></div></div>)}</div>}</details>;
}

const AnswerBody=memo(function AnswerBody({run,onEvidence}:{run:Run;onEvidence:(runId:string,eid:string)=>Promise<void>}){
 return (run.answer||run.draft)&&<div className="qa-answer">{run.answerBlocks?<ReviewBody markdown={run.answer} blocks={run.answerBlocks} onCitation={pmid=>{const ref=run.citationRefs?.find(r=>r.pmid===pmid);if(ref)void onEvidence(run.id,ref.id);}}/>:<Markdown remarkPlugins={[remarkGfm]} components={{a:({href,children})=>href?.startsWith('#qa-E')?<button className={`qa-citation ${run.citationValidation?.problems?.some(p=>p.eid===href.slice(4))?'needs-review':''}`} title={tr("查看引用原文")} onClick={()=>void onEvidence(run.id,href.slice(4))}>{children}</button>:<a href={href} target="_blank" rel="noreferrer">{children}</a>}}>{(run.answer||run.draft||'').replace(/\[(E\d+)\]/g,'[$1](#qa-$1)')}</Markdown>}</div>;
});

function EvidenceCardView({card}:{card?:EvidenceCard}){
 if(!card)return null;
 return <section className="qa-card-detail"><strong>{card.status==='raw'?tr("原文摘录"):card.status==='assessed'?tr("证据摘要{p0}",{p0:card.score!=null?tr(" · 相关性 {p0}/10",{p0:card.score}):''}):tr("未完成评估 · 原文保留")}</strong>{card.summary&&<p>{card.summary}</p>}{card.context&&<p className="quiet">{card.context}</p>}{card.relation&&<small>{tr(({direct:'直接相关',background:'背景材料',counter:'反证',limitation:'局限',irrelevant:'不相关'} as Record<string,string>)[card.relation])}{card.aspect?` · ${card.aspect}`:''}</small>}{card.reason&&<p>{card.reason}</p>}{card.quotes?.map((v,i)=><blockquote key={i}>{v.quote}</blockquote>)}</section>;
}
function ReadingProgress({run}:{run:Run}){
 const c=run.readingCoverage;if(!c)return null;
 return <details className="qa-reading-progress"><summary><span>{run.mode==='overview'?tr("项目概览"):run.mode==='paper'?tr("历史问答"):tr("主题问答")}</span><strong>{tr("本次提供的文献")}{c.examinedPapers} / {c.papers} {tr("篇")}</strong><small>{tr("找到")}{c.poolChunks} {tr("段原文 · 引用")}{c.citedChunks} {tr("段")}</small><ChevronDown size={13}/></summary><div><p>{tr("可检索")}{c.searchablePapers} {tr("篇 · 提供")}{c.examinedChunks} {tr("段原文。提供材料不代表模型已完整理解，请结合引用原文判断。")}</p>{c.paperRead?.map(p=><p key={p.pmid}>PMID {p.pmid} · {tr(({read:'已读',partial:'部分完成',unavailable:'材料未准备',pending:'阅读中',unread:'未完成',loaded:'全文已纳入',sent:'全文已发送'} as Record<string,string>)[p.status])} · {p.readChunks}/{p.totalChunks} {tr("块")}{p.sourceKind==='pubmed_abstract'?tr(" · 仅摘要"):''}</p>)}</div></details>;
}

export default function LiteratureQA(){
 const {project,notify,state}=useApp();
 const [threads,setThreads]=useState<Thread[]>(()=>peekRpc<Thread[]>('qa.list',{project:project.id})||[]);const [current,setCurrent]=useState<Thread|null>(null);
 const materials=useQuery<Inventory>('qa.inventory',{project:project.id},15000);const inventory=materials.data;
 const [initializing,setInitializing]=useState(true);
 const [cfg,setCfg]=useState<Config|null>(()=>peekRpc<Config>('qa.settings')||null);const [profiles,setProfiles]=useState<Profile[]>([]);const [scope,setScope]=usePageState(`${project.id}:qa:scope`,'all');const [selected,setSelected]=usePageState<string[]>(`${project.id}:qa:selected`,[]);const [filter,setFilter]=usePageState(`${project.id}:qa:filter`,'');
 const [newLanguage,setNewLanguage]=usePageState<'zh'|'en'|null>(`${project.id}:qa:new:language`,null);
 const [draft,setDraft]=usePageState(`${project.id}:qa:${current?.id||'new'}:draft`,'');const [busy,setBusy]=useState(false);const [error,setError]=useState('');const [evidence,setEvidence]=useState<FullEvidence|null>(null);const [sourceOpen,setSourceOpen]=useState(false);const [evidenceRun,setEvidenceRun]=useState('');
 const evidencePanel=useRef<HTMLElement>(null);usePanelFocus(sourceOpen,evidencePanel);
 const [threadsOpen,setThreadsOpen]=useState(()=>window.innerWidth>900);
 useEffect(()=>{const onEscape=(event:KeyboardEvent)=>{if(event.key!=='Escape'||event.defaultPrevented||document.querySelector('dialog[open], [role="listbox"]'))return;if(sourceOpen){setSourceOpen(false);document.querySelector<HTMLButtonElement>('[aria-label="来源与证据"]')?.focus();}else if(threadsOpen&&window.matchMedia('(max-width:900px)').matches)setThreadsOpen(false);};window.addEventListener('keydown',onEscape);return()=>window.removeEventListener('keydown',onEscape);},[sourceOpen,threadsOpen]);
 const [dialog,setDialog]=useState<'rename'|'delete'|null>(null);
 const [projectJobs,setProjectJobs]=useState<ActiveJob[]>([]);
 function updateJob(j:ActiveJob|null){if(j)setProjectJobs(prev=>[...prev.filter(v=>v.threadId!==j.threadId),...(active(j.state)?[j]:[])]);}
 const scroll=useRef<HTMLDivElement>(null);const follow=useRef(true);const alive=useRef(true);const selection=useRef(0);const evidenceSelection=useRef(0);
 const runs=current?.runs||[];const running=runs.find(r=>active(r.state));const runningIds=[...new Set([...projectJobs.filter(j=>active(j.state)).map(j=>j.threadId),...(running&&current?[current.id]:[])])];const blocked=busy||initializing||!cfg||!!current&&runningIds.includes(current.id);
 async function choose(id:string,followLatest=true){const token=++selection.current;const t=mergeView(await loadView(project.id,id,currentRef.current),currentRef.current);if(!alive.current||token!==selection.current)return;setCurrent(t);++evidenceSelection.current;setEvidence(null);setEvidenceRun('');follow.current=followLatest;localStorage.setItem(`literature-qa:${project.id}`,id);}
 async function refreshThreads(){const value=await rpc<Thread[]>('qa.list',{project:project.id});if(alive.current)setThreads(value);return value;}
 async function action(fn:()=>Promise<void>){setBusy(true);setError('');try{await fn();}catch(e){if(alive.current)setError(message(e));}finally{if(alive.current)setBusy(false);}}
 useEffect(()=>{alive.current=true;const report=(e:unknown)=>{if(alive.current)setError(message(e));};
  void Promise.allSettled([
   refreshThreads().then(async list=>{if(!alive.current)return;const saved=localStorage.getItem(`literature-qa:${project.id}`);const id=list.find(t=>t.id===saved)?.id||list[0]?.id;if(id)await choose(id,pageMemory<{following:boolean}>(`${project.id}:qa:scroll:${id}`)?.following??true);else setCurrent(null);}),
   rpc<Config>('qa.settings').then(c=>{if(alive.current)setCfg(c);}),
   rpc<SettingsData>('profile.list').then(p=>{if(alive.current)setProfiles(p.profiles);}),
   rpc<ActiveJob[]>('qa.statuses',{project:project.id}).then(j=>{if(alive.current)setProjectJobs(j);})
  ]).then(results=>{for(const r of results)if(r.status==='rejected')report(r.reason);}).finally(()=>{if(alive.current)setInitializing(false);});
  return()=>{alive.current=false;++selection.current;};},[project.id]);
 const currentRef=useRef(current);currentRef.current=current;
 useEffect(()=>{let stopped=false;let timer:ReturnType<typeof setTimeout>;const tick=async()=>{const selected=selection.current;try{
  const change=await rpc<{jobs:ActiveJob[];revision:string|null}>('qa.changes',{project:project.id,threadId:current?.id});if(stopped||selected!==selection.current)return;setProjectJobs(prev=>JSON.stringify(prev)===JSON.stringify(change.jobs)?prev:change.jobs);
  if(current?.id&&change.revision!==currentRef.current?.revision){
   if(!change.revision){setCurrent(null);await refreshThreads();}
   else {const value=await loadView(project.id,current.id,currentRef.current);if(!stopped&&selected===selection.current)setCurrent(prev=>prev?.id!==value.id?prev:mergeView(value,prev));}
  }
 }catch(e){if(!stopped)setError(message(e));}finally{if(!stopped)timer=setTimeout(tick,5000);}};timer=setTimeout(tick,5000);return()=>{stopped=true;clearTimeout(timer);};},[project.id,current?.id]);

 useEffect(()=>{
  if(!running)return;const controller=new AbortController();const runId=running.id,threadId=current!.id;
  void (async()=>{while(!controller.signal.aborted){let terminal=false;try{
   await watchQA<Run>({project:project.id,runId},job=>{terminal=!active(job.state);if(terminal)return;updateJob({id:job.id,threadId,state:job.state});setCurrent(prev=>prev?.id===threadId?{...prev,runs:prev.runs?.map(r=>r.id===job.id&&(job.updated||0)>=(r.updated||0)?{...r,...job,viewRevision:undefined,eventsDeferred:false}:r)}:prev);},controller.signal);
   if(terminal){const result=mergeView(await loadView(project.id,threadId,currentRef.current),currentRef.current);if(!controller.signal.aborted){setCurrent(result);const job=result.runs?.find(r=>r.id===runId);if(job)updateJob({id:job.id,threadId,state:job.state});}break;}
  }catch{if(controller.signal.aborted)break;await new Promise(resolve=>setTimeout(resolve,2000));}
  }})();return()=>controller.abort();
 },[project.id,current?.id,running?.id]);
 const sourceKey=JSON.stringify(runs.map(r=>[r.id,r.evidenceRevision]));
 useEffect(()=>{let stopped=false;let retry:ReturnType<typeof setTimeout>;const threadId=current?.id;
  const load=async()=>{let failed=false;for(const run of currentRef.current?.runs||[]){
   if(!run.evidenceDeferred)continue;
   try{const value=await rpc<{evidence:Evidence[]}>('qa.sources',{project:project.id,runId:run.id});if(stopped)return;
    setCurrent(prev=>!prev||prev.id!==threadId?prev:{...prev,runs:prev.runs?.map(r=>r.id===run.id&&r.evidenceRevision===run.evidenceRevision?{...r,evidence:value.evidence,evidenceDeferred:false}:r)});
   }catch(e){failed=true;if(!stopped)setError(message(e));}
  }if(failed&&!stopped)retry=setTimeout(()=>void load(),5000);};void load();return()=>{stopped=true;clearTimeout(retry);};},[project.id,current?.id,sourceKey]);

 const restoredScroll=useRef('');
 useLayoutEffect(()=>{const el=scroll.current;if(!el||!current)return;const key=`${project.id}:qa:scroll:${current.id}`;
  if(restoredScroll.current!==key){restoredScroll.current=key;const saved=pageMemory<{top:number;following:boolean}>(key);el.scrollTop=saved?.top??el.scrollHeight;follow.current=saved?.following??true;}
  else if(follow.current)el.scrollTop=el.scrollHeight;
 },[current]);
 async function create(){const t=await rpc<Thread>('qa.new',{project:project.id,contentLanguage:newLanguage||state.defaultContentLanguage||'zh'});await refreshThreads();await choose(t.id);return t;}
 const allowed=inventory?.papers||[];
 const scopeIds=scope==='all'?undefined:scope==='starred'?allowed.filter(p=>project.papers.some(v=>v.starred&&(v.id===p.pmid||v.id===`PMID-${p.pmid}`))).map(p=>p.pmid):selected.filter(p=>allowed.some(v=>v.pmid===p));
 async function send(){if(!draft.trim()||blocked||!inventory)return;const question=draft;await action(async()=>{let t=current;if(!t)t=await create();const value=await rpc<{id:string;threadId:string}>('qa.start',{project:project.id,threadId:t.id,question,pmids:scopeIds,mode:'topic'});setDraft('');updateJob({...value,state:'queued'});await choose(t.id);await refreshThreads();});}
 async function branch(run:Run){if(!current)return;await action(async()=>{const index=runs.findIndex(r=>r.id===run.id);const t=await rpc<Thread>('qa.fork',{project:project.id,threadId:current.id,keepCount:index+1});await refreshThreads();await choose(t.id);notify('已创建分支');});}
 async function retry(run:Run,operation:'resume'|'regenerate'){if(!current)return;await action(async()=>{const value=await rpc<{id:string;threadId:string}>(`qa.${operation}`,{project:project.id,threadId:current.id,runId:run.id});updateJob({...value,state:'queued'});await choose(current.id,false);await refreshThreads();});}
 async function changeConversation(fn:()=>Promise<void>){setBusy(true);try{await fn();}finally{if(alive.current)setBusy(false);}}
 async function renameConversation(id:string,name:string){await changeConversation(async()=>{await rpc('qa.rename',{project:project.id,threadId:id,name});await refreshThreads();if(current?.id===id)setCurrent(t=>t?{...t,name}:t);});}
 async function duplicateConversation(id:string){await changeConversation(async()=>{const t=await rpc<Thread>('qa.copy',{project:project.id,threadId:id});await refreshThreads();await choose(t.id);notify('已复制对话，已有回答与引用来源保留');});}
 async function deleteConversations(ids:string[]){await changeConversation(async()=>{await rpc('qa.delete_many',{project:project.id,threadIds:ids});const list=await refreshThreads();if(current&&ids.includes(current.id)){++selection.current;++evidenceSelection.current;setCurrent(null);setEvidence(null);setEvidenceRun('');setDraft('');if(list.length)await choose(list[0].id);else localStorage.removeItem(`literature-qa:${project.id}`);}});}
 async function manage(name:string){if(!current)return;if(dialog==='rename')await renameConversation(current.id,name);else await deleteConversations([current.id]);}
 const showEvidence=useCallback(async(runId:string,eid:string)=>{const token=++evidenceSelection.current;setError('');setSourceOpen(true);try{const value=await rpc<FullEvidence>('qa.evidence',{project:project.id,runId,evidenceId:eid});if(alive.current&&token===evidenceSelection.current){setEvidence(value);setEvidenceRun(runId);}}catch(e){if(alive.current&&token===evidenceSelection.current)setError(message(e));}},[project.id]);
 async function updateModels(c:Config){const previous=cfg;setCfg(c);await action(async()=>{try{setCfg(await rpc<Config>('qa.settings.save',c));}catch(e){setCfg(previous);throw e;}});}
 async function exportThread(){if(!current)return;await action(async()=>{const result=await rpc<{path:string;content:string;name:string}>('qa.export',{project:project.id,threadId:current.id});if(!isTauri()){const url=URL.createObjectURL(new Blob([result.content],{type:'text/markdown;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download=result.name;a.click();URL.revokeObjectURL(url);}notify(tr("问答与证据已导出：{p0}",{p0:result.path}));});}
 const displayEvidence=evidence;
 return <div className="qa-page">{dialog&&current&&<ConversationDialog mode={dialog} name={current.name} onClose={()=>setDialog(null)} onSubmit={manage}/>}{threadsOpen&&<button className="conversation-backdrop" aria-label={tr("关闭问答对话侧栏")} onClick={()=>setThreadsOpen(false)}/>}<aside className="qa-thread-sidebar" aria-label={tr("问答对话管理")} hidden={!threadsOpen}><div className="qa-thread-heading"><span>{tr("我的对话")}</span><button className="icon-button" aria-label={tr("收起对话侧栏")} title={tr("收起对话侧栏")} onClick={()=>setThreadsOpen(false)}><PanelLeft size={16}/></button></div><button className="button secondary compact qa-new-thread" disabled={busy} onClick={()=>void action(async()=>{await create();})}><Plus size={15}/>{tr("新对话")}</button><ConversationList items={threads} currentId={current?.id} className="qa-thread-list" label={tr("文献问答对话")} disabled={busy} runningIds={runningIds} onChoose={id=>void action(()=>choose(id))} onRename={renameConversation} onCopy={duplicateConversation} onDelete={deleteConversations}/><div className="qa-thread-actions"><button className="text-button" aria-label={tr("重命名问答对话")} disabled={!current||busy} onClick={()=>setDialog('rename')}><Pencil size={14}/>{tr("重命名")}</button><button className="text-button" aria-label={tr("删除问答对话")} disabled={!current||blocked} onClick={()=>setDialog('delete')}><Trash2 size={14}/>{tr("删除")}</button></div></aside><div className="qa-main"><header className="qa-header"><div className="qa-page-title">{!threadsOpen&&<button className="icon-button" aria-label={tr("展开对话侧栏")} title={tr("展开对话侧栏")} onClick={()=>setThreadsOpen(true)}><PanelLeft size={18}/></button>}<div><h1>{tr("文献问答")}</h1><p>{tr("从项目原文寻找答案")}</p></div></div><div className="qa-header-actions"><ContentLanguage value={current?.contentLanguage||newLanguage||state.defaultContentLanguage||'zh'} disabled={busy} onChange={value=>{if(!current){setNewLanguage(value);return;}void action(async()=>{const target=current;const updated=await rpc<Thread>('qa.language',{project:project.id,threadId:target.id,contentLanguage:value});setCurrent(previous=>previous?{...previous,contentLanguage:updated.contentLanguage}:updated);});}}/>{cfg&&<details className="qa-model-picker"><summary className="button secondary compact qa-toolbar-button" aria-disabled={blocked} onClick={e=>{if(blocked)e.preventDefault();}}><SlidersHorizontal size={14}/><span>{tr("模型设置")}</span><ChevronDown size={13}/></summary><div className="qa-model-panel"><ModelChoice label={tr("文献查找模型")} role="planner" cfg={cfg} profiles={profiles} onChange={c=>void updateModels(c)} disabled={blocked}/><ModelChoice label={tr("回答模型")} role="answer" cfg={cfg} profiles={profiles} onChange={c=>void updateModels(c)} disabled={blocked}/></div></details>}<TurnIndex labeled key={current?.id} items={runs.map(r=>({id:r.messageId||r.id,question:r.question,status:active(r.state)?'生成中':r.state==='failed'?'失败':undefined}))} scroll={scroll} onNavigate={latest=>{follow.current=latest;}}/><button className="button secondary compact qa-toolbar-button" disabled={!current||busy} onClick={()=>void exportThread()}><ArrowDownToLine size={14}/>{tr("导出")}</button></div></header>

 {error&&<div className="wb-alert" role="alert">{tr(error)}</div>}
 <div className="qa-conversation" ref={scroll} onScroll={()=>{const el=scroll.current;if(el){follow.current=el.scrollHeight-el.scrollTop-el.clientHeight<90;if(current)rememberPage(`${project.id}:qa:scroll:${current.id}`,{top:el.scrollTop,following:follow.current});}}}>{initializing&&!current?<div className="qa-welcome" role="status"><LoaderCircle className="spin" size={24}/><p>{tr("正在读取对话…")}</p></div>:!runs.length?<div className="qa-welcome"><Search size={30}/><h2>{tr("向你的文献提问")}</h2><p>{tr("可以核对一个结论、比较研究结果，或深入阅读一篇论文。")}</p><div className="qa-examples">{['这些文献的主要发现和分歧是什么？','哪些结论来自人体研究，哪些仅有动物证据？','当前证据有哪些局限？'].map(q=><button key={q} onClick={()=>setDraft(tr(q))}>{tr(q)}</button>)}</div><p className="quiet small">{tr("可以继续追问，也可以点击引用查看原文。")}</p></div>:runs.map(run=><article key={run.messageId||run.id} className="qa-turn" data-turn-id={run.messageId||run.id} tabIndex={-1}><div className="qa-question">{run.question}</div><div className="qa-answer-head"><span className="qa-assistant-mark"><BookOpen size={15}/></span><strong>{run.intent==='chat'?tr("对话回复"):run.intent==='clarify'?tr("问题澄清"):run.intent==='rewrite'?tr("改写回答"):tr("文献回答")}</strong><span>{run.answerLabel||run.answerModel} · {run.citationValidation?.status==='running'?tr("正文已生成"):tr(stateLabel(run.state))}</span></div><ReadingProgress run={run}/><Trace run={run} onEvidence={eid=>void showEvidence(run.id,eid)}/><AnswerBody run={run} onEvidence={showEvidence}/>{run.error&&<div className="wb-alert">{tr(run.error)}</div>}{!!run.qualityWarnings?.length&&<details className="qa-recovery-notice"><summary><AlertCircle size={15}/><strong>{run.state==='done'?tr("部分步骤未完成 · 回答范围受限"):tr("部分步骤未完成 · 原文已保留")}</strong><ChevronDown size={14}/></summary><div>{run.qualityWarnings.map((w,i)=><p key={i}>{w.reason}</p>)}</div></details>}<Validation run={run} onEvidence={eid=>void showEvidence(run.id,eid)}/>{!run.evidenceDeferred&&run.state==='done'&&run.citationValidation?.status!=='not_applicable'&&<div className="qa-answer-foot"><span>{run.evidence.filter(e=>e.eid.startsWith('E')).length} {tr("段原文")}{run.evidence.some(e=>e.eid.startsWith('R'))?tr(" · {p0} 处图表引用",{p0:run.evidence.filter(e=>e.eid.startsWith('R')).length}):''} · {new Set(run.evidence.map(e=>e.pmid)).size} {tr("篇来源")}{run.compactEvidence?tr(" · 摘录整合"):''}{run.citationValidation?.status==='checked'?tr(" · 历史核查完成"):''}</span></div>}{!active(run.state)&&<div className="chat-message-actions qa-message-actions"><button disabled={!run.answer} onClick={()=>void navigator.clipboard.writeText(run.answer).then(()=>notify('回答已复制')).catch(()=>setError('复制失败'))}><Copy size={13}/>{tr("复制")}</button>{run.mode!=='paper'&&['failed','cancelled','interrupted'].includes(run.state)&&<button disabled={blocked} onClick={()=>void retry(run,'resume')}><RotateCcw size={13}/>{tr("继续未完成步骤")}</button>}{run.mode!=='paper'&&<button disabled={blocked} onClick={()=>void retry(run,'regenerate')}><RotateCcw size={13}/>{tr("重新生成")}</button>}<button disabled={blocked} onClick={()=>void branch(run)}><GitBranch size={13}/>{tr("从这里开启新对话")}</button></div>}<Sources run={run} onEvidence={eid=>void showEvidence(run.id,eid)}/></article>)}</div>
 <form className="qa-composer" onSubmit={e=>{e.preventDefault();void send();}}><textarea aria-label={tr("文献问答问题")} placeholder={tr("输入问题，或继续追问…")} rows={2} value={draft} onChange={e=>setDraft(e.target.value)} onKeyDown={e=>{if(isSendShortcut(e)){e.preventDefault();void send();}}}/><div className="qa-composer-bottom"><Select aria-label={tr("问答文献范围")} value={scope} disabled={blocked} onChange={e=>{setScope(e.target.value);if(e.target.value==='selected'){setEvidence(null);setSourceOpen(true);}}}><option value="all">{tr("全部项目文献 ·")}{allowed.length}</option><option value="starred">{tr("收藏文献")}</option><option value="selected">{tr("选择文献 ·")}{selected.length}</option></Select><span>{tr("⌘ / Ctrl + Enter 发送")}</span>{running?<button type="button" className="button secondary compact" disabled={busy||running.state==='stopping'||projectJobs.some(j=>j.id===running.id&&j.state==='stopping')} onClick={()=>void action(async()=>{updateJob(await rpc('qa.cancel',{project:project.id,runId:running.id}));})}><Square size={14}/>{tr("停止")}</button>:<button className="button primary compact" aria-describedby="qa-send-reason" disabled={blocked||!inventory||!draft.trim()||!!scopeIds&&!scopeIds.length}><Send size={15}/>{tr("发送")}</button>}</div><small id="qa-send-reason">{scopeIds&&!scopeIds.length?tr("请选择本轮要检索的文献。"):''}{materials.error?tr("材料状态更新失败：{p0}",{p0:materials.error}):inventory?tr("{p0} / {p1} 篇可检索 · {p2} 篇使用摘要",{p0:inventory.coverage.searchablePapers,p1:inventory.coverage.papers,p2:inventory.coverage.abstractPapers}):tr("正在读取材料覆盖范围…")}{inventory&&!inventory.embeddingVerified?tr(" · 请先测试文献检索模型连接"):''}</small></form></div>
 {sourceOpen&&<button className="qa-evidence-backdrop" aria-label={tr("关闭来源与证据")} onClick={()=>setSourceOpen(false)}/>}<aside ref={evidencePanel} aria-label={tr("问答来源与证据")} className={`qa-evidence ${sourceOpen?'is-open':''}`}><div className="panel-heading"><h3><BookOpen size={16}/>{displayEvidence?tr("引用原文"):tr("项目来源")}</h3><button className="icon-button" aria-label={tr("关闭来源面板")} onClick={()=>setSourceOpen(false)}><X size={16}/></button></div>{displayEvidence?<div className="qa-evidence-detail"><button className="text-button" onClick={()=>setEvidence(null)}>{tr("返回文献范围")}</button><span className="subtle-badge">{displayEvidence.eid} · {displayEvidence.metadata.sourceKind==='pubmed_abstract'?tr("PubMed 摘要"):tr("全文")}</span><h3>{displayEvidence.metadata.title}</h3><p>PMID {displayEvidence.metadata.pmid}</p><ReaderLink pmid={displayEvidence.metadata.pmid}/><p className="quiet small">{[displayEvidence.metadata.sectionPath?.join(' › '),displayEvidence.metadata.lineStart!=null?tr("行 {p0}–{p1}",{p0:displayEvidence.metadata.lineStart,p1:displayEvidence.metadata.lineEnd}):''].filter(Boolean).join(' · ')}</p><div className="qa-trace-refs">{runs.find(r=>r.id===evidenceRun)?.citationRefs?.filter(r=>r.pmid===displayEvidence.metadata.pmid).map(r=><button key={r.id} onClick={()=>void showEvidence(evidenceRun,r.id)}>{r.id}{r.id===displayEvidence.eid?tr(" · 当前"):''}</button>)}</div><EvidenceCardView card={displayEvidence.card}/><pre>{displayEvidence.text}</pre><EvidenceResources resources={displayEvidence.resources} projectId={project.id}/></div>:<><div className="qa-source-filter"><input aria-label={tr("筛选问答文献")} value={filter} onChange={e=>setFilter(e.target.value)} placeholder={tr("标题或 PMID…")}/><p>{scope==='selected'?tr("勾选本轮允许检索的文献"):tr("点击“选择文献”可限定范围。")}</p><button className="text-button" onClick={()=>void action(async()=>{await rpc<Inventory>('qa.inventory',{project:project.id});})}>{tr("刷新文献状态")}</button></div><div className="qa-paper-list">{allowed.filter(p=>(p.title+p.pmid).toLowerCase().includes(filter.toLowerCase())).map(p=><label key={p.pmid} className="qa-paper">{scope==='selected'?<input type="checkbox" disabled={blocked} checked={selected.includes(p.pmid)} onChange={e=>setSelected(prev=>e.target.checked?[...prev,p.pmid]:prev.filter(v=>v!==p.pmid))}/>:<FileText size={15}/>}<span><strong>{p.title}</strong><small>PMID {p.pmid} · {p.sourceKind==='pubmed_abstract'?tr("摘要"):p.sourceKind==='pending_fulltext'?tr("待转换"):tr("全文")} · {p.searchableChunks} {tr("段可检索原文")}</small></span></label>)}</div></>}</aside></div>;
}
