"""Compile and verify the Mandarin Journal's immutable first language-asset bundle."""
import argparse
import json
import re
import sqlite3
import tempfile
from collections import Counter, defaultdict
from pathlib import Path

from catalog_shards import (AUTHOR_ROSTER, BRIEF, CUT, JOBS, MANIFEST, ROOT, SHA_CUT, assemble, author_profile, check, digest, line, sample,
                            jsonl, pretty, read_json, save, sha, tsv)

RELEASE = 'v1'
PARENT = 'seed'
SQLITE = '3.54.0'
SEED_PATH = ROOT / 'releases/seed/catalog.json'
SEED_MANIFEST = SEED_PATH.with_name('manifest.json')
SOURCE_REVISION = ROOT/'releases/v1/source-revision.txt'
LEX = ROOT / 'lex/forms.tsv'
WORDS = ROOT / 'catalog/A/words.jsonl'
MENUS = ROOT / 'catalog/A/menus.jsonl'
ALLOCATIONS = ROOT / 'registry/allocations.jsonl'
TRANSITIONS = ROOT / 'registry/transitions/seed-to-v1.jsonl'
STATE = ROOT / 'registry/v1.json'
LEX_SCHEMA = """
CREATE TABLE forms(
    form TEXT PRIMARY KEY COLLATE BINARY, band TEXT NOT NULL, priority TEXT NOT NULL,
    rank INTEGER NOT NULL UNIQUE, sourceKey TEXT NOT NULL
) WITHOUT ROWID;
"""
CATALOG_SCHEMA = """
CREATE TABLE words(wordId TEXT PRIMARY KEY, rev INTEGER NOT NULL CHECK(rev >= 1), pinyin TEXT NOT NULL) WITHOUT ROWID;
CREATE TABLE senses(
    senseId TEXT PRIMARY KEY, wordId TEXT NOT NULL REFERENCES words(wordId),
    rev INTEGER NOT NULL CHECK(rev >= 1), label TEXT NOT NULL, notesJson TEXT NOT NULL
) WITHOUT ROWID;
CREATE INDEX senses_by_word ON senses(wordId);
CREATE TABLE form_senses(
    form TEXT COLLATE BINARY NOT NULL, menuOrder INTEGER NOT NULL CHECK(menuOrder >= 0),
    senseId TEXT NOT NULL REFERENCES senses(senseId),
    PRIMARY KEY(form,menuOrder), UNIQUE(form,senseId)
) WITHOUT ROWID;
"""
LOOKUP = """SELECT w.wordId, w.rev, w.pinyin, s.senseId, s.rev, s.label, s.notesJson
FROM form_senses f JOIN senses s ON s.senseId=f.senseId JOIN words w ON w.wordId=s.wordId
WHERE f.form=? COLLATE BINARY ORDER BY f.menuOrder"""


def stable_json(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':'))


def audit_tree(path):
    """Pin audit evidence separately from the ordered payload used by SQLite."""
    files = sorted((p for p in path.rglob('*') if p.is_file()),
                   key=lambda p:p.relative_to(path).as_posix().encode())
    records = ''.join(f'{digest(p)}\t{p.relative_to(path).as_posix()}\n' for p in files)
    return dict(path=str(path.relative_to(ROOT)),files=len(files),sha256=sha(records.encode()),
                encoding='SHA-256<TAB>relative UTF-8 path<LF>, sorted by path bytes')


def metadata(db, source, extra):
    values = dict(schemaVersion='1', releaseId=RELEASE, sourceSha256=source, **extra)
    db.execute('CREATE TABLE metadata(key TEXT PRIMARY KEY,value TEXT NOT NULL) WITHOUT ROWID')
    db.executemany('INSERT INTO metadata VALUES(?,?)', sorted(values.items()))


def connect_new(path, schema, source, **extra):
    check(sqlite3.sqlite_version == SQLITE, f'Builder requires SQLite {SQLITE}, found {sqlite3.sqlite_version}')
    check(not path.exists(), f'Expected a fresh output file: {path}')
    db = sqlite3.connect(path)
    db.executescript('PRAGMA page_size=4096; PRAGMA encoding="UTF-8"; PRAGMA auto_vacuum=NONE;'
                     'PRAGMA foreign_keys=ON; PRAGMA journal_mode=DELETE; PRAGMA user_version=1;')
    db.executescript(schema)
    metadata(db, source, extra)
    return db


