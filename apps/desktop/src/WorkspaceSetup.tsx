import {useState} from 'react';
import {FolderOpen,ArrowRight,LoaderCircle} from 'lucide-react';
import Field from './Field';
import {Modal} from './ui';
import {rpc,message} from './research-api';
import {t as tr} from './i18n';

export type WorkspaceStartup={state:'required'|'unavailable'|'ready';workspace:string};
export default function WorkspaceSetup({status,onReady}:{status:WorkspaceStartup;onReady:()=>void}){
 const [path,setPath]=useState(status.workspace);const [busy,setBusy]=useState(false);const [error,setError]=useState('');const [freshPath,setFreshPath]=useState<string|null>(null);
 async function run(action:()=>Promise<void>){setBusy(true);setError('');try{await action();}catch(e){setError(message(e));}finally{setBusy(false);}}
 const unavailable=status.state==='unavailable';
 return <main className="boot-screen"><section className="workspace-setup"><img src="/mark.svg" alt=""/><h1>{tr(unavailable?'连接研究工作目录':'选择研究工作目录')}</h1><p>{tr(unavailable?'原工作目录或其中的项目已不可访问。找回旧项目请重试或连接完整目录；如果已删除旧项目，可选择空文件夹并使用新工作目录。':'选择保存论文、笔记和综述的文件夹。你可以使用本机或外置磁盘上的绝对路径。')}</p>
 <form onSubmit={e=>{e.preventDefault();void run(async()=>{await rpc('storage.select',{path:path.trim()});onReady();});}}>
 <Field className="form-field">{tr('工作目录')}<input autoFocus required aria-label={tr('工作目录')} value={path} disabled={busy} onChange={e=>{setPath(e.target.value);setError('');}} placeholder="/Users/yourname/Documents/ScholarNoteLM"/></Field>
 <div className="workspace-setup-actions">
 <div className="workspace-setup-tools"><button type="button" className="button secondary" disabled={busy} onClick={()=>void run(async()=>{const result=await rpc<{path:string}>('storage.choose');if(result.path)setPath(result.path);})}><FolderOpen size={16}/>{tr('选择文件夹')}</button>{unavailable&&<button type="button" className="button secondary" disabled={busy} onClick={()=>void run(async()=>{const result=await rpc<WorkspaceStartup>('storage.bootstrap');if(result.state==='ready')onReady();else throw new Error('原工作目录仍不可访问');})}>{tr('重试')}</button>}</div>
 <div className="workspace-setup-destinations">{unavailable&&<button type="button" className="button secondary" disabled={busy||!path.trim()} onClick={()=>{setError('');setFreshPath(path.trim());}}>{tr('使用新工作目录')}</button>}<button className="button primary" disabled={busy||!path.trim()}>{busy?<LoaderCircle size={16} className="spin"/>:<ArrowRight size={16}/>} {tr(unavailable?'连接目录':'使用此目录')}</button></div>
 </div>
 {error&&freshPath===null&&<div className="wb-alert" role="alert">{tr(error)}</div>}</form><p className="quiet small">{tr('已有文件不会被覆盖。之后可在设置中更换工作目录。')}</p></section>
 {freshPath!==null&&<Modal title="使用新工作目录" busy={busy} onClose={()=>{setFreshPath(null);setError('');}}>
 <p>{tr('将在下面的空文件夹中重新开始，旧项目不再显示。模型与服务配置保留，不会删除磁盘上的文件。')}</p><p className="workspace-reset-path">{freshPath}</p>
 {error&&<div className="wb-alert" role="alert">{tr(error)}</div>}
 <div className="modal-actions"><button type="button" className="button secondary" data-dialog-autofocus disabled={busy} onClick={()=>{setFreshPath(null);setError('');}}>{tr('取消')}</button><button type="button" className="button primary" disabled={busy} onClick={()=>void run(async()=>{await rpc('storage.select',{path:freshPath,startFresh:true,previousWorkspace:status.workspace});onReady();})}>{busy&&<LoaderCircle size={16} className="spin"/>}{tr('确认重新开始')}</button></div>
 </Modal>}</main>;
}
