/** Real WorkspaceSetup + Rust/Python RPC; all state and files stay in tmp/. */
import {chromium,expect} from '@playwright/test';
import {createServer} from 'vite';
import {execFileSync} from 'node:child_process';
import {mkdtemp,mkdir,writeFile,readFile,readdir,rm,symlink} from 'node:fs/promises';
import path from 'node:path';
const root=process.cwd(),tmp=await mkdtemp(path.join(root,'tmp/workspace-startup-ui-')),app=path.join(tmp,'app'),ui=path.join(tmp,'ui');let server,browser;
const original=path.join(tmp,'deleted-workspace'),target=path.join(tmp,'new-workspace'),occupied=path.join(tmp,'occupied');
const cfg={version:1,workspace:original,projects:{old:'Old'},migrated:true};
const state={version:1,active:'old',projects:[{id:'old'}],theme:'dark',uiLanguage:'zh',defaultContentLanguage:'en'};
const rpc=(action,args={})=>JSON.parse(execFileSync(path.join(root,'cache/tauri-target/debug/research-cli'),{input:JSON.stringify({action,args}),env:{...process.env,SCHOLARNOTELM_ROOT:app},encoding:'utf8',timeout:30000}));
try{
 for(const folder of [path.join(app,'config'),path.join(app,'data/prototype'),ui,occupied])await mkdir(folder,{recursive:true});
 for(const name of ['services','runtimes'])await symlink(path.join(root,name),path.join(app,name),'dir');
 await writeFile(path.join(app,'config/storage.json'),JSON.stringify(cfg));await writeFile(path.join(app,'data/prototype/state.json'),JSON.stringify(state));
 await writeFile(path.join(app,'config/provider-fixture.json'),'preserved model configuration');await writeFile(path.join(occupied,'keep.txt'),'untouched');
 const status=rpc('storage.bootstrap').data;expect(status.state).toBe('unavailable');
 await writeFile(path.join(ui,'index.html'),'<div id="root"></div><script type="module" src="/main.jsx"></script>');
 await writeFile(path.join(ui,'main.jsx'),`import React from 'react';import {createRoot} from 'react-dom/client';import WorkspaceSetup from '/@fs/${root}/apps/desktop/src/WorkspaceSetup.tsx';import {rpc} from '/@fs/${root}/apps/desktop/src/research-api.ts';import {configureLocale} from '/@fs/${root}/apps/desktop/src/i18n.ts';import '/@fs/${root}/apps/desktop/src/styles.css';import '/@fs/${root}/apps/desktop/src/workbench.css';import '/@fs/${root}/apps/desktop/src/design.css';
 const tree=createRoot(document.getElementById('root'));window.readyCount=0;
 async function ready(){await rpc('storage.initialize');window.loaded=await rpc('storage.state.read');window.readyCount++;tree.render(<h1>Ready: {window.loaded.projects.length} projects</h1>);}
 window.show=(lang='zh',theme='light')=>{configureLocale(lang);document.documentElement.dataset.theme=theme;tree.render(<WorkspaceSetup status={${JSON.stringify(status)}} onReady={()=>void ready()}/>);};window.show();`);
 server=await createServer({configFile:false,root:ui,publicDir:path.join(root,'apps/desktop/public'),cacheDir:path.join(tmp,'cache'),esbuild:{jsx:'automatic'},optimizeDeps:{include:['react','react-dom/client','react/jsx-runtime','react/jsx-dev-runtime','lucide-react','@tauri-apps/api/core','@tauri-apps/api/event']},server:{host:'127.0.0.1',port:0,fs:{allow:[root]}},plugins:[{name:'isolated-rpc',configureServer(server){server.middlewares.use(async(req,res,next)=>{
  if(req.url!=='/__research')return next();let body='';for await(const chunk of req)body+=chunk;
  const {action,args}=JSON.parse(body);if(!action.startsWith('storage.'))throw Error('Unexpected RPC: '+action);
  const value=rpc(action,args);res.setHeader('Content-Type','application/json');res.end(JSON.stringify(value));
 });}}]});await server.listen();
 browser=await chromium.launch({headless:true,channel:process.env.PLAYWRIGHT_CHANNEL||'chrome'});const page=await browser.newPage({viewport:{width:1440,height:1000}});const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort());await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);
 await expect(page.getByRole('heading',{name:'连接研究工作目录',exact:true})).toBeVisible();
 await page.getByLabel('工作目录',{exact:true}).fill(target);await page.getByRole('button',{name:'连接目录',exact:true}).click();await expect(page.getByRole('alert')).toContainText('缺少已登记');
 expect(JSON.parse(await readFile(path.join(app,'config/storage.json'),'utf8'))).toEqual(cfg);
 await page.getByRole('button',{name:'使用新工作目录',exact:true}).click();await expect(page.getByRole('dialog')).toContainText(target);await expect(page.getByRole('button',{name:'取消',exact:true})).toBeFocused();
 await page.keyboard.press('Escape');await expect(page.getByRole('dialog')).toHaveCount(0);expect(JSON.parse(await readFile(path.join(app,'config/storage.json'),'utf8'))).toEqual(cfg);
 await page.getByLabel('工作目录',{exact:true}).fill(occupied);await page.getByRole('button',{name:'使用新工作目录',exact:true}).click();await page.getByRole('button',{name:'确认重新开始',exact:true}).click();await expect(page.getByRole('dialog').getByRole('alert')).toContainText('空文件夹');await page.getByRole('button',{name:'取消',exact:true}).click();
 expect(await readFile(path.join(occupied,'keep.txt'),'utf8')).toBe('untouched');
 await page.getByLabel('工作目录',{exact:true}).fill(target);await page.screenshot({path:path.join(root,'tmp/workspace-startup-light.png'),fullPage:true});
 await page.evaluate(()=>window.show('en','dark'));await page.setViewportSize({width:900,height:760});await page.getByRole('button',{name:'Use a new folder',exact:true}).click();await expect(page.getByRole('dialog')).toContainText('Model and service settings are kept');expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await page.evaluate(()=>Promise.all(document.getAnimations().map(a=>a.finished.catch(()=>{}))));await page.screenshot({path:path.join(root,'tmp/workspace-startup-dark-confirm.png'),fullPage:true});
 await page.getByRole('button',{name:'Confirm fresh start',exact:true}).click();await expect(page.getByRole('heading',{name:'Ready: 0 projects',exact:true})).toBeVisible();
 expect(await page.evaluate(()=>window.loaded)).toEqual({...state,projects:[],active:''});expect(await page.evaluate(()=>window.readyCount)).toBe(1);
 expect(rpc('storage.bootstrap').data).toEqual({state:'ready',workspace:target});expect(await readdir(target)).toEqual([]);
 expect(await readFile(path.join(app,'config/provider-fixture.json'),'utf8')).toBe('preserved model configuration');expect((await readdir(path.join(app,'config/workspace-history'))).length).toBe(1);
 expect(errors).toEqual([]);console.log(JSON.stringify({passed:true,checks:['real Rust/Python RPC','strict reconnect retained','cancel changes nothing','nonempty folder refused without file changes','explicit fresh start','preferences and model config retained','registration backed up','restart ready with empty project list','English narrow dark confirmation','no browser errors']}));
}finally{await browser?.close();await server?.close();await rm(tmp,{recursive:true,force:true});}
