"""PMID-level dispatch for the project coordinator.

Each producer publishes before recording a terminal item.  Consumers only see
these receipts or a verified pre-existing file.  The live queues can be lost
without losing work: restart reconstructs them from the same durable inputs.
"""
import os
import time
import uuid

import corpus_files as files
import library_service as library
import markdown_service as markdown
import vector_chunks as chunks
import vector_service as vectors

INDEX_BATCH = 16


def progress(total=0):
    return dict(state='waiting', total=total, completed=0, failed=0, skipped=0)


class Lane:
    """One active child, with counters accumulated across consecutive batches."""

    def __init__(self, e, flow, name, reader):
        self.e, self.flow, self.name, self.reader = e, flow, name, reader
        self.counts = progress()
        self.active = None
        self.error = ''
        self.pending = set()
        self.sent = set()
        self.seen = 0

    def offer(self, pmids):
        self.pending.update(set(pmids) - self.sent)

    def poll(self):
        if not self.active:
            return []
        child = self.reader(self.e)
        if not child or child['id'] != self.active or child.get('workflowId') != self.flow['id']:
            raise ValueError('阶段任务记录已改变，请重新更新')
        receipts = child.get('items', [])[self.seen:]
        self.seen += len(receipts)
        # Reap our direct child, including abnormal exits without a final receipt.
        if library.worker_alive(self.e, child.get('pid')) or child['state'] in library.ACTIVE:
            return receipts
        if child['state'] in ('stopped', 'cancelled'):
            raise library.Stopped()
        if child['state'] != 'done':
            self.error = child.get('error') or '后台任务异常退出，请重新更新'
        for key in ('completed', 'failed', 'skipped'):
            self.counts[key] += child.get(key, 0)
        self.active = None
        return receipts

    def start(self, args):
        if self.active or not self.pending or self.error:
            return
        batch = sorted(self.pending, key=int)
        if self.name == 'index' and self.flow['processingMode'] == 'pipeline':
            batch = batch[:INDEX_BATCH]
        self.sent.update(batch)
        self.pending.difference_update(batch)
        try:
            if self.name == 'markdown':
                result = markdown.rpc(self.e, 'start', dict(args, pmids=batch, indexAfter=False))
            else:
                result = vectors.start(self.e, dict(args, pmids=batch))
            self.active = result.get('id')
            self.seen = 0
            self.counts['skipped'] += len(batch) - result['count']
        except (ValueError, OSError) as ex:
            # A missing local model or provider must not abort other producers.
            self.error = str(ex)

    def feed(self, closed):
        if not self.active:
            return
        inbox = files.base(self.e)/'logs'/('markdown-' + self.active)/'inbox.json'
        value = {'closed': closed, 'pmids': sorted(self.pending, key=int)}
        if library.read(inbox) != value:
            self.e.write_json(inbox, value)
        # Do not mark these PMIDs sent until the worker claims them. If its
        # idle timer expires concurrently, the next worker gets the remainder.

    def report(self, closed):
        value = dict(self.counts, total=len(self.sent | self.pending))
        if self.active:
            child = self.reader(self.e)
            for key in ('completed', 'failed', 'skipped'):
                value[key] += child.get(key, 0)
            value['state'] = 'queued' if child.get('waitingForModel') else child['state']
        elif self.error:
            value.update(state='failed', error=self.error)
        elif closed and not self.pending:
            value['state'] = 'done'
        return value


def download_progress(e, batch):
    record = e.one('SELECT state,error FROM batches WHERE id=?', (batch,))
    if record['state'] == 'running' and e.recover():
        record = e.one('SELECT state,error FROM batches WHERE id=?', (batch,))
    if record['state'] == 'cancelled':
        raise library.Stopped()
    if record['state'] == 'paused' and record['error']:
        raise ValueError(record['error'])
    items = e.rows('SELECT pmid,state FROM items WHERE batch=?', (batch,))
    ready = {i['pmid'] for i in items if i['state'] in ('success', 'skipped')}
    result = progress(len(items))
    result.update(state=record['state'], completed=len(ready),
                  failed=sum(i['state'] in ('failed', 'deferred') for i in items))
    return result, ready


def update(e, flow, check, save):
    pipeline = flow.setdefault('processingMode', 'pipeline') == 'pipeline'
    status = markdown.status(e)
    wanted = set(status['downloadStatus']['pendingPmids'])
    articles, _ = chunks.xml_articles(e)
    convert = Lane(e, flow, 'markdown', markdown.read_job)
    index = Lane(e, flow, 'index', vectors.read_job)
    for item in status['items']:
        p = item['pmid']
        if item['pdf']:
            if item['needsConversion'] or item['needsCleaning'] or not item['ready']:
                convert.offer([p])
            else:
                index.offer([p])
        elif p not in wanted and item['abstractFallback']:
            index.offer([p])

    args = dict(project=e.PROJECT, workflowId=flow['id'], owner=os.getpid())
    check()
    flow['stage'] = 'pipeline' if pipeline else 'download'
    if wanted:
        # Reserve the identity before launch so a failed spawn can still be cancelled.
        flow['downloadId'] = uuid.uuid4().hex
        e.create(dict(args, papers=[articles[p] for p in sorted(wanted, key=int)]), batch_id=flow['downloadId'])
        save()
    download = dict(progress(), state='done')
    finished = not wanted
    queued_since = None
    while True:
        check()
        if not finished:
            download, published = download_progress(e, flow['downloadId'])
            if download['state'] == 'queued':
                queued_since = queued_since or time.monotonic()
                if time.monotonic() - queued_since > 30:
                    raise ValueError('下载进程未启动，请重新更新')
            else:
                queued_since = None
            convert.offer(published)
            finished = download['state'] == 'done'
            if finished:
                # Failed items are only final after all sources and retries settle.
                import artifact_state
                index.offer((wanted - published) & artifact_state.abstract_fallbacks(e))
        receipts = convert.poll()
        convert.sent.update(i['pmid'] for i in receipts)
        convert.pending.difference_update(convert.sent)
        index.offer(i['pmid'] for i in receipts if i['state'] in ('success', 'skipped'))
        index.poll()
        if pipeline or finished:
            convert.start(dict(args, feed=not finished))
            if pipeline:
                convert.feed(finished or download['state'] == 'paused')
        converted = finished and not convert.active and (not convert.pending or bool(convert.error))
        if pipeline or converted:
            check()
            index.start(args)
        if not pipeline:
            flow['stage'] = 'index' if converted else 'markdown' if finished else 'download'
        current = dict(download=download, markdown=convert.report(finished), index=index.report(converted))
        if current != flow.get('progress'):
            flow['progress'] = current
            save()
        if converted and not index.active and (not index.pending or index.error):
            break
        if not (converted and index.pending and not index.active):
            time.sleep(.25)

    flow['stages'] = [dict(stage=name, **value) for name, value in current.items()
                      if value['total'] or name == 'index']
    check()
    # Check actual files and metadata, including edits after an earlier batch.
    docs = chunks.inspect_documents(e, vectors.cache_profile(e, vectors.config(e)))
    indexed = {d['pmid'] for d in docs if d['indexed'] and d['metadataReady']}
    flow['unindexed'] = sorted(set(articles) - indexed, key=int)
    errors = [lane.error for lane in (convert, index) if lane.error]
    if errors:
        flow['error'] = '；'.join(errors)
