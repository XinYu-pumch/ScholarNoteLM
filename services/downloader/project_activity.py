"""Read-only project switcher summaries. Never load evidence or launch workers."""
import json
import re
import sqlite3

import managed_sqlite
import storage

ACTIVE = ('queued', 'running', 'stopping')


def read(path):
    if path.is_symlink() or not path.is_file():
        return {}
    return json.loads(path.read_bytes())


def count(path, sql, params=()):
    if path.is_symlink() or not path.is_file():
        return 0
    with managed_sqlite.connect(path.as_uri()+'?mode=ro', uri=True, timeout=.15) as db:
        return db.execute(sql, params).fetchone()[0]


def activity(e, project):
    base = storage.project_dir(e.ROOT, project)
    if not base.is_dir():
        raise ValueError('项目目录不可用')
    meta, qa, reader, reviews = (base/name for name in ('metadata', 'qa', 'reader', 'review'))
    if any(p.is_symlink() for p in (meta, qa, reader, reviews, qa/'runs', qa/'active')):
        raise ValueError('项目目录不能是符号链接')
    result = {}
    def add(kind, job, receipt=None):
        if job.get('state') not in ACTIVE:
            return
        pid = job.get('pid')
        if not pid and receipt:
            info = read(receipt)
            if info.get('id', job.get('id')) == job.get('id'):
                pid = info.get('pid')
        if pid and not e.process_alive(pid):
            return
        result[kind] = result.get(kind, 0) + 1

    flow = read(meta/'library-job.json')
    add('clear' if flow.get('mode') == 'clear' else 'update', flow)
    add('zotero', read(meta/'zotero-job.json'))
    # A coordinated run counts as one task, even with three simultaneous stages.
    if 'update' not in result:
        for name in ('markdown', 'vector'):
            add(name, read(meta/(name+'-job.json')), meta/(name+'-process.json'))
        db = meta/'downloads.sqlite3'
        result['download'] = count(db, "SELECT count(*) FROM batches WHERE project=? AND state IN ('queued','running')", (project,))
        result['paused'] = count(db, "SELECT count(*) FROM batches WHERE project=? AND state='paused'", (project,))
    for path in reviews.iterdir() if reviews.is_dir() else []:
        if path.is_symlink() or not (path/'review.json').is_file():
            continue
        add('outline', read(path/'outline-state.json'))
        job = read(path/'writing-job.json')
        add('prepare' if job.get('mode')=='prepare' else 'writing', job)
    ids = {read(p).get('id') for p in [qa/'active.json', *(qa/'active').glob('*.json')]}
    for rid in ids:
        if isinstance(rid, str) and re.fullmatch('[0-9a-f]{32}', rid):
            path = qa/'runs'/rid
            if not path.is_symlink():
                add('qa', read(path/'job.json'), path/'process.json')
    result['reader'] = count(reader/'reader.sqlite3',
        "SELECT count(*) FROM threads WHERE json_extract(data,'$.state') IN ('running','queued','stopping')")
    return {key: value for key, value in result.items() if value}


def summary(e, projects):
    if not isinstance(projects, list):
        raise ValueError('项目列表无效')
    result = {}
    for project in dict.fromkeys(projects):
        try:
            result[project] = activity(e, project)
        except (OSError, ValueError, TypeError, sqlite3.Error):
            # A removed drive or a locked project must not mask other projects.
            result[project] = None
    return result
