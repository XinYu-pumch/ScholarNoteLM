import {useLayoutEffect,useRef,type InputHTMLAttributes} from 'react';
import {t as tr} from './i18n';

type Props = Omit<InputHTMLAttributes<HTMLInputElement>,'value'|'onChange'|'onInput'> & (
 | {allowEmpty?:false;value:number;onValueChange:(value:number)=>void}
 | {allowEmpty:true;value:number|null;onValueChange:(value:number|null)=>void}
);

// NaN marks an unfinished or invalid draft. Check before any RPC, including
// save-on-leave, which bypasses the form's native constraint validation.
export function validateNumbers(...values:(number|null)[]){
 if(values.some(n=>n!==null&&!Number.isFinite(n)))throw Error(tr('请填写有效范围内的数字。'));
}

export default function NumberInput(props:Props){
 const {value,allowEmpty,onValueChange,...attrs}=props;
 const ref=useRef<HTMLInputElement>(null);
 // Let the browser retain intermediate text (including a decimal point).
 // Synchronize external updates such as discard, restore defaults and profile changes.
 useLayoutEffect(()=>{
  const input=ref.current!;
  if(Number.isNaN(value))return;
  if(value===null||value!==input.valueAsNumber)input.value=value===null?'':String(value);
 },[value]);
 return <input {...attrs} ref={ref} type="number" required={!allowEmpty}
  aria-invalid={Number.isNaN(value)||undefined}
  onBlur={event=>{
   const input=event.currentTarget;
   if(input.validity.valid&&Number.isFinite(input.valueAsNumber))input.value=String(input.valueAsNumber);
   attrs.onBlur?.(event);
  }}
  onInput={event=>{
   const input=event.currentTarget;
   if(props.allowEmpty&&input.value===''&&!input.validity.badInput)props.onValueChange(null);
   else onValueChange(input.validity.valid?input.valueAsNumber:NaN);
  }}/>;
}
