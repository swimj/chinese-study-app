"""Reproduce the first installed partial catalog from the frozen 5b90803 source tree."""
import argparse
import re
import tempfile
from collections import Counter, defaultdict
from contextlib import closing
from pathlib import Path

import build_release as build
import catalog_identity as identity
from catalog_shards import (BRIEF, CUT, JOBS, MANIFEST, ROOT, SHA_CUT, check, digest, line, pretty,
                            read_json, sha)

RELEASE = 'v1-partial-5b90803'
SOURCE_REVISION = '5b90803e5d077da2e21e970ee13dddd01adac5b2'
BUNDLE = Path('releases') / RELEASE
# Bind this immutable ID even when invoked in a later checkout with additional drafts.
FROZEN_SOURCE = '63ac3b818989108b53097984bfc494dc380c5544b19362d6bcb1fbaa61b36635'
FROZEN_BINARIES = {
    'catalog.sqlite': '553ef95209a7b4686aa47790560923fcba1305af60400a37c74aeafb32f355ed',
    'lex.sqlite': 'c060b8628ac906723121b1ee68ddddcbc3a117d89f1eee491d924915bbcb8df2',
}


def catalog_inputs():
    batches = build.accepted_batches(partial=True)
    forms, seed, cut, ready = identity.context()
    editorial = identity.decision_files()
    approved, owners, resolved, holds = [], {}, set(), {}
    for first, group in sorted(ready.items()):
        claims = identity.claims(group, forms, seed)
        if identity.needs_review(group, claims):
            decision = editorial.get(first)
            if not decision or decision['group'] != group or decision['claimsSha256'] != identity.fingerprint(group, claims):
                continue
            spec = decision['clusters']
        else:
            spec = identity.proposal(group, claims)
        clusters, held, reading_owners = identity.reconcile(spec, group, claims)
        if not reading_owners and identity.conflicting_readings(clusters):
            continue
        approved.extend(clusters)
        owners.update(reading_owners)
        for form in set(group) & cut:
            resolved.add(form)
            if held:
                holds[form] = 'alias-uncertainty'
            elif forms[form]['held']:
                holds[form] = identity.hold_category(forms[form]['held'])
            else:
                # An explicit editorial spelling restriction can leave an empty menu.
                holds[form] = 'alias-uncertainty'

    # A missing or stale group must not take the seed payload out of the archive.
    included = {r['ref'] for rows, _ in approved for r in rows if r['source'] == 'seed'}
    for word in seed:
        for row in identity.claims(word['forms'], {}, [word]):
            if row['ref'] not in included:
                approved.append(([row], row['forms']))
    words, _, _, high_water = identity.assign(approved, seed, cut, owners)
    return batches, forms, seed, cut, resolved, holds, words, high_water


def freeze_ids(seed, words):
    prior = build.seed_ids(seed)
    current, allocations, edges = {}, [], []
    for word in words:
        for kind, card, key in [('word', word, 'wordId'), *(('sense', s, 'senseId') for s in word['senses'])]:
            original = card[key]
            kept = (kind, original) in prior
            ident = original if kept else RELEASE + '/' + original
            card[key] = ident
            current[kind, ident] = card['rev']
            source = str(BUNDLE / 'words.jsonl') + '#' + ident
            allocations.append(dict(entity=kind, id=ident, firstRelease='seed' if kept else RELEASE,
                                    firstPayloadRef=('releases/seed/catalog.json#' + ident if kept else source)))
            edges.append(dict(fromRelease='seed', toRelease=RELEASE, entity=kind, op='keep' if kept else 'add',
                              old=[dict(id=ident, rev=1)] if kept else [], new=[dict(id=ident, rev=card['rev'])],
                              reason='Retain archived identity' if kept else 'New identity in the partial release',
                              evidenceRef=source))
    build.map_coverage(edges, prior, current, 'seed', RELEASE)
    return allocations, edges