def verified_lex():
    rows = tsv(LEX)
    fields = ('form','band','priority','rank','sourceKey')
    wanted = sorted(tsv(CUT), key=lambda r: r['form'].encode())
    check(digest(CUT) == SHA_CUT and len(rows) == 30000 and
          [[r[k] for k in fields] for r in rows] == [[r[k] for k in fields] for r in wanted],
          'Published lex source must equal every selected form, rank and provenance')
    return [(r['form'],r['band'],r['priority'],int(r['rank']),r['sourceKey']) for r in rows]


def build_lex(path, rows):
    db = connect_new(path, LEX_SCHEMA, digest(LEX), maximumLength=str(max(len(r[0]) for r in rows)))
    try:
        with db:
            db.executemany('INSERT INTO forms VALUES (?,?,?,?,?)', rows)
    finally:
        db.close()


def map_coverage(transitions, previous, current, parent, release):
    """Validate every edge and its cardinality independently of article wording."""
    shapes = dict(keep=(1,1), replace=(1,1), split=(1,2), merge=(2,1), retire=(1,0), add=(0,1))
    seen = [set(),set()]
    for edge in transitions:
        op = edge['op']
        entity = edge['entity']
        check(op in shapes and entity in ('word','sense') and edge['fromRelease'] == parent and
              edge['toRelease'] == release and edge['reason'] and edge['evidenceRef'], edge)
        for index, (side, expected) in enumerate(zip(('old','new'), shapes[op])):
            refs = edge[side]
            check(len(refs) >= 2 if expected == 2 else len(refs) == expected, edge)
            for ref in refs:
                target = entity, ref['id'], ref['rev']
                check(type(ref['rev']) is int and ref['rev'] > 0 and target not in seen[index], edge)
                seen[index].add(target)
        if op == 'keep':
            old, new = edge['old'][0], edge['new'][0]
            check(old['id'] == new['id'] and new['rev'] in (old['rev'],old['rev']+1), edge)
        else:
            check(all((entity, r['id']) not in previous and r['rev'] == 1 for r in edge['new']), edge)
    check(seen[0] == {(e,i,r) for (e,i),r in previous.items()} and
          seen[1] == {(e,i,r) for (e,i),r in current.items()}, 'Incomplete identity transition coverage')


def seed_ids(seed):
    return {(entity, item[field]): 1 for word in seed for entity, field, group in
            [('word','wordId',[word]), ('sense','senseId',word['senses'])] for item in group}


def verify_attempt_queue(accepted):
    """Check every unaccepted submission, including interrupted retries and withdrawals."""
    jobs = {r['id']:r for r in read_json(MANIFEST)['shards']}
    submissions = defaultdict(set)
    for path in (JOBS/'submissions').glob('*/*.tsv'):
        match = re.fullmatch(r'(A-[0-9]{4})\.([1-9][0-9]*)\.tsv',path.name)
        check(match is not None and match[1] in jobs, 'Unexpected submission: '+str(path))
        shard, attempt = match[1], int(match[2])
        check(attempt not in submissions[shard], 'Duplicate submission owner: '+path.name)
        submissions[shard].add(attempt)
    check({p.stem for p in (ROOT/'catalog/A/drafts').glob('*.jsonl')}==set(accepted),
          'A draft must have exactly one accepted receipt')
    for folder in (JOBS/'reviews').iterdir():
        check(folder.name in submissions, 'Receipt without a submitted shard: '+str(folder))
    for shard, attempts in submissions.items():
        folder = JOBS/'reviews'/shard
        rejected = sorted(int(p.stem.removeprefix('rejected-')) for p in folder.glob('rejected-*.json'))
        next_attempt = len(rejected)+1
        check(rejected==list(range(1,next_attempt)) and set(rejected)<=attempts<=set(range(1,next_attempt+1)),
              shard+' attempt sequence')
        if shard in accepted:
            check(read_json(folder/'accepted.json')['attempt']==next_attempt, shard+' accepted attempt sequence')
        for attempt in sorted(attempts):
            if shard in accepted and attempt==next_attempt:
                continue  # accepted_batches already replayed the current receipt.
            submission, job, rows = assemble(shard,attempt)
            if attempt==next_attempt:
                continue  # Ready for a peer. Assembly validates every requested key and row.
            receipt = read_json(folder/f'rejected-{attempt}.json')
            writer, model, reasoning = author_profile(submission.parent.name)
            check(receipt['status']=='reject' and receipt['shard']==shard and receipt['attempt']==attempt and
                  receipt['agent']==submission.parent.name and (receipt['model'],receipt['reasoning'])==(model,reasoning) and
                  receipt['reviewer'] and receipt['reviewer'] not in (writer,receipt['agent']) and receipt['disposition'] and
                  receipt['inputSha256']==job['inputSha256'] and receipt['promptSha256']==digest(BRIEF) and
                  receipt['submission']==str(submission.relative_to(ROOT)) and receipt['submissionSha256']==digest(submission) and
                  receipt['outputSha256']==sha(''.join(map(line,rows)).encode()) and
                  receipt['sampleKeys']==[r['key'] for r in sample(shard,attempt,rows)], shard+' rejected attempt replay')
            if 'previousAcceptanceSha256' in receipt:
                archive = folder/'withdrawn'/str(attempt)
                check(digest(archive/'accepted.json')==receipt['previousAcceptanceSha256'] and
                      digest(archive/'generation.jsonl')==receipt['outputSha256'], shard+' withdrawn acceptance')


