import {useSyncExternalStore} from 'react';
import {t as tr} from './i18n';
import {useApp} from './context';
import {useQuery} from './useQuery';
import {subscribeSearchActivity,searchActivity} from './search-chat-sessions';

type Activity = Record<string,number>;
type Summary = Record<string,Activity|null>;
const names:Record<string,string>={
 update:'一键更新',clear:'清理项目',zotero:'导入自 Zotero',download:'PDF 下载',paused:'下载已暂停',
 markdown:'全文转换',vector:'检索索引',outline:'综述大纲',prepare:'准备写作材料',writing:'撰写综述',
 qa:'文献问答',reader:'阅读与笔记',assistant:'检索助手'
};

export function useProjectActivity(enabled:boolean) {
 const {state}=useApp();
 const projects=state.projects.map(p=>p.id);
 // Only poll when the menu or the all-project view is visible.
 const {data,error}=useQuery<Summary>('library.activity',{projects},4000,4000,undefined,enabled);
 const chatCounts=JSON.parse(useSyncExternalStore(subscribeSearchActivity,searchActivity)) as Record<string,number>;
 function labels(id:string) {
  const items:Activity={...data?.[id]};
  if(chatCounts[id])items.assistant=chatCounts[id];
  return Object.entries(items).map(([key,n])=>tr(names[key])+(n>1?' × '+n:''));
 }
 function badge(id:string) {
  const tasks=labels(id);
  if(tasks.length===0)return null;
  return <small className="project-activity" title={tasks.join(' · ')}>{tasks.length===1?tasks[0]:tr('{p0} 类任务',{p0:tasks.length})}</small>;
 }
 return {labels,badge,data,error};
}

export function AllProjectTasks(){
 const {state,updateState}=useApp();
 const {labels,data,error}=useProjectActivity(true);
 return <div className="all-project-tasks">
  {error&&<p role="alert" className="task-error">{tr(error)}</p>}
  {state.projects.map(p=>{
   const tasks=labels(p.id);
   return <div className="project-task-row" key={p.id}>
    <strong>{p.name}</strong>
    <span>{tasks.join(' · ')||tr(!data?'读取中':!data[p.id]?'暂时无法读取':'暂无活动任务')}</span>
    {p.id===state.active?<span>{tr('当前项目')}</span>:<button className="text-button" onClick={()=>updateState(s=>({...s,active:p.id}))}>{tr('切换项目')}</button>}
   </div>;
  })}
 </div>;
}
