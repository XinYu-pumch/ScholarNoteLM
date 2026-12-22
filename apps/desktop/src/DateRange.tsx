import {useId,useLayoutEffect,useRef,useState,type KeyboardEvent} from 'react';
import {createPortal} from 'react-dom';
import {CalendarDays,ChevronLeft,ChevronRight,ChevronsLeft,ChevronsRight} from 'lucide-react';
import {t as tr,useLocale} from './i18n';
import {isComposing} from './keyboard';
import Select from './Select';

type Range={start:string;end:string};
const pad=(n:number,length=2)=>String(n).padStart(length,'0');
const format=(d:Date)=>[pad(d.getFullYear(),4),pad(d.getMonth()+1),pad(d.getDate())].join('-');
function date(year:number,month:number,day:number){
 // Local noon prevents UTC day shifts and avoids midnight DST transitions.
 const d=new Date();
 d.setHours(12,0,0,0);
 d.setFullYear(year,month,day);
 return d;
}
function parse(value:string){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(value))return null;
 const [y,m,d]=value.split('-').map(Number);
 const result=date(y,m-1,d);
 return y&&format(result)===value?result:null;
}
function normalize(text:string){
 const value=text.trim().normalize('NFKC');
 const parts=value.match(/^(\d{4})(\d{2})(\d{2})$/)
  ||value.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/)
  ||value.match(/^(\d{4})年\s*(\d{1,2})月\s*(\d{1,2})日?$/);
 return parts?[parts[1],pad(+parts[2]),pad(+parts[3])].join('-'):value;
}
function shiftMonth(d:Date,delta:number){
 const y=d.getFullYear(),m=d.getMonth()+delta;
 const last=date(y,m+1,0);
 return date(y,m,Math.min(d.getDate(),last.getDate()));
}
export function dateRangeError(start:string,end:string){
 if((start&&!parse(start))||(end&&!parse(end)))return tr('日期须为 YYYY-MM-DD');
 return start&&end&&start>end?tr('开始日期不能晚于结束日期'):'';
}