def accepted_batches(reverse=False, *, partial=False):
    manifest = read_json(MANIFEST)
    check(manifest['cutSha256'] == SHA_CUT and manifest['promptSha256'] == digest(BRIEF), 'Input manifest')
    shards = manifest['shards']
    expected = [s['id'] for s in shards]
    check(len(expected) == len(set(expected)) == 938, 'Release requires all 938 canonical shards')
    accepted = {p.parent.name for p in (JOBS/'reviews').glob('*/accepted.json')}
    check(accepted <= set(expected), 'Receipt outside frozen queue')
    if partial:
        shards = [s for s in shards if s['id'] in accepted]
    else:
        check(accepted == set(expected), 'Incomplete accepted receipts')
        check({p.stem for p in (ROOT/'catalog/A/drafts').glob('*.jsonl')} == accepted, 'Draft shard membership')
    batches = {}
    for s in (reversed(shards) if reverse else shards):
        shard = s['id']
        receipt = read_json(JOBS/'reviews'/shard/'accepted.json')
        draft = ROOT/'catalog/A/drafts'/(shard+'.jsonl')
        check(receipt['status'] == 'accept' and receipt['shard'] == shard and
              receipt['inputSha256'] == s['inputSha256'] == digest(JOBS/'inputs'/(shard+'.tsv')) and
              receipt['outputSha256'] == digest(draft) and receipt['promptSha256'] == digest(BRIEF), shard)
        attempt = receipt['attempt']
        submission, _, rows = assemble(shard, attempt)
        author = submission.parent.name
        writer, model, reasoning = author_profile(author)
        check(receipt['agent']==author and receipt['reviewer']!=writer and
              (receipt['model'],receipt['reasoning'])==(model,reasoning) and
              str(submission.relative_to(ROOT)) == receipt['submission'] and
              digest(submission) == receipt['submissionSha256'] and
              sha(''.join(map(line,rows)).encode()) == receipt['outputSha256'] and
              [r['key'] for r in sample(shard,attempt,rows)] == receipt['sampleKeys'] and
              receipt['reviewer'] and receipt['reviewer'] != receipt['agent'], shard+' replay')
        for i in range(1,attempt):
            reject = read_json(JOBS/'reviews'/shard/f'rejected-{i}.json')
            old_submission, _, old_rows = assemble(shard, i)
            check(reject['status']=='reject' and reject['attempt']==i and reject['disposition'] and
                  digest(old_submission)==reject['submissionSha256'] and
                  sha(''.join(map(line,old_rows)).encode())==reject['outputSha256'], shard+' prior attempt')
        batches[shard] = receipt['outputSha256']
    return dict(sorted(batches.items()))


