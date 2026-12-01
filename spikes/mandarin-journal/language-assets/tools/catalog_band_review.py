"""Select the 16 additional band A menus for independent linguistic inspection."""
import argparse
import json
from collections import Counter

from catalog_shards import CUT, JOBS, ROOT, SEED, check, digest, jsonl, now, pretty, read_json, save, sha, tsv

RECEIPT = JOBS/'band-review.json'


def select(source):
    words = jsonl(source/'catalog/A/words.jsonl')
    menus = jsonl(source/'catalog/A/menus.jsonl')
    senses = {s['senseId']:dict(wordId=w['wordId'],pinyin=w['pinyin'],**s) for w in words for s in w['senses']}
    script = {r['form']:r['script'] for r in tsv(CUT)}
    seen = set()
    for receipt in (JOBS/'reviews').glob('*/*.json'):
        seen.update(read_json(receipt)['sampleKeys'])
    pool = sorted((m for m in menus if m['sourceKey'] not in seen),
                  key=lambda m:sha((SEED+'/band/A/'+m['form']).encode()))
    sample = []
    def add(rows,n,category):
        taken = {m['form'] for _,m in sample}
        batch = [m for m in rows if m['form'] not in taken][:n]
        sample.extend((category,m) for m in batch)
    for kind in ['shared','simplified','traditional']:
        add((r for r in pool if script[r['form']]==kind),4,kind)
    add((r for r in pool if not r['senseIds']),2,'empty-menu')
    add(sorted(pool,key=lambda r:-len(r['senseIds'])),16-len(sample),'large-menu')
    check(len(sample)==16 and len({m['sourceKey'] for _,m in sample})==16,'Band sample coverage')
    return [dict(category=category,form=m['form'],sourceKey=m['sourceKey'],script=script[m['form']],
                 cards=[senses[i] for i in m['senseIds']],reason=m.get('reason',[])) for category,m in sample]


def reviewed_view(source):
    sample = select(source)
    receipt = read_json(RECEIPT)
    check(receipt['sampleSha256']==sha(pretty(sample)) and receipt['reviewer'] and
          receipt['status']=='accept' and len(receipt['verdicts'])==16,'Band A review does not match final menus')
    for row,record in zip(sample,receipt['verdicts']):
        check(row['form']==record['form'] and record['reason'] and
              record['wrongSense']==record['wrongReading']==record['wrongGloss']==0,'Band disposition')
    return receipt


def main():
    from pathlib import Path
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('command',choices=['sample','accept','verify'])
    parser.add_argument('--source',type=Path,default=ROOT)
    parser.add_argument('--verdicts',type=Path)
    parser.add_argument('--reviewer',default='Codex coordinator (GPT-6)')
    args=parser.parse_args()
    sample=select(args.source)
    if args.command=='sample':
        for s in sample:
            print(s['category'],s['form'],s['script'],s['reason'])
            for c in s['cards']:
                print(' ',c['pinyin'],c['label'],c['example'],c['forms'])
    elif args.command=='accept':
        verdicts=tsv(args.verdicts)
        check([r['form'] for r in verdicts]==[s['form'] for s in sample] and all(r['reason'] for r in verdicts),
              'Provide an editorial disposition for each displayed form in order')
        for r in verdicts:
            for field in ['wrongSense','wrongReading','wrongGloss']:
                r[field]=int(r[field])
                check(r[field]==0,'Correct failed menus and reread before band acceptance')
        save(RECEIPT,pretty(dict(status='accept',band='A',sampleSeed=SEED,sampleSha256=sha(pretty(sample)),
                                 reviewer=args.reviewer,reviewedAt=now(),verdicts=verdicts)))
    else:
        reviewed_view(args.source)


if __name__=='__main__':
    main()
