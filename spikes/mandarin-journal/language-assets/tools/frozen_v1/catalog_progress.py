"""Report releasable coverage, review dispositions and pending shards from the frozen queue."""
import argparse
import json
from collections import Counter

from catalog_shards import JOBS, MANIFEST, ROOT, jsonl, read_json


def progress():
    jobs = read_json(MANIFEST)['shards']
    early = {d['form']:d['disposition'] for audit in (JOBS/'early-audit').glob('*.json')
             for d in read_json(audit)['decisions']}
    accepted = []
    missing = []
    without_receipt = []
    retries = []
    reviewed_shards = 0
    reviewed_forms = 0
    raw_forms = 0
    empty_drafts = 0
    first_pass = Counter()
    submissions = {p.name.split('.')[0] for p in (JOBS/'submissions').glob('*/*.tsv')}
    for job in jobs:
        shard = job['id']
        folder = JOBS/'reviews'/shard
        rejected = sorted(folder.glob('rejected-*.json'))
        if rejected or (folder/'accepted.json').is_file():
            reviewed_shards += 1
            reviewed_forms += job['forms']
        if rejected:
            reason = read_json(folder/'rejected-1.json')['disposition'].lower()
            if 'wrong reading' in reason:
                category = 'reading'
            elif 'wrong gloss' in reason:
                category = 'gloss'
            elif 'wrong script' in reason or 'wrong spelling' in reason:
                category = 'script-or-alias'
            elif 'wrong example' in reason:
                category = 'example'
            elif any(term in reason for term in ('wrong sense','wrong owner','wrong lexical','boundary','lexical owner')):
                category = 'sense-or-lexical-owner'
            else:
                category = 'other-or-multiple'
            first_pass[category] += 1
        if (folder/'accepted.json').exists():
            accepted.append(shard)
            for row in jsonl(ROOT/'catalog/A/drafts'/(shard+'.jsonl')):
                raw_forms += 1
                empty_drafts += not row['entries']
                if 'earlyDisposition' in row:
                    early[row['form']] = row['earlyDisposition']
        elif shard not in submissions:
            missing.append(shard)
        else:
            attempt = len(rejected)+1
            if any((JOBS/'submissions').glob(f'*/{shard}.{attempt}.tsv')):
                without_receipt.append(f'{shard}.{attempt}')
            else:
                retries.append(f'{shard}.{attempt}')
    return dict(shards=len(jobs),reviewedShards=reviewed_shards,reviewedForms=reviewed_forms,
                accepted=len(accepted),acceptedForms=raw_forms,
                acceptedFormsWithNoDirectEntries=empty_drafts,
                cachedFormsByCurrentDisposition=dict(sorted(Counter(early.values()).items())),
                firstAttemptRejectionByPrimaryFinding=dict(sorted(first_pass.items())),
                aliasReceipts=sum(len(jsonl(p)) for p in (JOBS/'aliases').glob('*.jsonl')),
                toAuthor=missing,toReview=without_receipt,toRevise=retries)


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--list',action='store_true',help='Include all pending shard IDs')
    args=parser.parse_args()
    report=progress()
    if not args.list:
        for field in ['toAuthor','toReview','toRevise']:
            report[field]=len(report[field])
    print(json.dumps(report,ensure_ascii=False,indent=2))