def payloads(words, menus, lex):
    word_rows, sense_rows, form_rows = [], [], []
    sense_info, expected_forms, lookup_rows = {}, {}, {}
    for w in sorted(words, key=lambda w:w['wordId']):
        wid = w['wordId']
        word_rows.append((wid,w['rev'],w['pinyin']))
        for s in w['senses']:
            sid = s['senseId']
            notes = stable_json(s.get('notes',[]))
            check(sid not in sense_info, 'Duplicate sense '+sid)
            sense_rows.append((sid,wid,s['rev'],s['label'],notes))
            sense_info[sid] = (wid,w['rev'],w['pinyin'],sid,s['rev'],s['label'],notes)
            expected_forms[sid] = set(s['forms']) & lex
            check(set(s['forms']) <= set(w['forms']), 'Sense form outside reading '+sid)
    check(len({w[0] for w in word_rows}) == len(word_rows), 'Duplicate reading')
    for menu in sorted(menus, key=lambda r:r['form'].encode()):
        form, ids = menu['form'], menu['senseIds']
        check(form not in lookup_rows and len(set(ids)) == len(ids) and
              (ids or (menu.get('reasonCategory') and menu.get('reason'))), form)
        lookup_rows[form] = [sense_info[sid] for sid in ids]
        for pos, sid in enumerate(ids):
            check(form in expected_forms[sid], 'Ineligible form '+form+' for '+sid)
            expected_forms[sid].remove(form)
            form_rows.append((form,pos,sid))
    check(lookup_rows.keys() == lex and not any(expected_forms.values()), 'Form/menu coverage')
    return word_rows, sorted(sense_rows), form_rows, lookup_rows


def identity(words, menu_rows, lex):
    seed = read_json(SEED_PATH)
    previous = seed_ids(seed)
    current = {}
    for w in words:
        current['word',w['wordId']] = w['rev']
        for s in w['senses']:
            current['sense',s['senseId']] = s['rev']
    transitions = jsonl(TRANSITIONS)
    map_coverage(transitions, previous, current, PARENT, RELEASE)
    kept = {(t['entity'],t['old'][0]['id']) for t in transitions if t['op']=='keep'}
    check(len(previous) == 23 and kept == previous.keys(), 'All nine seed readings and 14 seed senses must keep identity')
    registry = jsonl(ALLOCATIONS)
    check(len(registry) == len(current) and {(r['entity'],r['id']) for r in registry} == current.keys(),
          'Registry owners must cover seed and all new IDs once')
    state = read_json(STATE)
    check(state['allocationsSha256'] == digest(ALLOCATIONS) and state['transitionSha256'] == digest(TRANSITIONS),
          'Registry state digest')
    for entity, prefix in [('word','jw-'),('sense','js-')]:
        assigned = {r['id'] for r in registry if r['entity']==entity and (entity,r['id']) not in previous}
        check(assigned == {f'{prefix}{n:06d}' for n in range(1,state['highWater'][entity]+1)}, entity+' high-water mark')
    seed_forms = defaultdict(list)
    old_senses = {s['senseId'] for w in seed for s in w['senses']}
    by_id = {w['wordId']:w for w in words}
    for w in seed:
        new = by_id[w['wordId']]
        check(new['pinyin'] == w['pinyin'], 'Seed reading changed: '+w['wordId'])
        seed_parent = {s['senseId'] for s in new['senses']}
        check(all(s['senseId'] in seed_parent for s in w['senses']), 'Seed sense moved to another reading')
        for form in set(w['forms']) & lex:
            seed_forms[form].extend(s['senseId'] for s in w['senses'])
    for form, expected in seed_forms.items():
        ids = [r[3] for r in menu_rows[form]]
        check(ids[:len(expected)] == expected and [sid for sid in ids if sid in old_senses] == expected,
              'Historical menu order: '+form)


def readonly(path):
    db = sqlite3.connect(path.resolve().as_uri()+'?mode=ro&immutable=1',uri=True)
    check(db.execute('PRAGMA integrity_check').fetchall() == [('ok',)] and
          not db.execute('PRAGMA foreign_key_check').fetchall(), str(path)+' SQLite integrity')
    return db


