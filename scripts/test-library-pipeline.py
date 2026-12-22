"""Real Rust RPC + coordinator + download/Marker/index workers, isolated fixtures.
No external network: OA and mirrors disabled, local Zotero fixture only; embeddings
come from a localhost server. Marker reuses a prepared raw text (no inference).
"""
import hashlib,json,os,subprocess,sys,tempfile,threading,time
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from pathlib import Path
import test_paths
ROOT=test_paths.installation_root(__file__);sys.path[:0]=[str(ROOT/'services/downloader'),str(ROOT/'services/downloader/tests')]
import engine as e,corpus_files as f,markdown_service as m,vector_service as v
from test_scihub_retry import pdf
requests=[];http_calls=[];delay=0;reject=False
class Handler(BaseHTTPRequestHandler):
 def log_message(self,*a):pass
 def do_POST(self):
  value=json.loads(self.rfile.read(int(self.headers['Content-Length'])));http_calls.append(len(value['input']));requests.extend(value['input']);time.sleep(delay)
  if reject:self.send_response(400);self.end_headers();return
  self.send_response(200);self.send_header('Content-Type','application/json');self.end_headers()
  try:self.wfile.write(json.dumps({'data':[{'index':i,'embedding':[1.,(len(t)%11)+1.,(len(t)%7)+1.]} for i,t in enumerate(value['input'])]}).encode())
  except (BrokenPipeError,ConnectionResetError):pass  # Expected when a cancelled request disconnects.
