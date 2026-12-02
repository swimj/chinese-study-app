"""Freeze 16 additional band A menus, collect independent peer findings and verify the release."""
import argparse
from pathlib import Path

from catalog_shards import CUT, JOBS, ROOT, SEED, author_profile, check, jsonl, now, pretty, read_json, save, sha, tsv

BAND = JOBS/'band-sample'
INPUT = BAND/'input.json'
RECEIPT = JOBS/'band-review.json'
FIELDS = ('wrongSense','wrongReading','wrongGloss')
PEER = {'one':'three','two':'one','three':'two','coordinator':'one'}


def peer_label(peer):
    return author_profile(peer)[0] if peer in PEER else peer


def freeze(menus, reviewers=()):
    script = {r['form']:r['script'] for r in tsv(CUT)}
    seen = {key for p in (JOBS/'reviews').glob('*/*.json') for key in read_json(p)['sampleKeys']}
    pool = sorted((m for m in menus if m['sourceKey'] not in seen),
                  key=lambda m:sha((SEED+'/band/A/'+m['form']).encode()))
    selected = []

    def add(rows, count, category):
        taken = {m['form'] for m in selected}
        for m in [r for r in rows if r['form'] not in taken][:count]:
            shard = m['sourceKey'].split('.')[0]
            receipt = read_json(JOBS/'reviews'/shard/'accepted.json')
            author = receipt['agent']
            writer = author_profile(author)[0]
            if reviewers:
                eligible = sorted({p for p in reviewers if peer_label(p) != writer})
                check(eligible, 'No independent band reviewer for '+shard)
                peer = min(eligible, key=lambda p:sha((SEED+'/band-peer/'+m['sourceKey']+'/'+p).encode()))
            else:
                peer = PEER[author] if author in PEER else receipt['reviewer']
            check(peer_label(peer) != writer, 'Band review must be independent')
            selected.append(dict(category=category,form=m['form'],sourceKey=m['sourceKey'],
                                 script=script[m['form']],peer=peer))

    for kind in ('shared','simplified','traditional'):
        add((r for r in pool if script[r['form']]==kind),4,kind)
    add((r for r in pool if not r['senseIds']),2,'empty-menu')
    add(sorted(pool,key=lambda r:-len(r['senseIds'])),16-len(selected),'large-menu')
    check(len(selected)==len({m['form'] for m in selected})==16,'Band sample coverage')
    save(INPUT,pretty(dict(band='A',sampleSeed=SEED,
                           earlierSampleKeysSha256=sha(pretty(sorted(seen))),
                           candidateMenusSha256=sha(pretty(menus)),forms=selected)))


def select(source):
    words = jsonl(source/'catalog/A/words.jsonl')
    menus = {r['form']:r for r in jsonl(source/'catalog/A/menus.jsonl')}
    senses = {s['senseId']:dict(wordId=w['wordId'],pinyin=w['pinyin'],**s) for w in words for s in w['senses']}
    frozen = read_json(INPUT)
    check(frozen['sampleSeed']==SEED and len(frozen['forms'])==16,'Band sample manifest')
    rows = []
    for r in frozen['forms']:
        m = menus[r['form']]
        check(r['sourceKey']==m['sourceKey'], 'Band sample key: '+r['form'])
        rows.append(dict(r,cards=[senses[i] for i in m['senseIds']],reason=m.get('reason',[])))
    return rows


def content_sha(row):
    # Permanent numbers can shift in a pre-release rebuild. Check the approved linguistic payload.
    fields = ('pinyin','label','notes','example','forms','provenance')
    return sha(pretty(dict(row,cards=[{k:c[k] for k in fields} for c in row['cards']])))


def peer_claims(source,peer,verdicts):
    sample = [r for r in select(source) if r['peer']==peer]
    records = tsv(verdicts)
    check([r['form'] for r in sample]==[r['form'] for r in records], 'Provide all assigned forms in displayed order')
    for row,record in zip(sample,records):
        counts={field:int(record[field]) for field in FIELDS}
        check(all(n in (0,1) for n in counts.values()) and record['reason'].strip(), 'Flag errors per sampled spelling')
        fingerprint=content_sha(row)
        path=BAND/'findings'/row['sourceKey']/(fingerprint+'.json')
        finding=dict(form=row['form'],sourceKey=row['sourceKey'],contentSha256=fingerprint,
                     reviewer=peer_label(peer),status='reject' if any(counts.values()) else 'accept',
                     reason=record['reason'],**counts)
        if path.exists():
            previous=read_json(path)
            check(all(previous[k]==v for k,v in finding.items()), 'Conflicting disposition for an unchanged sample')
        else:
            save(path,pretty(dict(finding,reviewedAt=now())))


def accepted_view(source):
    sample=select(source)
    verdicts=[]
    for row in sample:
        fp=content_sha(row)
        record=read_json(BAND/'findings'/row['sourceKey']/(fp+'.json'))
        check(record['status']=='accept' and record['reviewer']==peer_label(row['peer']) and
              record['form']==row['form'] and record['contentSha256']==fp and record['reason'] and
              all(record[field]==0 for field in FIELDS), 'Outstanding band finding for '+row['form'])
        verdicts.append(record)
    return dict(status='accept',band='A',sampleSeed=SEED,sampleSha256=sha(pretty(sample)),verdicts=verdicts)


def reviewed_view(source):
    expected=accepted_view(source)
    check(read_json(RECEIPT)==expected, 'Band A receipt differs from independent peer findings')
    return expected


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('command',choices=['freeze','sample','record','accept','verify'])
    parser.add_argument('--source',type=Path,default=ROOT)
    parser.add_argument('--verdicts',type=Path)
    parser.add_argument('--peer',help='Assigned peer from the frozen band sample')
    parser.add_argument('--reviewers',nargs='+',help='Available independent peers for a new band sample')
    args=parser.parse_args()
    if args.command=='freeze':
        freeze(jsonl(args.source/'catalog/A/menus.jsonl'),args.reviewers or ())
    elif args.command=='sample':
        for row in select(args.source):
            if args.peer and row['peer'] != args.peer:
                continue
            print(row['sourceKey'],row['form'],row['script'],row['category'],row['reason'])
            for card in row['cards']:
                print(' ',card['pinyin'],card['label'],card['example'],card['forms'],card['notes'])
    elif args.command=='record':
        check(args.peer and args.verdicts,'Specify peer and verdicts TSV')
        peer_claims(args.source,args.peer,args.verdicts)
    elif args.command=='accept':
        save(RECEIPT,pretty(accepted_view(args.source)))
    else:
        reviewed_view(args.source)


if __name__=='__main__':
    main()
