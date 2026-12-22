import json
import sqlite3
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import project_activity


class ProjectActivityTest(unittest.TestCase):
    def test_no_spurious_projects_and_read_only_grouping(self):
        with tempfile.TemporaryDirectory(dir=Path(__file__).resolve().parents[3]/'tmp') as folder:
            e = SimpleNamespace(ROOT=Path(folder), process_alive=lambda pid: pid == 100)
            base = e.ROOT/'workspace'
            def job(name, **data):
                path = base/name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(json.dumps({'state':'running','pid':100,**data}))
            job('A/metadata/library-job.json', mode='update')
            job('A/metadata/markdown-job.json')
            job('A/review/Test/review.json')
            job('A/review/Test/outline-state.json')
            job('A/review/Test/writing-job.json',pid=101)
            job('B/metadata/vector-job.json')
            rid='a'*32
            job('B/qa/active/thread.json',id=rid)
            job('B/qa/runs/'+rid+'/job.json')
            with sqlite3.connect(base/'B/metadata/downloads.sqlite3') as db:
                db.execute('CREATE TABLE batches(project, state)')
                db.execute("INSERT INTO batches VALUES('B', 'paused')")
            db.close()
            self.assertEqual(project_activity.summary(e, ['A','B','Gone']), {
                'A':{'update':1,'outline':1}, 'B':{'qa':1,'vector':1,'paused':1}, 'Gone':None})
            self.assertFalse((base/'Gone').exists())
            self.assertFalse((base/'A/metadata/downloads.sqlite3').exists())
