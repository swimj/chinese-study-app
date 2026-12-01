"""Offline release regression checks. Run with python3 tools/test_catalog_release.py."""
import hashlib
import sqlite3
import tempfile
import unittest
from pathlib import Path

from build_release import (CATALOG_SCHEMA, LOOKUP, connect_new, map_coverage,
                           payloads, readonly, seed_ids, stable_json, verified_lex)
from catalog_identity import assign, claims, conflicting_readings, draft_rows, interpret, reconcile, seed_claims
from catalog_shards import EARLY, JOBS, assemble, jsonl, line, read_json


class ReleaseChecks(unittest.TestCase):
    def test_frozen_inputs_ignore_outside_cut_and_choose_retried_attempt(self):
        cut = {r[0] for r in verified_lex()}
        outside = {r['form'] for p in EARLY.glob('*/draft/generation.jsonl')
                   for r in jsonl(p.parents[1]/'requests.jsonl')} - cut
        self.assertEqual(len(outside),1020)
        shard = 'A-0002'
        receipt = read_json(JOBS/'reviews'/shard/'accepted.json')
        self.assertEqual(receipt['attempt'],2)
        _,_,rows = assemble(shard,2)
        self.assertEqual(receipt['outputSha256'], hashlib.sha256(''.join(map(line,rows)).encode()).hexdigest())
        _,_,rejected = assemble(shard,1)
        self.assertNotEqual(rows,rejected)
        row = next(r for r in rows if r['form']=='炎')
        self.assertTrue(row['held'])
        self.assertTrue(all(r['form'] in cut for r in rows))

    def test_seeds_resolve_by_id_including_unpublished_idiom(self):
        seed = seed_claims()
        approved = []
        for group in {tuple(sorted(w['forms'])) for w in seed}:
            rows = claims(group,{},seed)
            result,holds = interpret(';'.join(str(i+1) for i in range(len(rows))),group,rows)
            self.assertFalse(holds)
            approved.extend(result)
        selected = {r[0] for r in verified_lex()}
        words,allocations,edges,high = assign(approved,seed,selected)
        self.assertEqual(high,{'word':0,'sense':0})
        previous = seed_ids(seed)
        self.assertEqual(len(allocations),23)
        current = {(r['entity'],r['new'][0]['id']):r['new'][0]['rev'] for r in edges}
        map_coverage(edges,previous,current,'seed','v1')
        self.assertEqual(current.keys(),previous.keys())
        self.assertIn('clever',{s['senseId'] for w in words for s in w['senses']})
        self.assertTrue(all(not (set(s['forms']) & selected) for w in words for s in w['senses'] if s['senseId']=='clever'))
        reverse_words,reverse_allocations,reverse_edges,_ = assign(list(reversed(approved)),seed,selected)
        self.assertEqual((words,allocations,edges),(reverse_words,reverse_allocations,reverse_edges))

    def test_distinct_readings_survive_a_broader_script_counterpart(self):
        # The traditional raw entry groups both independent and unstressed complement uses.
        forms = draft_rows()
        group = ['进去','進去']
        rows = claims(group,forms,[])
        clusters,held,owners = reconcile('1+3;2+4;5@*;6@*/1+6;2+5',group,rows)
        self.assertTrue(conflicting_readings(clusters))
        self.assertEqual(held,[])
        words,_,_,_ = assign(clusters,[],set(group),owners)
        by_reading={w['pinyin']:w for w in words}
        self.assertEqual(set(by_reading),{'jìnqù','jìnqu'})
        self.assertEqual(len(by_reading['jìnqù']['senses']),2)
        self.assertEqual(len(by_reading['jìnqu']['senses']),2)
        reversed_words,_,_,_=assign(list(reversed(clusters)),[],set(group),owners)
        self.assertEqual(reversed_words,words)

    def test_peer_can_correct_a_previously_kept_cache_row(self):
        attempts=[]
        for attempt in (1,2):
            _,_,rows=assemble('A-0928',attempt)
            attempts.append(next(r for r in rows if r['form']=='佔'))
        original,corrected=attempts
        self.assertEqual(original['earlyDraft'],corrected['earlyDraft'])
        self.assertEqual(corrected['earlyDisposition'],'regenerated')
        self.assertNotEqual(original['entries'],corrected['entries'])
        self.assertNotIn('earlyDisposition',original)

    def test_restricted_forms_empty_menu_and_index(self):
        words = [dict(wordId='fixture-word',rev=1,pinyin='hòu',forms=['后','後'],senses=[
            dict(senseId='after',rev=1,label='after',forms=['后','後']),
            dict(senseId='queen',rev=1,label='queen',forms=['后'])])]
        menus = [dict(form='后',senseIds=['queen','after']),dict(form='後',senseIds=['after']),
                 dict(form='每個',senseIds=[],reasonCategory='open-construction',reason=['Open classifier phrase'])]
        word_rows,sense_rows,form_rows,expected = payloads(words,menus,{'后','後','每個'})
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)/'fixture.sqlite'
            conn = connect_new(path,CATALOG_SCHEMA,'fixture')
            with conn:
                conn.executemany('INSERT INTO words VALUES(?,?,?)',word_rows)
                conn.executemany('INSERT INTO senses VALUES(?,?,?,?,?)',sense_rows)
                conn.executemany('INSERT INTO form_senses VALUES(?,?,?)',form_rows)
            conn.close()
            db = readonly(path)
            try:
                for form,source in expected.items():
                    self.assertEqual(db.execute(LOOKUP,(form,)).fetchall(),source)
                self.assertEqual(db.execute(LOOKUP,('後',)).fetchone()[3],'after')
                self.assertEqual(db.execute(LOOKUP,('每個',)).fetchall(),[])
                plan = db.execute('EXPLAIN QUERY PLAN '+LOOKUP,('后',)).fetchall()
                self.assertTrue(any('SEARCH f USING PRIMARY KEY (form=?)' in r[3] for r in plan))
                with self.assertRaises(sqlite3.OperationalError):
                    db.execute("DELETE FROM senses")
            finally:
                db.close()
        menus[1]['senseIds'].append('queen')
        with self.assertRaises(ValueError):
            payloads(words,menus,{'后','後','每個'})

    def test_consecutive_map_and_frozen_options(self):
        def version(ident,rev=1):
            return dict(id=ident,rev=rev)
        def edge(op,old,new):
            return dict(fromRelease='r1',toRelease='r2',entity='sense',op=op,old=old,new=new,
                        reason='fixture adjudication',evidenceRef='fixture-source')
        old = ['reword','unaffected','split','merge1','merge2','retire','replace']
        new = ['unaffected','reword','s1','s2','m','replacement','addition']
        changes = [edge('keep',[version('unaffected')],[version('unaffected')]),
                   edge('keep',[version('reword')],[version('reword',2)]),
                   edge('split',[version('split')],[version('s1'),version('s2')]),
                   edge('merge',[version('merge1'),version('merge2')],[version('m')]),
                   edge('retire',[version('retire')],[]),
                   edge('replace',[version('replace')],[version('replacement')]),
                   edge('add',[],[version('addition')])]
        previous = {('sense',k):1 for k in old}
        current = {('sense',k):2 if k=='reword' else 1 for k in new}
        map_coverage(changes,previous,current,'r1','r2')
        archives = {}
        for menu in (old,new):
            digest = hashlib.sha256(stable_json(menu).encode()).hexdigest()
            archives[digest] = menu
        receipt = dict(base=next(iter(archives)),menu=[version(k) for k in old],selected=2)
        original = receipt['menu'][receipt['selected']]
        self.assertEqual(archives[receipt['base']][receipt['selected']],original['id'])
        self.assertEqual(original,version('split'))
        self.assertNotIn(original['id'],new)
        self.assertNotIn('retire',new)
        for invalid in [changes[:-1],changes+[changes[0]],changes[:-1]+[edge('add',[],[version('retire')])]]:
            with self.assertRaises(ValueError):
                map_coverage(invalid,previous,current,'r1','r2')


if __name__=='__main__':
    unittest.main()
