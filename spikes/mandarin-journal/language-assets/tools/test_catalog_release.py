"""Offline release regression checks. Run with python3 tools/test_catalog_release.py."""
import hashlib
import json
import shutil
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import catalog_band_review as band
import catalog_shards as shards
import build_release as builder

from build_release import (CATALOG_SCHEMA, LOOKUP, connect_new, map_coverage,
                           payloads, readonly, seed_ids, stable_json, verified_lex)
from catalog_identity import assign, claims, conflicting_readings, draft_rows, interpret, reconcile, seed_claims
from catalog_shards import EARLY, JOBS, assemble, jsonl, line, read_json


class ReleaseChecks(unittest.TestCase):
    def test_partial_checkpoint_rejects_orphan_payload_and_replays_unreviewed_submission(self):
        shard = 'A-0108'
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            jobs = root/'shards/catalog/v1'
            (jobs/'reviews').mkdir(parents=True)
            drafts = root/'catalog/A/drafts'
            drafts.mkdir(parents=True)
            orphan = drafts/(shard+'.jsonl')
            orphan.write_text('{}\n')
            with patch.multiple(builder,ROOT=root,JOBS=jobs):
                with self.assertRaisesRegex(ValueError,'accepted receipt'):
                    builder.verify_attempt_queue({})
                orphan.unlink()
                submission = jobs/'submissions/one'/(shard+'.1.tsv')
                submission.parent.mkdir(parents=True)
                submission.write_text('incomplete')
                with patch.object(builder,'assemble',side_effect=ValueError('invalid pending payload')) as replay:
                    with self.assertRaisesRegex(ValueError,'invalid pending payload'):
                        builder.verify_attempt_queue({})
                    replay.assert_called_once_with(shard,1)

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

    def test_withdraw_a_shard_preserves_evidence_and_can_resume(self):
        shard = 'A-0001'
        receipt = JOBS/'reviews'/shard/'accepted.json'
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            jobs = root/'shards/catalog/v1'
            folder = jobs/'reviews'/shard
            folder.mkdir(parents=True)
            shutil.copy(receipt,folder/'accepted.json')
            draft = root/'catalog/A/drafts'/(shard+'.jsonl')
            draft.parent.mkdir(parents=True)
            shutil.copy(shards.ROOT/'catalog/A/drafts'/draft.name,draft)
            before = draft.read_bytes()
            original = read_json(receipt)
            with patch.multiple(shards,ROOT=root,JOBS=jobs):
                for _ in range(2):
                    shards.withdraw(shard,original['attempt'],shard+'.04 fixture finding','fixture reviewer')
            self.assertFalse(draft.exists())
            self.assertFalse((folder/'accepted.json').exists())
            saved = folder/'withdrawn'/str(original['attempt'])
            self.assertEqual(read_json(saved/'accepted.json'),original)
            self.assertEqual((saved/'generation.jsonl').read_bytes(),before)
            self.assertEqual(read_json(folder/f"rejected-{original['attempt']}.json")['status'],'reject')

    def test_additional_band_sample_retains_failed_peer_finding(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            jobs = root/'jobs'
            catalog = root/'catalog/A'
            catalog.mkdir(parents=True)
            words,menus,cut = [],[],['form\tscript']
            for index,author in enumerate(('one','two','sonnet55-10')):
                shard=f'A-{index+1:04d}'
                folder=jobs/'reviews'/shard
                folder.mkdir(parents=True)
                (folder/'accepted.json').write_text(json.dumps(dict(agent=author,reviewer='peer_east (gpt-6.2-sol)',sampleKeys=[shard+'.01'])))
                for n in range(16):
                    key=f'{shard}.{n+1:02d}'
                    form='fixture-'+key
                    cut.append(form+'\t'+('shared','simplified','traditional')[index])
                    sid=key+'-sense'
                    sense=dict(senseId=sid,rev=1,forms=[form],label='fixture sense',notes=[],
                               example='【'+form+'】',editorialOrder=0,provenance=[key])
                    words.append(dict(wordId=key+'-reading',pinyin='cè',senses=[sense]))
                    menu=dict(form=form,sourceKey=key,senseIds=[sid])
                    if n in (2,7,14):
                        menu.update(senseIds=[],reason=['fixture held'])
                    menus.append(menu)
            cut_file=root/'cut.tsv'
            cut_file.write_text('\n'.join(cut)+'\n')
            words_file=catalog/'words.jsonl'
            words_file.write_text(''.join(map(line,words)))
            (catalog/'menus.jsonl').write_text(''.join(map(line,menus)))
            with patch.multiple(band,JOBS=jobs,BAND=jobs/'band',INPUT=jobs/'band/input.json',
                                RECEIPT=jobs/'band-review.json',CUT=cut_file):
                with patch.object(band,'INPUT',jobs/'other-reviewers.json'):
                    peers = ['one','peer_west (gpt-6.2-sol)']
                    band.freeze(menus,peers)
                    band.freeze(menus,list(reversed(peers)))
                    for row in band.select(root):
                        if row['sourceKey'].startswith('A-0001.'):
                            self.assertEqual(row['peer'],'peer_west (gpt-6.2-sol)')
                band.freeze(menus)
                sample=band.select(root)
                self.assertEqual(len({r['form'] for r in sample}),16)
                self.assertTrue(all(not r['sourceKey'].endswith('.01') for r in sample))
                self.assertEqual({r['script'] for r in sample},{'shared','simplified','traditional'})
                failure=next(r for r in sample if r['cards'])
                verdicts=root/'findings.tsv'
                def review(peer, failed):
                    lines=['form\treason\twrongSense\twrongReading\twrongGloss']
                    for row in sample:
                        if row['peer']==peer:
                            wrong=int(failed and row['form']==failure['form'])
                            lines.append(f"{row['form']}\tfixture inspection\t0\t0\t{wrong}")
                    verdicts.write_text('\n'.join(lines)+'\n')
                    band.peer_claims(root,peer,verdicts)
                self.assertIn('peer_east (gpt-6.2-sol)', {r['peer'] for r in sample})
                for peer in {r['peer'] for r in sample}:
                    review(peer,True)
                with self.assertRaises(ValueError):
                    band.accepted_view(root)
                target=next(w for w in words if w['wordId']==failure['cards'][0]['wordId'])
                target['senses'][0]['label']='corrected fixture sense'
                words_file.write_text(''.join(map(line,words)))
                review(failure['peer'],False)
                band.save(band.RECEIPT,band.pretty(band.accepted_view(root)))
                band.reviewed_view(root)
                retained=(band.BAND/'findings'/failure['sourceKey']).glob('*.json')
                self.assertEqual({read_json(p)['status'] for p in retained},{'accept','reject'})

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