function Calendar({value,anchor,pick,close}:{value:string;anchor:HTMLElement;pick:(value:string)=>void;close:()=>void}){
 const locale=useLocale();
 const [cursor,setCursor]=useState(()=>parse(value)||new Date());
 const panel=useRef<HTMLDivElement>(null),focusDay=useRef(true);
 const y=cursor.getFullYear(),m=cursor.getMonth(),today=format(new Date());
 const month=new Intl.DateTimeFormat(locale,{month:'short'});
 const weekday=new Intl.DateTimeFormat(locale,{weekday:'short'});
 const startYear=Math.max(1,Math.min(y-150,9699));
 useLayoutEffect(()=>{
  const element=panel.current!;
  function place(){
   const r=anchor.getBoundingClientRect(),w=element.offsetWidth,h=element.offsetHeight;
   const top=r.bottom+6+h>innerHeight-8&&r.top>innerHeight-r.bottom?r.top-h-6:r.bottom+6;
   element.style.left=Math.max(8,Math.min(r.left,innerWidth-w-8))+'px';
   element.style.top=Math.max(8,Math.min(top,innerHeight-h-8))+'px';
  }
  place();
  const outside=(e:Event)=>{
   const node=e.target as Element;
   // WKWebView may focus the containing dialog on pointer down before a
   // calendar button gets its click. Actual backdrop presses are handled below.
   if(e.type==='focusin'&&(node===element.closest('dialog')||node===document.body))return;
   if(!element.contains(node)&&!anchor.contains(node)&&!node.closest('.app-select-menu'))close();
  };
  window.addEventListener('resize',place);
  document.addEventListener('scroll',place,true);
  document.addEventListener('pointerdown',outside);
  document.addEventListener('focusin',outside);
  return ()=>{
   window.removeEventListener('resize',place);
   document.removeEventListener('scroll',place,true);
   document.removeEventListener('pointerdown',outside);
   document.removeEventListener('focusin',outside);
  };
 },[anchor,close]);
 useLayoutEffect(()=>{
  if(focusDay.current)panel.current?.querySelector<HTMLButtonElement>('[data-cursor]')?.focus({preventScroll:true});
  focusDay.current=false;
 },[cursor]);
 function move(next:Date,focus=false){
  if(next.getFullYear()<1||next.getFullYear()>9999)return;
  focusDay.current=focus;
  setCursor(next);
 }
 function key(e:KeyboardEvent){
  if(isComposing(e))return;
  const offsets:Record<string,number>={ArrowLeft:-1,ArrowRight:1,ArrowUp:-7,ArrowDown:7,Home:-cursor.getDay(),End:6-cursor.getDay()};
  if(e.key==='PageUp'||e.key==='PageDown')move(shiftMonth(cursor,(e.shiftKey?12:1)*(e.key==='PageUp'?-1:1)),true);
  else if(Object.hasOwn(offsets,e.key))move(date(y,m,cursor.getDate()+offsets[e.key]),true);
  else return;
  e.preventDefault();
 }
 function navigate(delta:number,label:string,Icon:typeof ChevronLeft){
  const next=shiftMonth(cursor,delta);
  return <button type="button" className="icon-button" aria-label={label} title={label} disabled={next.getFullYear()<1||next.getFullYear()>9999} onClick={()=>move(next)}><Icon size={16}/></button>;
 }
 return createPortal(<div ref={panel} className="date-calendar" role="dialog" aria-label={tr('选择日期')}
  onMouseDown={e=>{if(e.button===0&&(e.target as Element).closest('button'))e.preventDefault();}}
  onKeyDown={e=>{if(e.key==='Escape'&&!isComposing(e)){e.preventDefault();e.stopPropagation();anchor.focus();close();}}}>
  <div className="date-navigation">
   {navigate(-12,tr('上一年'),ChevronsLeft)}{navigate(-1,tr('上个月'),ChevronLeft)}
   <Select aria-label={tr('年份')} value={y} onChange={e=>move(shiftMonth(cursor,(Number(e.target.value)-y)*12))}>
    {Array.from({length:301},(_,i)=><option key={i} value={startYear+i}>{pad(startYear+i,4)}</option>)}
   </Select>
   <Select aria-label={tr('月份')} value={m} onChange={e=>move(shiftMonth(cursor,Number(e.target.value)-m))}>
    {Array.from({length:12},(_,i)=><option key={i} value={i}>{month.format(date(y,i,1))}</option>)}
   </Select>
   {navigate(1,tr('下个月'),ChevronRight)}{navigate(12,tr('下一年'),ChevronsRight)}
  </div>
  <div className="date-days" onKeyDown={key}>
   {Array.from({length:7},(_,i)=><span key={i}>{weekday.format(date(2023,0,i+1))}</span>)}
   {Array.from({length:date(y,m+1,0).getDate()},(_,i)=>{
    const d=date(y,m,i+1),iso=format(d),active=cursor.getDate()===i+1;
    return <button key={i} type="button" style={i===0?{gridColumnStart:d.getDay()+1}:undefined}
     aria-label={iso} aria-current={today===iso?'date':undefined} aria-pressed={value===iso}
     data-cursor={active||undefined} tabIndex={active?0:-1} onClick={()=>pick(iso)}>{i+1}</button>;
   })}
  </div>
  <div className="date-actions"><button type="button" className="text-button" onClick={()=>pick('')}>{tr('清除')}</button><button type="button" className="text-button" onClick={()=>pick(today)}>{tr('今天')}</button></div>
 </div>,anchor.closest('dialog')||document.body);
}

const segments=[[0,4],[5,7],[8,10]] as const;
const segmentAt=(pos:number)=>pos<5?0:pos<8?1:2;

