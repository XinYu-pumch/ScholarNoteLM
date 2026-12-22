/** Real desktop React shell with isolated Vite cache. No backend or external requests. */
import {createServer} from 'vite';
import {mkdtemp,mkdir,rm} from 'node:fs/promises';
import path from 'node:path';

const root=process.cwd();
process.env.PLAYWRIGHT_BROWSERS_PATH??=path.join(root,'runtimes/playwright');
const {chromium,expect}=await import('@playwright/test');
await mkdir(path.join(root,'tmp'),{recursive:true});
const tmp=await mkdtemp(path.join(root,'tmp/processing-ui-'));
process.env.SCHOLARNOTELM_ROOT=tmp;
let server,browser;
try{
 server=await createServer({configFile:false,root:path.join(root,'apps/desktop'),cacheDir:path.join(tmp,'cache'),
  esbuild:{jsx:'automatic'},server:{host:'127.0.0.1',port:0,fs:{allow:[root]}}});
 await server.listen();
 browser=await chromium.launch();
 const page=await browser.newPage({locale:'zh-CN',viewport:{width:1440,height:860},reducedMotion:'reduce'});
 page.setDefaultTimeout(6000);
 const projects=['Alpha','Beta','Gamma','Delta'].map(id=>({id,name:id,description:'',color:'sage',papers:[],messages:[],sections:[],notes:{},tasks:[]}));
 const activity={Alpha:{update:1},Beta:{qa:2,writing:1},Gamma:{},Delta:null};
 const stage=(total,completed,state='running')=>({state,total,completed,skipped:0,failed:0});
 const job={id:'local',mode:'update',state:'running',stage:'pipeline',created:Date.now()/1000,progress:{download:stage(13,9),markdown:stage(7,3),index:stage(3,0,'waiting')}};
 let mode='pipeline',rejectSave=false;
 const errors=[],requests=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',async route=>{
  const url=new URL(route.request().url());
  if(url.hostname!=='127.0.0.1')return route.abort();
  if(url.pathname!=='/__research')return route.continue();
  const {action,args}=route.request().postDataJSON();
  requests.push({action,args});
  const mocks={
   'storage.bootstrap':{state:'ready'},'storage.initialize':{},'storage.state.write':{},
   'storage.state.read':{version:1,uiLanguage:'zh',theme:'light',active:'Alpha',projects},
   workspace:{queries:[],corpus:{papers:[],included:0}},settings:{profiles:[],activeProfile:'',mesh:{autoUpdate:false},pubmed:{}},
   'markdown.devices':{device:'cpu',name:'Fixture CPU'},'markdown.settings':{ready:true,config:{device:'auto',pdftextWorkers:'auto'}},
   'markdown.status':{items:[],job:null,pdfCount:0,latestCount:0,files:{redundant:0},ready:true},
   'download.list':{batches:[],assets:{}},'vector.status':{items:[],job:null,configured:false},'vector.progress':{job:null},
   'zotero.status':null,'library.settings':{mode},'library.activity':activity,
   'library.status':{job:args.project==='Alpha'?job:null}
  };
  if(action==='library.settings.save'){
   if(rejectSave)return route.fulfill({json:{ok:false,error:'Mock rejected save'}});
   mode=args.mode;
   return route.fulfill({json:{ok:true,data:{mode}}});
  }
  if(!Object.hasOwn(mocks,action)){errors.push(action);return route.abort();}
  return route.fulfill({json:{ok:true,data:mocks[action]}});
 });
 const button=name=>page.getByRole('button',{name,exact:true});
 const load=async()=>{await page.goto('http://127.0.0.1:'+server.httpServer.address().port);await button('设置').click();await button('全文转换').click();};
 await load();
 const pipeline=page.getByRole('radio',{name:/流水线处理/}),sequential=page.getByRole('radio',{name:/顺序处理/});
 await expect(pipeline).toBeChecked();await expect(button('保存处理模式')).toBeDisabled();
 await sequential.check();rejectSave=true;await button('保存处理模式').click();
 await expect(page.locator('.library-processing [role=alert]')).toContainText('Mock rejected save');
 await expect(sequential).toBeChecked();expect(mode).toBe('pipeline');
 rejectSave=false;await button('保存处理模式').click();await expect(button('保存处理模式')).toBeDisabled();
 expect(mode).toBe('sequential');
 await load();await expect(sequential).toBeChecked();await pipeline.check();
 await button('任务中心').click();await button('继续编辑').click();await expect(pipeline).toBeChecked();
 await button('任务中心').click();await button('保存并离开').click();
 await expect(button('当前项目')).toHaveAttribute('aria-pressed','true');expect(mode).toBe('pipeline');
 await expect(page.locator('[data-task=download]')).toContainText('9 / 13');
 await expect(page.locator('[data-task=markdown]')).toContainText('3 / 7');
 await expect(page.locator('[data-task=index]')).toContainText('等待上游');
 expect(requests.filter(r=>r.action==='library.activity')).toEqual([]);
 await button('全部项目').click();
 const rows=page.locator('.project-task-row');
 await expect(rows).toHaveCount(4);await expect(rows.nth(0)).toContainText('一键更新');
 await expect(rows.nth(1)).toContainText('文献问答 × 2');await expect(rows.nth(1)).toContainText('撰写综述');
 await expect(rows.nth(2)).toContainText('暂无活动任务');await expect(rows.nth(3)).toContainText('暂时无法读取');
 await button('当前项目').click();await expect(rows).toHaveCount(0);
 await page.locator('.project-switcher').click();
 const badges=page.locator('.project-menu .project-activity');
 await expect(badges).toHaveCount(2);await expect(badges.first()).toHaveText('一键更新');
 await expect(badges.last()).toHaveText('2 类任务');await expect(badges.last()).toHaveAttribute('title',/文献问答 × 2/);
 await page.keyboard.press('Escape');await button('全部项目').click();await button('切换主题').click();
 await page.setViewportSize({width:900,height:650});
 expect(await rows.evaluateAll(list=>list.every(el=>el.scrollWidth<=el.clientWidth))).toBe(true);
 await rows.nth(1).getByRole('button',{name:'切换项目'}).click();
 await expect(page.locator('.project-switcher')).toHaveAttribute('title','Beta');
 await button('任务中心').click();await expect(button('当前项目')).toHaveAttribute('aria-pressed','true');
 await expect(page.locator('.task-flow-note')).toHaveCount(0);
 expect(requests.filter(r=>r.action==='library.activity').every(r=>r.args.projects.join(',')==='Alpha,Beta,Gamma,Delta')).toBe(true);
 expect(errors).toEqual([]);
 console.log('PASS: mode selection, failed save and retry, reload and navigation protection, pipeline denominators, task scopes, activity badges and switching');
}finally{
 await browser?.close();await server?.close();await rm(tmp,{recursive:true,force:true});
}
