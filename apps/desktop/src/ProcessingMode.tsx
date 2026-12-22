import {useEffect,useState} from 'react';
import {t as tr} from './i18n';
import {message,rpc} from './research-api';
import {useUnsavedChanges} from './useUnsavedChanges';
import {useApp} from './context';

const options=[
 ['pipeline','流水线处理（推荐）','下载、全文转换和索引可同时进行，每篇文献准备好后就进入下一步。'],
 ['sequential','顺序处理','每一步全部结束后再进行下一步，适合需要降低同时运行任务数量的设备。']
] as const;
type Mode=typeof options[number][0];
type Settings={mode:Mode};
export default function ProcessingMode(){
 const {notify}=useApp();
 const [saved,setSaved]=useState<Mode>(),[mode,setMode]=useState<Mode>();
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 useEffect(()=>{
  let active=true;
  void rpc<Settings>('library.settings').then(v=>{if(active){setSaved(v.mode);setMode(v.mode);}})
   .catch(e=>{if(active)setError(message(e));});
  return ()=>{active=false;};
 },[]);
 async function persist(){
  setBusy(true);setError('');
  try{
   const v=await rpc<Settings>('library.settings.save',{mode});
   setSaved(v.mode);setMode(v.mode);notify('文献处理模式已保存',{tone:'success'});
  }catch(e){setError(message(e));throw e;}
  finally{setBusy(false);}
 }
 const dialog=useUnsavedChanges({label:'文献处理模式',dirty:saved!==mode,busy,save:persist,discard:()=>setMode(saved)});
 return <section className="library-processing">
  {dialog}
  <h2>{tr('文献处理模式')}</h2>
  <p className="quiet">{tr('适用于所有项目下次一键更新，下载和向量化限速保持不变。')}</p>
  <div role="radiogroup" aria-label={tr('文献处理模式')}>
   {options.map(([key,title,detail])=><label key={key}>
    <input name="library-mode" type="radio" checked={mode===key} disabled={busy||!saved} onChange={()=>setMode(key)}/>
    <span>{tr(title)}<small>{tr(detail)}</small></span>
   </label>)}
  </div>
  {error&&<p role="alert" className="wb-inline-error">{tr(error)}</p>}
  <button className="button secondary compact" disabled={busy||mode===saved} onClick={()=>void persist().catch(()=>{})}>{tr(busy?'正在保存…':'保存处理模式')}</button>
 </section>;
}