def verify_lex(path, rows):
    db = readonly(path)
    try:
        check(db.execute('SELECT * FROM forms ORDER BY form').fetchall() == rows, 'Compiled lex membership')
        plan = db.execute('EXPLAIN QUERY PLAN SELECT rank FROM forms WHERE form=? COLLATE BINARY',('回答',)).fetchall()
        check(any('SEARCH forms USING PRIMARY KEY (form=?)' in r[3] for r in plan), 'Missing indexed lex membership')
        check(dict(db.execute('SELECT * FROM metadata')) ==
              dict(schemaVersion='1',releaseId=RELEASE,sourceSha256=digest(LEX),
                   maximumLength=str(max(len(r[0]) for r in rows))), 'Lex metadata')
    finally:
        db.close()


def compile_bundle(target, reverse, source_revision=None):
    check(not target.exists(), f'Expected a new bundle directory: {target}')
    if SOURCE_REVISION.exists():
        pinned_revision = SOURCE_REVISION.read_text().strip()
        check(source_revision in (None, pinned_revision), 'Source revision conflicts with the published pin')
        source_revision = pinned_revision
    check(isinstance(source_revision, str) and re.fullmatch('[a-f0-9]{40}', source_revision),
          'Supply --source-revision with the full source commit when building from the source archive')
    lex_rows = verified_lex()
    lex = {r[0] for r in lex_rows}
    batches = accepted_batches(reverse)
    verify_attempt_queue(batches)
    from catalog_band_review import INPUT as BAND_INPUT, RECEIPT, reviewed_view
    reviewed_view(ROOT)
    words, menus = jsonl(WORDS), jsonl(MENUS)
    payload = payloads(words,menus,lex)
    word_rows, sense_rows, form_rows, expected = payload
    identity(words,expected,lex)
    pinned = [LEX, WORDS, MENUS, MANIFEST, AUTHOR_ROSTER, ALLOCATIONS, STATE, TRANSITIONS, BAND_INPUT, RECEIPT,
              ROOT/'sources/headwords.tsv',ROOT/'registry/seed-examples.tsv',BRIEF]
    pinned.extend([SEED_MANIFEST,SEED_PATH,ROOT/'lex/candidates/manifest.json',ROOT/'shards/lex/manifest.json'])
    pinned.extend(sorted((JOBS/'aliases').glob('*.jsonl')))
    seed_manifest = read_json(SEED_MANIFEST)
    check(seed_manifest['sha256']==digest(SEED_PATH) and
          seed_manifest['catalogDigest']==sha(stable_json(read_json(SEED_PATH)).encode()) and
          (seed_manifest['readingIds'],seed_manifest['senseIds'])==(9,14),'Historical seed archive')
    sources = {str(p.relative_to(ROOT)):digest(p) for p in pinned}
    catalog_digest = sha(stable_json(dict(batches=batches, sources=sources)).encode())
    target.parent.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(dir=target.parent) as tmp:
        folder = Path(tmp)/RELEASE
        folder.mkdir()
        build_lex(folder/'lex.sqlite',lex_rows)
        verify_lex(folder/'lex.sqlite',lex_rows)
        catalog = folder/'catalog.sqlite'
        db = connect_new(catalog,CATALOG_SCHEMA,catalog_digest)
        try:
            with db:
                db.executemany('INSERT INTO words VALUES(?,?,?)',word_rows)
                db.executemany('INSERT INTO senses VALUES(?,?,?,?,?)',sense_rows)
                db.executemany('INSERT INTO form_senses VALUES(?,?,?)',form_rows)
        finally:
            db.close()
        db = readonly(catalog)
        try:
            for table,order,source in [('words','wordId',word_rows),('senses','senseId',sense_rows),
                                       ('form_senses','form,menuOrder',form_rows)]:
                check(db.execute('SELECT * FROM '+table+' ORDER BY '+order).fetchall()==source, 'Compiled row mismatch: '+table)
            for form, source in expected.items():
                check(db.execute(LOOKUP,(form,)).fetchall() == source, 'Compiled menu mismatch: '+form)
            for form in ('回答','学会'):
                check(form in lex and expected[form], 'Missing integration control: '+form)
            check(dict(db.execute('SELECT key,value FROM metadata')) ==
                  dict(schemaVersion='1',releaseId=RELEASE,sourceSha256=catalog_digest), 'Catalog metadata')
            plan = [row[3] for row in db.execute('EXPLAIN QUERY PLAN '+LOOKUP,('回答',))]
            check(any('SEARCH f USING' in detail and 'form=?' in detail for detail in plan) and
                  not any('TEMP B-TREE' in detail for detail in plan), plan)
        finally:
            db.close()
        binaries = {p.name:dict(bytes=p.stat().st_size,sha256=digest(p)) for p in sorted(folder.glob('*.sqlite'))}
        empty_categories = Counter(m['reasonCategory'] for m in menus if not m['senseIds'])
        manifest = dict(releaseId=RELEASE, sourceRevision=source_revision,
                        parent=dict(releaseId=PARENT,source=str(SEED_PATH.relative_to(ROOT)),
                                    sha256=digest(SEED_PATH),catalogDigest=seed_manifest['catalogDigest'],
                                    manifest=str(SEED_MANIFEST.relative_to(ROOT)),manifestSha256=digest(SEED_MANIFEST)),
                        schemaVersion=1,builder=dict(version=1,sqlite=SQLITE,pageSize=4096,
                            sources={p.name:digest(p) for p in [Path(__file__),ROOT/'tools/catalog_identity.py',
                                                                 ROOT/'tools/catalog_shards.py',ROOT/'tools/catalog_band_review.py']}),
                        lexCut=dict(path='lex/candidates/30000.tsv',sha256=SHA_CUT,forms=len(lex),maximumLength=8),
                        acceptedBatches=batches, sources=sources, catalogSourceSha256=catalog_digest,
                        audit=[audit_tree(JOBS),audit_tree(ROOT/'shards/catalog/early')],
                        idMap=dict(path=str(STATE.relative_to(ROOT)),sha256=digest(STATE)),
                        transitionMap=dict(path=str(TRANSITIONS.relative_to(ROOT)),sha256=digest(TRANSITIONS)),
                        credits=dict(path='sources/NOTICE.md',sha256=digest(ROOT/'sources/NOTICE.md'),terms='CC BY-SA 4.0'),
                        counts=dict(forms=len(lex),withSenses=sum(bool(ids) for ids in expected.values()),
                                    withoutSenses=sum(empty_categories.values()),withoutSensesByReason=dict(sorted(empty_categories.items())),
                                    words=len(word_rows),
                                    senses=len(sense_rows),formSenses=len(form_rows)),binaries=binaries)
        (folder/'manifest.json').write_bytes(pretty(manifest))
        folder.rename(target)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('command',choices=['lex','build','verify','verify-partial'])
    p.add_argument('output',type=Path,nargs='?')
    p.add_argument('--reverse',action='store_true')
    p.add_argument('--source-revision',help='Full commit ID when building from a pre-publication source archive')
    args = p.parse_args()
    if args.source_revision and args.command != 'build':
        p.error('--source-revision applies only to build')
    if args.command=='verify-partial':
        from catalog_shards import freeze
        freeze(verify=True)
        batches = accepted_batches(partial=True)
        verify_attempt_queue(batches)
        print(f'{len(batches)} accepted shards verified. Replayed rejected attempts and validated pending submissions.')
        return
    if not args.output:
        p.error('A bundle directory or lex output path is required')
    if args.command == 'lex':
        rows = verified_lex()
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)/'lex.sqlite'
            build_lex(path, rows)
            verify_lex(path, rows)
            save(args.output,path.read_bytes())
        print('Verified',len(rows),'forms;',digest(args.output),args.output)
    elif args.command == 'build':
        compile_bundle(args.output,args.reverse,args.source_revision)
    else:
        from catalog_identity import compile_sources
        from catalog_shards import freeze
        freeze(verify=True)
        with tempfile.TemporaryDirectory() as tmp:
            for reverse in (False,True):
                work = Path(tmp)/str(reverse)
                compile_sources(work, reverse)
                for source in [WORDS, MENUS, ALLOCATIONS, STATE, TRANSITIONS]:
                    check(digest(work/source.relative_to(ROOT)) == digest(source), 'Source merge mismatch: '+str(source))
                folder = work/'bundle'
                compile_bundle(folder,reverse)
                for name in ['lex.sqlite','catalog.sqlite','manifest.json']:
                    check(digest(folder/name) == digest(args.output/name),'Published bytes differ: '+name)
        print('Both independent builds match the published release and all 30,000 source menus.')


if __name__ == '__main__':
    main()