def menus_for(forms, seed, cut, resolved, holds, words):
    prior = defaultdict(list)
    for word in seed:
        for form in word['forms']:
            prior[form].extend(s['senseId'] for s in word['senses'])
    candidates = defaultdict(list)
    for word in words:
        for sense in word['senses']:
            for form in set(sense['forms']) & cut:
                candidates[form].append(sense)
    menus = []
    for form in sorted(cut):
        def order(s):
            if s['senseId'] in prior[form]:
                return 0, prior[form].index(s['senseId'])
            key = forms[form]['key']
            local = [ref for ref in s['provenance'] if ref.startswith(key + '.')]
            if local:
                return 1, tuple(map(int, re.findall(r'\d+', local[0]))), s['senseId']
            return 2, tuple(map(int, re.findall(r'\d+', s['provenance'][0]))), s['editorialOrder'], s['senseId']
        ids = [s['senseId'] for s in sorted(candidates[form], key=order)]
        check(ids[:len(prior[form])] == prior[form], 'Seed menu order: ' + form)
        menu = dict(form=form, senseIds=ids)
        if not ids:
            category = holds[form] if form in resolved else 'outside-partial-catalog'
            menu.update(reasonCategory=category, reason=category)
        menus.append(menu)
    return menus


def write_jsonl(path, records):
    path.write_text(''.join(line(row) for row in records), encoding='utf-8')


def open_partial(path, schema, source, **extra):
    db = build.connect_new(path, schema, source, **extra)
    db.execute("UPDATE metadata SET value=? WHERE key='releaseId'", (RELEASE,))
    return db


