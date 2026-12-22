/** Isolated Vite fixture with synthetic input data and a local RPC allowlist. */

import {createServer} from 'vite';
import {mkdir,mkdtemp,writeFile,rm} from 'node:fs/promises';
import path from 'node:path';

const root=process.cwd(),src=root+'/apps/desktop/src/';
process.env.PLAYWRIGHT_BROWSERS_PATH??=path.join(root,'runtimes/playwright');
const {chromium,expect}=await import('@playwright/test');
await mkdir(path.join(root,'tmp'),{recursive:true});
const tmp=await mkdtemp(path.join(root,'tmp/date-number-'));
process.env.SCHOLARNOTELM_ROOT=tmp;
let server,browser;
try {
 await writeFile(path.join(tmp,'index.html'),'<div id="root"></div><script type="module" src="/main.jsx"></script>');
 await writeFile(path.join(tmp,'main.jsx'),`
 import {createRoot} from 'react-dom/client';
 import Workbench from '/@fs/${src}SearchWorkbench.tsx';
 import {configureLocale} from '/@fs/${src}i18n.ts';
 import Settings from '/@fs/${src}ResearchSettings.tsx';
 import {QASettings} from '/@fs/${src}LiteratureQA.tsx';
 import {requestNavigation} from '/@fs/${src}navigation.ts';
 ${['styles','workbench','conversation','panels','design'].map(file=>"import '/@fs/"+src+file+".css';").join('\n')}
 configureLocale('zh');
 const tree=createRoot(document.querySelector('#root'));
 window.show=mode=>tree.render(<div className="main-content">
 {mode==='models'?<Settings/>:mode==='qa'?<><QASettings/><button onClick={()=>requestNavigation(()=>window.show('search'))}>Leave</button></>:<Workbench/>}
 </div>);
 window.show('search');`);
 server=await createServer({configFile:false,root:tmp,cacheDir:path.join(tmp,'cache'),esbuild:{jsx:'automatic'},
  optimizeDeps:{include:['react','react-dom/client','react/jsx-runtime','react/jsx-dev-runtime','lucide-react','@tauri-apps/api/core','react-markdown','remark-gfm']},
  server:{host:'127.0.0.1',port:0,fs:{allow:[root]}},
  plugins:[{name:'input-fixture',enforce:'pre',resolveId(id,from){if(from?.startsWith(src)&&id==='./context')return '\0context';},
   load(id){if(id==='\0context')return "export const useApp=()=>({project:{id:'fixture',name:'Fixture'},notify:()=>{},openSettings:()=>{},state:{uiLanguage:'zh'},settingsTab:'models'});";}}]});
 await server.listen();
 browser=await chromium.launch();
 const page=await browser.newPage({viewport:{width:900,height:660},reducedMotion:'reduce',timezoneId:'Asia/Shanghai'});
 await page.clock.setFixedTime(new Date('2024-02-28T17:30:00Z'));
 page.setDefaultTimeout(7000);
 const calls=[],errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 const filters={start:'',end:'',sort:'relevance',mode:'explore',limit:30,jcr:false,quartiles:[],unknown:'keep'};
 const query={id:'q',name:'Fixture',text:'test[tiab]',source:'manual',enabled:true,archived:false,revision:1,filters};
 const data={queries:[query],corpus:{papers:[],included:0,snapshot:'fixture'}};
 const profile={id:'fixture',name:'Fixture',baseUrl:'http://127.0.0.1:1',temperature:0.2,timeout:30,model:'',models:[]};
 const qa={topK:30,queriesPerRound:3,minRounds:1,maxRounds:3,contextChars:16000,evidenceConcurrency:2,maxSteps:3,toolsPerRound:1};
 await page.route('**/*',async route=>{
  const url=new URL(route.request().url());
  if(url.hostname!=='127.0.0.1')return route.abort();
  if(url.pathname!=='/__research')return route.continue();
  const {action,args}=route.request().postDataJSON();
  let result=data;
  if(action==='settings'||action==='profile.list')result={profiles:[profile],activeProfile:profile.id,mesh:{},pubmed:{}};
  else if(action==='profile.save'){calls.push(args.profile);result=args.profile;}
  else if(action==='library.status')result={job:null};
  else if(action==='zotero.status')result=null;
  else if(action==='qa.settings')result=qa;
  else if(action==='qa.settings.save'){calls.push(args);result=args;}
  else if(action==='query.saveBatch'){calls.push(args.queries[0]);Object.assign(query,args.queries[0]);}
  else if(action==='query.filters.apply'){calls.push(args);Object.assign(query.filters,args.dates);}
  else if(action!=='workspace'){errors.push(action);return route.abort();}
  return route.fulfill({json:{ok:true,data:result}});
 });
 await page.goto('http://127.0.0.1:'+server.httpServer.address().port);
 const button=name=>page.getByRole('button',{name,exact:true});
 const start=page.getByLabel('发表日期 · 开始'),end=page.getByLabel('发表日期 · 结束');
 const calendar=page.locator('.date-calendar');
 const paste=(field,text)=>field.evaluate((el,text)=>{
  const clipboardData=new DataTransfer();
  clipboardData.setData('text/plain',text);
  el.dispatchEvent(new ClipboardEvent('paste',{clipboardData,bubbles:true,cancelable:true}));
 },text);
 await button('批量筛选').click();
 await page.getByLabel('统一日期',{exact:true}).check();
 for(const years of [1,3,5,10]){
  await button('近 '+years+' 年').click();
  await expect(start).toHaveValue((2024-years)+'-02-28');
  await expect(end).toHaveValue('2024-02-29');
 }
 await page.locator('.date-presets').getByText('不限日期').click();
 await expect(start).toHaveValue('');await expect(end).toHaveValue('');
 await start.pressSequentially('2024-02-29');
 await expect(start).toHaveValue('2024-02-29');
 await start.selectText();await start.pressSequentially('20240229');
 await expect(start).toHaveValue('2024-02-29');
 await start.press('ArrowLeft');
 expect(await start.evaluate(el=>[el.selectionStart,el.selectionEnd])).toEqual([5,7]);
 await start.pressSequentially('01');
 await expect(start).toHaveValue('2024-01-29');
 for(const text of ['2024年2月29日','2024/2/29','2024.02.29','20240229','2024-02-29']){
  await paste(end,text);await expect(end).toHaveValue('2024-02-29');
 }
 await start.blur();await start.click({position:{x:12,y:15}});
 expect(await start.evaluate(el=>[el.selectionStart,el.selectionEnd])).toEqual([0,4]);
 await start.press('Alt+ArrowDown');await expect(calendar).toBeVisible();
 expect(await calendar.evaluate(el=>{const r=el.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight&&r.left>=0&&r.right<=innerWidth&&el.scrollWidth<=el.clientWidth;})).toBeTruthy();
 await page.keyboard.press('PageDown');await page.keyboard.press('Enter');
 await expect(start).toHaveValue('2024-02-29');
 await button('选择日期').first().click();
 // Safari can give the native dialog focus just before a navigation click.
 await calendar.evaluate(el=>el.closest('dialog').dispatchEvent(new FocusEvent('focusin',{bubbles:true})));
 await button('上一年').click();
 await expect(page.getByRole('combobox',{name:'年份'})).toContainText('2023');
 await page.getByRole('combobox',{name:'年份'}).click();await page.getByRole('option',{name:'2000',exact:true}).click();
 await page.getByRole('combobox',{name:'月份'}).click();await page.keyboard.press('Home');await page.keyboard.press('Enter');
 await button('2000-01-31').click();await expect(start).toHaveValue('2000-01-31');
 await button('选择日期').first().click();await page.keyboard.press('Escape');
 await expect(calendar).toHaveCount(0);await expect(button('选择日期').first()).toBeFocused();
 await button('选择日期').first().click();await button('清除').click();await expect(start).toHaveValue('');
 await button('选择日期').first().click();await button('今天').click();await expect(start).toHaveValue('2024-02-29');
 for(const invalid of ['2023-02-29','2024-04-31','2024-12-01','2024-02']){
  await start.fill(invalid);await button('应用到全部检索式').click();
  await expect(page.locator('.date-error')).toBeVisible();expect(calls).toEqual([]);
 }
 await start.fill('2020-01-01');await button('应用到全部检索式').click();
 await expect(page.getByRole('dialog')).toHaveCount(0);
 expect(calls.pop().dates).toEqual({start:'2020-01-01',end:'2024-02-29'});
 const target=page.getByRole('spinbutton',{name:'目标文献数'}).first();
 await target.focus();await target.press('End');await target.press('Backspace');await target.press('Backspace');
 await expect(target).toHaveValue('');await target.blur();await expect(target).toHaveValue('');
 const save=button('保存修改（1）');
 if(await save.isEnabled())await save.click();
 expect(calls).toEqual([]);await target.fill('30');
 await page.setViewportSize({width:1440,height:900});
 await page.evaluate(()=>document.documentElement.dataset.theme='dark');
 await button('编辑 Fixture').click();
 await start.fill('2023-02-29');await button('保存修改').click();await expect(start).toBeVisible();expect(calls).toEqual([]);
 await paste(start,'2020/2/29');await button('保存修改').click();await expect(page.getByRole('dialog')).toHaveCount(0);
 expect(calls.pop().filters.start).toBe('2020-02-29');
 await page.evaluate(()=>window.show('qa'));
 const amount=page.getByRole('spinbutton').first();
 await amount.fill('');await button('保存问答设置').click();await expect(amount).toHaveValue('');expect(calls).toEqual([]);
 await button('Leave').click();await button('保存并离开').click();await expect(page.getByRole('dialog').getByRole('alert')).toBeVisible();expect(calls).toEqual([]);
 await page.keyboard.press('Escape');await amount.fill('2.5');await button('保存问答设置').click();expect(calls).toEqual([]);
 await amount.fill('12');await button('保存问答设置').click();await expect.poll(()=>calls.length).toBe(1);expect(calls.pop().topK).toBe(12);
 await page.evaluate(()=>window.show('models'));
 await page.locator('.model-connection-form .model-advanced summary').click();
 const temperature=page.getByRole('spinbutton',{name:'温度'}),timeout=page.getByRole('spinbutton',{name:'请求超时'});
 await timeout.fill('');await timeout.pressSequentially('1');await timeout.blur();await expect(timeout).toHaveValue('1');
 await button('保存配置').click();expect(calls).toEqual([]);
 await timeout.press('End');await timeout.press('5');await expect(timeout).toHaveValue('15');
 await temperature.fill('');await temperature.pressSequentially('0.7');await expect(temperature).toHaveValue('0.7');
 await button('保存配置').click();await expect.poll(()=>calls.length).toBe(1);
 expect(calls.pop()).toMatchObject({temperature:0.7,timeout:15});
 await temperature.fill('');await button('保存配置').click();await expect.poll(()=>calls.length).toBe(1);
 expect(calls.pop()).toMatchObject({temperature:null,timeout:15});
 expect(errors).toEqual([]);
 console.log('PASS: single and batch dates, local leap day, presets, segments, paste, calendar, invalid saves, numeric drafts, save-on-leave, timeout and optional temperature');
}finally{
 await browser?.close();await server?.close();await rm(tmp,{recursive:true,force:true});
}