export function DateField({label,value,disabled,onChange,errorId}:{label:string;value:string;disabled?:boolean;onChange:(s:string)=>void;errorId?:string}){
 const [open,setOpen]=useState(false);
 const input=useRef<HTMLInputElement>(null),button=useRef<HTMLButtonElement>(null);
 const pending=useRef<number|null>(null),pointer=useRef(false);
 function select(i:number){
  const [start,end]=segments[Math.max(0,Math.min(2,i))];
  input.current?.setSelectionRange(start,end);
 }
 useLayoutEffect(()=>{
  if(pending.current!==null){select(pending.current);pending.current=null;}
 },[value]);
 function key(e:KeyboardEvent<HTMLInputElement>){
  if(isComposing(e)||e.metaKey||e.ctrlKey)return;
  if((e.key==='ArrowDown'&&e.altKey)||e.key===' '){e.preventDefault();setOpen(true);return;}
  const el=e.currentTarget,pos=el.selectionStart||0,i=segmentAt(pos),[start,end]=segments[i];
  const all=pos===0&&el.selectionEnd===value.length;
  if(e.key==='Tab'&&value&&!all&&((e.shiftKey&&i>0)||(!e.shiftKey&&i<2))){
   e.preventDefault();select(i+(e.shiftKey?-1:1));return;
  }
  if(!e.shiftKey&&(e.key==='ArrowLeft'||e.key==='ArrowRight')){
   e.preventDefault();select(i+(e.key==='ArrowLeft'?-1:1));return;
  }
  function update(text:string,next:number){
   if(text===value)select(next);
   else{pending.current=next;onChange(text);}
  }
  if(e.key==='Backspace'||e.key==='Delete'){
   e.preventDefault();
   const next=value.slice(0,start)+'_'.repeat(end-start)+value.slice(end);
   update(all||!/[0-9]/.test(next)?'':next,i);
  }else if(/^\d$/.test(e.key)){
   e.preventDefault();
   const mask=all||value.length!==10?'____-__-__':value;
   const part=mask.slice(start,end);
   const digits=(part.includes('_')?part.replaceAll('_',''):'')+e.key;
   const done=digits.length===end-start;
   update(mask.slice(0,start)+digits.padEnd(end-start,'_')+mask.slice(end),done?i+1:i);
  }else if(['-','/','.'].includes(e.key)){
   e.preventDefault();
   const part=value.slice(start,end);
   if(i>0&&/^\d_$/.test(part))update(value.slice(0,start)+'0'+part[0]+value.slice(end),i+1);
   else if(!part.includes('_'))select(i+1);
  }else if(e.key==='ArrowUp'||e.key==='ArrowDown'){
   e.preventDefault();
   const base=parse(value)||new Date(),delta=e.key==='ArrowUp'?1:-1;
   const next=i===2?date(base.getFullYear(),base.getMonth(),base.getDate()+delta):shiftMonth(base,(i===0?12:1)*delta);
   if(next.getFullYear()>0&&next.getFullYear()<10000)update(format(next),i);
  }
 }
 return <div className="date-field">
  <label>{label}<input ref={input} type="text" inputMode="numeric" placeholder="YYYY-MM-DD" autoComplete="off"
   aria-label={label} value={value} disabled={disabled} aria-invalid={!!errorId} aria-describedby={errorId}
   onPointerDown={()=>{pointer.current=true;}} onPointerUp={()=>{pointer.current=false;}} onPointerCancel={()=>{pointer.current=false;}}
   onFocus={e=>{if(!pointer.current)e.currentTarget.select();}} onClick={e=>{if(e.currentTarget.selectionStart===e.currentTarget.selectionEnd)select(segmentAt(e.currentTarget.selectionStart||0));}}
   onChange={e=>onChange(normalize(e.target.value))} onPaste={e=>{e.preventDefault();onChange(normalize(e.clipboardData.getData('text')));}} onKeyDown={key}/></label>
  <button ref={button} type="button" className="icon-button" disabled={disabled} aria-label={tr('选择日期')} aria-expanded={open} aria-haspopup="dialog" onClick={()=>setOpen(!open)}><CalendarDays size={16}/></button>
  {open&&!disabled&&button.current&&<Calendar value={value} anchor={button.current} close={()=>setOpen(false)} pick={s=>{onChange(s);setOpen(false);button.current?.focus();}}/>}
 </div>;
}

export default function DateRange({start,end,onChange,disabled}:Range&{disabled?:boolean;onChange:(next:Range)=>void}){
 const id=useId(),error=!disabled&&dateRangeError(start,end);
 function recent(years:number){
  const today=new Date();
  onChange({start:format(shiftMonth(today,-12*years)),end:format(today)});
 }
 return <div className="date-range">
  <div className="date-presets">
   {[1,3,5,10].map(years=><button key={years} type="button" className="button compact secondary" disabled={disabled}
    onClick={()=>recent(years)}>{tr('近 {p0} 年',{p0:years})}</button>)}
   <button type="button" className="button compact secondary" disabled={disabled} onClick={()=>onChange({start:'',end:''})}>{tr('不限日期')}</button>
  </div>
  <div className="date-fields">
   <DateField label={tr('发表日期 · 开始')} value={start} disabled={disabled} errorId={error?id:undefined} onChange={start=>onChange({start,end})}/>
   <DateField label={tr('发表日期 · 结束')} value={end} disabled={disabled} errorId={error?id:undefined} onChange={end=>onChange({start,end})}/>
  </div>
  {error&&<div id={id} className="date-error" role="alert">{error}</div>}
 </div>;
}