def compile_bundle(folder):
    folder.mkdir()  # Refuse an existing release.
    registry = folder / 'registry'
    registry.mkdir()
    rows = build.verified_lex()
    batches, forms, seed, cut, resolved, holds, words, high_water = catalog_inputs()
    check(cut == {r[0] for r in rows}, 'Lex cut mismatch')
    allocations, transitions = freeze_ids(seed, words)
    menus = menus_for(forms, seed, cut, resolved, holds, words)
    word_rows, sense_rows, form_rows, expected = build.payloads(words, menus, cut)
    check(all(expected[form] for form in ('回答', '学会', '學會')), 'Missing control menu')
    write_jsonl(folder / 'words.jsonl', words)
    write_jsonl(registry / 'allocations.jsonl', allocations)
    write_jsonl(registry / 'seed-to-partial.jsonl', transitions)
    state = dict(releaseId=RELEASE, parent='seed', parentPayloadSha256=digest(build.SEED_PATH),
                 highWater=high_water, allocationsSha256=digest(registry / 'allocations.jsonl'),
                 transitionSha256=digest(registry / 'seed-to-partial.jsonl'))
    (registry / 'state.json').write_bytes(pretty(state))

    pinned = [build.LEX, build.SEED_PATH, build.SEED_MANIFEST, identity.EXAMPLES, BRIEF, MANIFEST,
              ROOT / 'sources/headwords.tsv', ROOT / 'lex/candidates/manifest.json']
    sources = {str(p.relative_to(ROOT)): digest(p) for p in pinned}
    for p in [folder / 'words.jsonl', *sorted(registry.iterdir())]:
        sources[str(BUNDLE / p.relative_to(folder))] = digest(p)
    audit = [build.audit_tree(JOBS), build.audit_tree(ROOT / 'shards/catalog/early')]
    catalog_digest = sha(build.stable_json(dict(batches=batches, sources=sources, audit=audit)).encode())
    check(catalog_digest == FROZEN_SOURCE, 'Partial catalog requires its frozen inputs from ' + SOURCE_REVISION)
    maximum = max(len(row[0]) for row in rows)
    with closing(open_partial(folder / 'lex.sqlite', build.LEX_SCHEMA, digest(build.LEX), maximumLength=str(maximum))) as db:
        with db:
            db.executemany('INSERT INTO forms VALUES(?,?,?,?,?)', rows)
    with closing(open_partial(folder / 'catalog.sqlite', build.CATALOG_SCHEMA, catalog_digest)) as db:
        with db:
            db.executemany('INSERT INTO words VALUES(?,?,?)', word_rows)
            db.executemany('INSERT INTO senses VALUES(?,?,?,?,?)', sense_rows)
            db.executemany('INSERT INTO form_senses VALUES(?,?,?)', form_rows)
    with closing(build.readonly(folder / 'lex.sqlite')) as db:
        check(db.execute('SELECT * FROM forms ORDER BY form').fetchall() == rows, 'Compiled lex rows')
    with closing(build.readonly(folder / 'catalog.sqlite')) as db:
        for form, menu in expected.items():
            check(db.execute(build.LOOKUP, (form,)).fetchall() == menu, 'Compiled menu: ' + form)
        for table, order, data in [('words', 'wordId', word_rows), ('senses', 'senseId', sense_rows),
                                   ('form_senses', 'form, menuOrder', form_rows)]:
            check(db.execute(f'SELECT * FROM {table} ORDER BY {order}').fetchall() == data, 'Compiled rows: ' + table)

    def pin(path):
        return dict(path=str(BUNDLE / path.relative_to(folder)), sha256=digest(path))
    binaries = {p.name: dict(bytes=p.stat().st_size, sha256=digest(p)) for p in sorted(folder.glob('*.sqlite'))}
    check({name: pin['sha256'] for name, pin in binaries.items()} == FROZEN_BINARIES, 'Frozen SQLite bytes differ')
    seed_manifest = read_json(build.SEED_MANIFEST)
    check(seed_manifest['sha256'] == digest(build.SEED_PATH), 'Archived seed digest')
    empty = Counter(m['reasonCategory'] for m in menus if not m['senseIds'])
    manifest = dict(releaseId=RELEASE, sourceRevision=SOURCE_REVISION,
                    parent=dict(releaseId='seed', source=str(build.SEED_PATH.relative_to(ROOT)), sha256=seed_manifest['sha256'],
                                catalogDigest=seed_manifest['catalogDigest'], manifest=str(build.SEED_MANIFEST.relative_to(ROOT)),
                                manifestSha256=digest(build.SEED_MANIFEST)),
                    schemaVersion=1, builder=dict(version=1, sqlite=build.SQLITE, pageSize=4096,
                        sources={p.name: digest(p) for p in [Path(__file__), ROOT / 'tools/build_release.py',
                                                             ROOT / 'tools/catalog_identity.py', ROOT / 'tools/catalog_shards.py']}),
                    lexCut=dict(path=str(CUT.relative_to(ROOT)), sha256=SHA_CUT, forms=len(cut), maximumLength=maximum),
                    partial=dict(acceptedShards=len(batches), acceptedDraftForms=len(forms), resolvedGroupForms=len(resolved),
                                 idNamespace=RELEASE + '/'),
                    acceptedBatches=batches, sources=sources, catalogSourceSha256=catalog_digest, audit=audit,
                    idMap=pin(registry / 'state.json'), transitionMap=pin(registry / 'seed-to-partial.jsonl'),
                    credits=dict(path='sources/NOTICE.md', sha256=digest(ROOT / 'sources/NOTICE.md'), terms='CC BY-SA 4.0'),
                    counts=dict(forms=len(cut), withSenses=len(cut)-sum(empty.values()), withoutSenses=sum(empty.values()),
                                withoutSensesByReason=dict(sorted(empty.items())), words=len(words), senses=len(sense_rows),
                                formSenses=len(form_rows)), binaries=binaries)
    (folder / 'manifest.json').write_bytes(pretty(manifest))
    return manifest


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('command', choices=['build', 'verify'])
    parser.add_argument('folder', type=Path)
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(dir=args.folder.parent) as temp:
        fresh = Path(temp) / RELEASE
        manifest = compile_bundle(fresh)
        if args.command == 'verify':
            for path in fresh.rglob('*'):
                if path.is_file():
                    check(digest(path) == digest(args.folder / path.relative_to(fresh)), 'Rebuild mismatch: ' + path.name)
        else:
            check(not args.folder.exists(), 'Expected a fresh output directory')
            fresh.rename(args.folder)
        print(RELEASE, manifest['counts'], manifest['binaries'])


if __name__ == '__main__':
    main()