server=ThreadingHTTPServer(('127.0.0.1',0),Handler);threading.Thread(target=server.serve_forever,daemon=True).start()
with tempfile.TemporaryDirectory(prefix='library-integration-',dir=ROOT/'tmp') as temp:
 e.ROOT=Path(temp);e.PROJECT='test';(e.ROOT/'tmp').mkdir()
 for name in ('services','runtimes','models'):test_paths.link_directory(e.ROOT/name,ROOT/name)
 env={**os.environ,'SCHOLARNOTELM_ROOT':str(e.ROOT)}
 def rpc(action,**args):
  result=subprocess.run([str(test_paths.cli(ROOT))],input=json.dumps({'action':action,'args':{'project':e.PROJECT,**args}}),text=True,capture_output=True,env=env,timeout=90)
  value=json.loads(result.stdout);assert value.get('ok'),value
  return value['data']
 def wait(action='library.status',timeout=90):
  deadline=time.monotonic()+timeout
  while time.monotonic()<deadline:
   job=rpc(action)['job']
   if job and job['state'] not in ('queued','running','stopping'):
    test_paths.wait_for_worker(job.get('pid'));return job
   time.sleep(.2)
  raise AssertionError('Timed out: '+str(job))
 base=f.base(e)
 title='Long complete title '+('标题完整 '*45)
 xml='<PubmedArticleSet>'+''.join(f'<PubmedArticle><MedlineCitation><PMID>{p}</PMID><Article><ArticleTitle>{title if p=="1" else "Abstract only"}</ArticleTitle><Journal><Title>Full journal</Title><JournalIssue><PubDate><Year>2026</Year><Month>Sep</Month></PubDate></JournalIssue></Journal><Abstract><AbstractText>'+('Evidence for the abstract. '*20)+'</AbstractText></Abstract></Article></MedlineCitation></PubmedArticle>' for p in ['1','2'])+'</PubmedArticleSet>'
 e.atomic(base/'pubmed/current.xml',xml);e.atomic(base/'pdf/1.pdf',pdf());f.reconcile(e)
 raw='Original full text evidence. '*40;e.atomic(base/'markdown/raw/1.md',raw)
 e.write_json(base/'metadata/markdown/1.json',{'pdfSha256':e.validate_pdf(base/'pdf/1.pdf')['sha256'],'rawSha256':hashlib.sha256(raw.encode()).hexdigest(),'cleaningSignature':'old'})
 # Only DOI-free Sci-Hub stages run and exit locally; no OA calls.
 with e.db(system=True) as db:db.execute('INSERT OR REPLACE INTO settings VALUES(?,?)',('config',json.dumps({**e.DEFAULTS,'fastOa':False,'enhanced':False,'mirrors':[],'zoteroAddress':''})))
 v.rpc(e,'settings.save',{'baseUrl':f'http://127.0.0.1:{server.server_port}/v1','model':'fixture','autoIndex':False})
 assert rpc('library.settings')=={'mode':'pipeline'}
 print('Starting full pipeline',flush=True);rpc('library.start');j=wait();assert j['state']=='partial' and not j['unindexed'],j
 assert j['processingMode']=='pipeline' and j['stage']=='pipeline'
 assert [x['stage'] for x in j['stages']]==['download','markdown','index'],j
 assert (base/'markdown/1.md').exists();assert rpc('vector.status')['readyDocuments']==2
 n=len(requests);rpc('library.start');j=wait();assert j['state']=='done' and len(requests)==n,(j,len(requests),n)
 print('Checking metadata update and cache reuse',flush=True)
 e.atomic(base/'pubmed/current.xml',xml.replace('<Month>Sep</Month>','<Month>Oct</Month>'))
 rpc('vector.start');j=wait('vector.status');assert j['failed']==0 and len(requests)==n,j
 docs=rpc('vector.documents');assert all(d['indexed'] and d['metadataReady'] for d in docs),docs
 metas=[d['metadata'] for d in docs];assert all(x['publicationDate']=='2026 Oct' for x in metas);assert next(x for x in metas if x['pmid']=='1')['title']==title.strip()
 rpc('vector.start',mode='rebuild',confirm='test');j=wait('vector.status');assert j['failed']==0 and len(requests)==n
 rpc('vector.start',mode='recompute',confirm='test');j=wait('vector.status');assert j['failed']==0 and len(requests)>n
 print('Checking single-stage conversion and explicit clear',flush=True)
 n=len(requests);e.atomic(base/'markdown/raw/1.md',raw+'\n\n'+'Another paragraph. '*15)
 rpc('markdown.start');j=wait('markdown.status');assert j['state']=='done' and len(requests)==n and not j.get('vectorFollowup'),j
 csv='\ufeffSerial,Title\r\n1,Imported heading\r\n1.1,Subheading\r\n';d=rpc('review.create',name='Imported',outlineSource='file',fileName='框架.csv',csv=csv)
 assert len(d['rows'])==2 and (base/'review/Imported/imported.csv').read_bytes()==csv.encode()
 rpc('library.clear',scope='index',confirm='test');j=wait();assert j['state']=='done',j
 assert not (base/'vectors').exists();assert rpc('vector.status')['cleared'];assert not (base/'vectors').exists()
 assert (base/'pdf/1.pdf').exists() and (base/'markdown/1.md').exists() and (base/'review/Imported/outline.csv').exists()
 # Clear during an in-flight Embedding request; coordinator must wait for exit.
 delay=2;rpc('vector.start');time.sleep(.3);rpc('library.clear',scope='markdown',confirm='test');j=wait();assert j['state']=='done',j
 assert not (base/'markdown').exists() and not (base/'vectors').exists() and (base/'pdf/1.pdf').exists()
 time.sleep(2);assert not (base/'vectors').exists(),'late worker resurrected deleted vectors'
 print('Checking manual and Zotero abstract replacement and XML membership changes',flush=True)
 import vector_chunks as chunks
 from zotero_fixture import Fixture
 e.PROJECT='replacement';base=f.base(e);delay=0
 def replace_xml(pmids):
  def article(p):
   doi='<PubmedData><ArticleIdList><ArticleId IdType="doi">10.1234/test</ArticleId></ArticleIdList></PubmedData>' if p=='3' else ''
   return f'<PubmedArticle><MedlineCitation><PMID>{p}</PMID><Article><ArticleTitle>Item {p}</ArticleTitle><Abstract><AbstractText>'+('Old abstract token '+p+'. ')*25+'</AbstractText></Abstract></Article></MedlineCitation>'+doi+'</PubmedArticle>'
  e.atomic(base/'pubmed/current.xml','<PubmedArticleSet>'+''.join(article(p) for p in pmids)+'</PubmedArticleSet>')
 def seed_raw(p):
  text=('Replacement full text '+p+'. ')*25
  e.atomic(base/f'markdown/raw/{p}.md',text)
  e.write_json(base/f'metadata/markdown/{p}.json',{'pdfSha256':e.validate_pdf(base/f'pdf/{p}.pdf')['sha256'],'rawSha256':hashlib.sha256(text.encode()).hexdigest(),'cleaningSignature':'old'})
 def update(expected='done'):
  rpc('library.start');job=wait()
  assert job['state']==expected and not job['unindexed'],job
  docs=rpc('vector.documents')
  assert all(d['indexed'] and d['metadataReady'] for d in docs),docs
  return {d['pmid']:d for d in docs}
 replace_xml(['1','2','3'])
 e.atomic(base/'pdf/1.pdf',pdf());seed_raw('1')
 docs=update('partial')
 assert [docs[p]['sourceKind'] for p in '123']==['fulltext','pubmed_abstract','pubmed_abstract']
 retained=docs['1']['version']
 old={}
 with chunks.connect(e) as db:
  for p in '23':
   rows=db.execute("SELECT input_hash FROM embedding_owners WHERE pmid=?",(p,)).fetchall()
   assert len(rows)==1
   old[p]=rows[0][0]
 assert len(set(old.values()))==2
 for p in '23':
  assert rpc('vector.search',query='Old abstract token',pmid=p,method='keyword')['results']
  assert rpc('vector.search',query='Old abstract token',pmid=p,method='semantic')['results']
 fixture=Fixture()
 try:
  source=e.ROOT/'fixture-original.pdf';source.write_bytes(pdf());fixture.paths['ATTACH01']=source
  e.save_settings({'zoteroAddress':fixture.address})
  n=len(requests);unchanged=update()
  assert not fixture.calls and unchanged['3']['sourceKind']=='pubmed_abstract' and len(requests)==n
  e.atomic(base/'pdf/2.pdf',pdf())
  # Use the standalone Zotero-only worker with the isolated project root.
  req={'action':'start','args':{'project':e.PROJECT,'mode':'zotero','papers':[chunks.xml_articles(e)[0]['3']]}}
  result=subprocess.run([str(test_paths.python(ROOT)),str(ROOT/'services/downloader/engine.py')],input=json.dumps(req),text=True,capture_output=True,env=env,timeout=30)
  batch=json.loads(result.stdout)['data']['id'];deadline=time.monotonic()+30
  while (record:=e.one('SELECT state,error FROM batches WHERE id=?',(batch,)))['state']!='done':
   assert record['state'] in ('queued','running') and time.monotonic()<deadline,record
   time.sleep(.1)
  assert (base/'pdf/3.pdf').read_bytes()==source.read_bytes()
  assert json.loads(e.one("SELECT data FROM assets WHERE pmid='3'")['data'])['source']=='Zotero'
 finally:
  fixture.close();e.save_settings({'zoteroAddress':''})
 for p in '23':
  for method in ('keyword','semantic'):
   assert not rpc('vector.search',query='Old abstract token',pmid=p,method=method)['results']
  seed_raw(p)
 n=len(requests);docs=update()
 assert docs['1']['version']==retained and len(requests)==n+2 and all('Replacement full text 1' not in t for t in requests[n:])
 with chunks.connect(e) as db:
  for p,h in old.items():
   assert docs[p]['sourceKind']=='fulltext' and (base/f'markdown/{p}.md').exists()
   assert db.execute('SELECT version FROM indexed WHERE pmid=?',(p,)).fetchone()[0]==docs[p]['version']
   assert not db.execute('SELECT 1 FROM embedding_owners WHERE pmid=? AND input_hash=?',(p,h)).fetchone()
   assert not db.execute('SELECT 1 FROM embeddings WHERE input_hash=?',(h,)).fetchone()
 for p in '23':
  assert not rpc('vector.search',query='Old abstract token',pmid=p,method='keyword')['results']
  hits=rpc('vector.search',query='Old abstract token',pmid=p,method='semantic')['results']
  assert hits and all(hit['metadata']['sourceKind']=='fulltext' and 'Replacement full text' in hit['text'] for hit in hits)
 n=len(requests);replace_xml(['1','3','4']);e.atomic(base/'pdf/4.pdf',pdf());seed_raw('4')
 changed=update()
 assert set(changed)==set('134') and len(requests)==n+1 and 'Replacement full text 4' in requests[-1]
 assert all(d['sourceKind']=='fulltext' and (base/f'markdown/{p}.md').exists() for p,d in changed.items())
 assert all(changed[p]['version']==docs[p]['version'] for p in '13')
 assert (base/'pdf/redundant/2.pdf').exists() and not (base/'markdown/2.md').exists()
 with chunks.connect(e) as db:
  for table in ('indexed','embedding_owners','current_documents','chunks'):
   assert not db.execute(f"SELECT 1 FROM {table} WHERE pmid='2'").fetchone(),table
 n=len(requests);update();assert len(requests)==n
 # Hold the download worker lock and publish synthetic receipts on a controlled
 # clock. Downstream jobs, SQLite, project RPCs and the HTTP endpoint are real.
 import storage,library_service as library
 def sample_memory(pid):
  if os.name=='nt' or not pid:return 0
  data=subprocess.check_output(['ps','-axo','pid=,ppid=,rss='],text=True)
  tree=[tuple(map(int,line.split())) for line in data.splitlines() if line.strip()]
  family={pid}
  while True:
   before=len(family);family.update(p for p,parent,_ in tree if parent in family)
   if len(family)==before:break
  return sum(rss for p,_,rss in tree if p in family)
 def compare(mode):
  e.PROJECT='fixture'+mode;base=f.base(e)
  assert rpc('library.settings.save',mode=mode)=={'mode':mode}
  article=lambda p:f'<PubmedArticle><MedlineCitation><PMID>{p}</PMID><Article><ArticleTitle>Paper {p}</ArticleTitle><Abstract><AbstractText>'+('Abstract only '+p+'. ')*20+'</AbstractText></Abstract></Article></MedlineCitation></PubmedArticle>'
  e.atomic(base/'pubmed/current.xml','<PubmedArticleSet>'+''.join(article(p) for p in ('1','2','3','4'))+'</PubmedArticleSet>')
  def publish(p,ready=False):
   text=('Full paper '+p+'. ')*40
   e.atomic(base/f'pdf/{p}.pdf',pdf());e.atomic(base/f'markdown/raw/{p}.md',text)
   if ready:e.atomic(base/f'markdown/{p}.md',text)
   e.write_json(base/f'metadata/markdown/{p}.json',{'pdfSha256':e.validate_pdf(base/f'pdf/{p}.pdf')['sha256'],'rawSha256':hashlib.sha256(text.encode()).hexdigest(),'cleaningSignature':m.signature(m.config(e)) if ready else 'old'})
  publish('1');publish('4',True)
  first=len(requests);calls=len(http_calls);peak=0;worker=e.worker_lock();assert worker
  start=time.monotonic();timeout=start+40
  def poll():
   nonlocal peak
   job=library.job(e)
   if time.monotonic()>timeout:raise AssertionError(job)
   peak=max(peak,sample_memory(job.get('pid')))
   time.sleep(.05)
   return job
  try:
   with storage.file_lock(e.ROOT/'data/locks/conversion-models.lock'):
    rpc('library.start')
    while not (job:=poll()).get('downloadId'):pass
    batch=job['downloadId']
    e.execute("UPDATE batches SET state='running' WHERE id=?",(batch,))
    if mode=='pipeline':
     while not (m.read_job(e) or {}).get('waitingForModel') or len(requests)==first:poll()
     assert all('Full paper 4' in text for text in requests[first:]),requests[first:]
    while time.monotonic()-start<.9:poll()
   if mode=='pipeline':
    while not (m.read_job(e) or {}).get('completed'):poll()
   while time.monotonic()-start<1.7:poll()
   publish('2')
   e.execute("UPDATE items SET state='success' WHERE batch=? AND pmid='2'",(batch,))
   e.execute("UPDATE batches SET state='paused' WHERE id=?",(batch,))
   if mode=='pipeline':
    while not ((job:=poll()).get('progress',{}).get('index',{}).get('completed')==3 and m.read_job(e)['state']=='done'):pass
    assert job['progress']['download']['state']=='paused' and m.read_job(e)['completed']==2,job
    assert all('Abstract only' not in t for t in requests[first:])
   while time.monotonic()-start<3.5:poll()
   if mode=='sequential':assert len(requests)==first and m.read_job(e) is None
   e.execute("INSERT INTO attempts(batch,pmid,stage,outcome,elapsed,detail) VALUES(?,?,?,?,?,?)",(batch,'3','pmc','failed',1,'{}'))
   e.execute("UPDATE items SET state='failed' WHERE batch=? AND pmid='3'",(batch,))
   e.execute("UPDATE batches SET state='done' WHERE id=?",(batch,))
   while (job:=poll())['state'] in library.ACTIVE:pass
   assert job['state']=='partial' and not job['unindexed'],job
   test_paths.wait_for_worker(job['pid'])
   docs=chunks.documents(e,v.cache_profile(e,v.config(e)))
   result=[(d['pmid'],d['sourceKind'],d['chunks'],d['indexed'],d['metadataReady']) for d in docs]
   with chunks.connect(e) as db:
    vectors=db.execute('SELECT input_hash,dimension,vector FROM embeddings ORDER BY input_hash').fetchall()
    cache=[tuple(row) for row in vectors]
   print(json.dumps(dict(mode=mode,seconds=round(time.monotonic()-start,2),peakWorkerRSSKiB=peak or None,inputs=len(requests)-first,calls=len(http_calls)-calls,documents=result)),flush=True)
   assert len(requests)-first==4 and len(cache)==4
   return result,cache
  finally:
   worker.close()
   if (library.job(e) or {}).get('state') in library.ACTIVE:
    rpc('library.stop');wait()
 delay=.12
 assert compare('pipeline')==compare('sequential')
 print('Checking stop during Marker queueing and retry after provider failure',flush=True)
 e.PROJECT='fixturepipeline';base=f.base(e)
 rpc('library.settings.save',mode='pipeline')
 previous=(base/'markdown/1.md').read_bytes()
 n=len(requests)
 e.atomic(base/'markdown/raw/1.md','Changed paper one. '*40)
 with storage.file_lock(e.ROOT/'data/locks/conversion-models.lock'):
  rpc('library.start')
  deadline=time.monotonic()+15
  while not m.read_job(e).get('waitingForModel'):
   assert time.monotonic()<deadline,library.job(e)
   time.sleep(.1)
  rpc('library.stop');j=wait(timeout=10)
  assert j['state']=='stopped' and m.read_job(e)['state']=='stopped',j
 assert (base/'markdown/1.md').read_bytes()==previous and n==len(requests)
 reject=True;rpc('library.start');j=wait()
 assert j['state']=='partial' and j['unindexed']==['1'] and len(requests)==n+1,j
 assert (base/'markdown/1.md').read_bytes()!=previous
 reject=False;rpc('library.start');j=wait()
 assert j['state']=='done' and j['unindexed']==[] and len(requests)==n+2,j
 print(json.dumps({'success':True,'checks':['real RPC pipeline across all three workers','autoIndex false still indexes pipeline','incremental second run makes zero API calls','metadata update makes zero API calls','complete Unicode title persisted in the index metadata','rebuild cache reuse','explicit recompute','single-stage conversion does not index','file import preserves original','clear blocks polling resurrection','clear waits for in-flight worker','identical results in both modes','delayed publication and pause','queue cancellation','partial failure retry','manual and Zotero PDF replacement','retired abstract vectors','XML add and remove without re-embedding unchanged articles'],'embeddingInputs':len(requests)},ensure_ascii=False),flush=True)
server.shutdown()
