"""Freeze the 30k catalog inputs, audit cached drafts and review local attempts."""
import argparse
import csv
import hashlib
import json
import os
import re
import tempfile
import unicodedata
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
JOBS = ROOT / 'shards/catalog/v1'
EARLY = ROOT / 'shards/catalog/early'
CUT = ROOT / 'lex/candidates/30000.tsv'
BRIEF = ROOT / 'briefs/catalog-v1.md'
MANIFEST = JOBS / 'manifest.json'
SEED = 'journal-language-assets-v1/review-1'
REVIEWER = 'Codex coordinator (GPT-6)'
AUTHOR_ROSTER = JOBS / 'authors.json'
SHA_CUT = '9ee51839923c65622df178dfaf6533e7a80cf2a6f06edf645e501b8b7be7413f'
SHA_BRIEF = '7fd863f47e1d3ad896829051065d04e23af8ab58f7c720375c7fc03bdcddebba'


def check(condition, message):
    if not condition:
        raise ValueError(message)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def digest(path):
    return sha(path.read_bytes())


def read_json(path):
    return json.loads(path.read_bytes())


def jsonl(path):
    return [json.loads(line) for line in path.read_bytes().splitlines()]


def line(row):
    return json.dumps(row, ensure_ascii=False, separators=(',', ':')) + '\n'


def pretty(row):
    return (json.dumps(row, ensure_ascii=False, indent=2) + '\n').encode()


def tsv(path):
    with path.open(encoding='utf-8', newline='') as source:
        return list(csv.DictReader(source, delimiter='\t', quoting=csv.QUOTE_NONE))


def save(path, data):
    """Never change accepted evidence. An identical replay is safe."""
    if path.exists():
        check(path.read_bytes() == data, f'Different existing file: {path}')
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as temp:
        temp.write(data)
    try:
        os.link(temp.name, path)
    finally:
        os.unlink(temp.name)


def now():
    return datetime.now(timezone.utc).isoformat(timespec='seconds')


def frozen_inputs():
    check(digest(CUT) == SHA_CUT and digest(BRIEF) == SHA_BRIEF, 'Changed release cut or author brief')
    rows = tsv(CUT)
    forms = sorted((r['form'] for r in rows), key=lambda f: (sha(('catalog/A/'+f).encode()), f.encode()))
    check(len(set(forms)) == len(forms) == 30000 and all(r['band'] == 'A' for r in rows), 'Cut membership')
    early = {}
    for draft in sorted(EARLY.glob('*/draft/generation.jsonl')):
        for req in jsonl(draft.parents[1] / 'requests.jsonl'):
            check(req['form'] not in early, 'Repeated cache claim')
            early[req['form']] = draft.parents[1].name + '/' + req['key']
    shards = []
    inputs = {}
    for pos in range(0, len(forms), 32):
        shard = f'A-{pos//32+1:04d}'
        subset = forms[pos:pos+32]
        raw = 'key\tform\tearlyDraft\n' + ''.join(
            f'{shard}.{i:02d}\t{f}\t{early.get(f,"")}\n' for i, f in enumerate(subset, 1))
        inputs[shard] = raw.encode()
        shards.append(dict(id=shard, forms=len(subset), inputSha256=sha(raw.encode())))
    manifest = dict(schema='journal-catalog-draft-v1', phase='catalog', band='A', cutSha256=SHA_CUT,
                    promptSha256=SHA_BRIEF, sampleSeed=SEED, shards=shards)
    return inputs, manifest


def freeze(*, verify=False):
    def install(path, data):
        if verify:
            check(path.is_file() and path.read_bytes() == data, 'Frozen source mismatch: '+str(path))
        else:
            save(path, data)
    inputs, manifest = frozen_inputs()
    for shard, data in inputs.items():
        install(JOBS / 'inputs' / (shard + '.tsv'), data)
    install(MANIFEST, pretty(manifest))
    rows = sorted(tsv(CUT), key=lambda r: r['form'].encode())
    fields = ['form', 'band', 'priority', 'rank', 'sourceKey']
    install(ROOT / 'lex/forms.tsv', ('\t'.join(fields) + '\n' + ''.join(
        '\t'.join(r[k] for k in fields) + '\n' for r in rows)).encode())


def cache_batch(batch):
    job = EARLY / batch
    rows = jsonl(job / 'draft/generation.jsonl')
    requests = jsonl(job / 'requests.jsonl')
    receipt = read_json(job / 'draft/receipt.json')
    check(digest(job / 'requests.jsonl') == receipt['inputSha256'] and
          digest(job / 'draft/generation.jsonl') == receipt['outputSha256'] and
          receipt['promptSha256'] == SHA_BRIEF and len(rows) == len(requests), batch)
    selected = {r['form'] for r in tsv(CUT)}
    result = {}
    for req, row in zip(requests, rows):
        check(row['key'] == req['key'], batch)
        if req['form'] in selected:
            validate(row, req['form'])
            result[req['form']] = row
    return result, receipt


def compact(path):
    """Local author shorthand. Reading and sense order follow first appearance."""
    data = defaultdict(list)
    for index, raw in enumerate(path.read_text().splitlines(), 1):
        parts = raw.split('\t')
        check(len(parts) in (4, 5), f'{path}:{index} requires 4 or 5 fields')
        form, py, label, example = parts[:4]
        aliases = parts[4].split(',') if len(parts) == 5 else []
        check(all(x.strip() == x and x for x in parts) and len(set([form]+aliases)) == 1+len(aliases),
              f'{path}:{index} blank, whitespace or duplicate alias')
        check((py == 'HOLD' and example == '-' and not aliases) or (py != 'HOLD' and example.count('~') == 1),
              f'{path}:{index} example')
        data[form].append((py, label, example, aliases))
    return data


def expand(key, form, records):
    entries = {}
    held = []
    for py, label, example, aliases in records:
        if py == 'HOLD':
            held.append(label)
            continue
        if py not in entries:
            entries[py] = dict(wordId=f'{key}.w{len(entries)+1}', forms=[form], pinyin=py, senses=[])
        word = entries[py]
        word['forms'].extend(f for f in aliases if f not in word['forms'])
        sense = dict(senseId=word['wordId']+'.s'+str(len(word['senses'])+1), label=label,
                     example=example.replace('~','【'+form+'】'), forms=[form]+aliases)
        word['senses'].append(sense)
    for word in entries.values():
        for sense in word['senses']:
            if sense['forms'] == word['forms']:
                del sense['forms']
    row = dict(key=key, form=form, entries=list(entries.values()), held=held)
    validate(row, form)
    return row


def validate(row, form):
    key = row['key']
    check(isinstance(row['entries'], list) and isinstance(row['held'], list) and
          all(isinstance(h, str) and h.strip() for h in row['held']) and (row['entries'] or row['held']), key)
    for i, word in enumerate(row['entries'], 1):
        forms = word['forms']
        py = word['pinyin']
        check(word['wordId'] == f'{key}.w{i}' and forms[0] == form and len(forms) == len(set(forms)) and
              all(all('CJK' in unicodedata.name(c, '') for c in f) and f for f in forms), key + ' word')
        check(py == unicodedata.normalize('NFC', py).lower().strip() and
              re.fullmatch("[a-zāáǎàēéěèīíǐìōóǒòūúǔùüǖǘǚǜńňǹḿêếề '’\\-]+", py), key + ' pinyin: ' + py)
        check(word['senses'], key + ' empty reading')
        for j, sense in enumerate(word['senses'], 1):
            eligible = sense.get('forms', forms)
            example = re.fullmatch(r'[^【】]*【([^【】]+)】[^【】]*', sense['example'])
            check(sense['senseId'] == f'{key}.w{i}.s{j}' and sense['label'].strip() and
                  eligible and len(eligible) == len(set(eligible)) and set(eligible) <= set(forms) and
                  example and example[1] in eligible and isinstance(sense.get('notes',[]), list) and
                  len(sense.get('notes', [])) <= 1 and all(n.strip() for n in sense.get('notes', [])), key + ' sense')


def display(row):
    text = []
    for w in row['entries']:
        for s in w['senses']:
            text.append('/'.join(s.get('forms',w['forms'])) + ' ' + w['pinyin'] + ' ' + s['label'] +
                        ' ' + s['example'] + ' ' + ' '.join(s.get('notes', [])))
    return ' | '.join(text + ['HOLD '+x for x in row['held']])


def audit_path(batch):
    return JOBS / 'early-audit' / (batch+'.json')


def audit(batch, record):
    rows, receipt = cache_batch(batch)
    fix_path = JOBS / 'early-audit' / (batch+'.tsv')
    fixes = compact(fix_path) if fix_path.exists() else {}
    check(fixes.keys() <= rows.keys(), batch+' correction outside cut')
    decisions = []
    for f, row in rows.items():
        if record and f in fixes:
            replacement = expand(row['key'], f, fixes[f])
            disposition = 'regenerated' if replacement['entries'] else 'dropped'
        else:
            disposition = 'kept'
        decisions.append(dict(form=f, key=row['key'], disposition=disposition))
        if not record:
            print(f, display(row))
    if record:
        save(audit_path(batch), pretty(dict(batch=batch, reviewer=REVIEWER, reviewedAt=now(),
             cutSha256=SHA_CUT, promptSha256=SHA_BRIEF, draftSha256=receipt['outputSha256'],
             correctionsSha256=digest(fix_path) if fixes else None, decisions=decisions)))


def cached(req):
    batch, oldkey = req['earlyDraft'].split('/')
    job = EARLY / batch
    audit = read_json(audit_path(batch))
    decision, = [r for r in audit['decisions'] if r['key'] == oldkey and r['form'] == req['form']]
    check(audit['draftSha256'] == digest(job/'draft/generation.jsonl') and audit['cutSha256'] == SHA_CUT
          and audit['promptSha256'] == SHA_BRIEF, batch)
    if decision['disposition'] == 'kept':
        row, = [r for r in jsonl(job/'draft/generation.jsonl') if r['key'] == oldkey]
    else:
        fixes = JOBS / 'early-audit' / (batch+'.tsv')
        check(audit['correctionsSha256'] == digest(fixes), batch)
        row = expand(oldkey, req['form'], compact(fixes)[req['form']])
    validate(row, req['form'])
    # The old reference remains attached to provenance; only local IDs change.
    for i, word in enumerate(row['entries'], 1):
        word['wordId'] = req['key']+'.w'+str(i)
        for j, sense in enumerate(word['senses'], 1):
            sense['senseId'] = word['wordId']+'.s'+str(j)
    return dict(key=req['key'], form=req['form'], entries=row['entries'], held=row['held'],
                earlyDraft=req['earlyDraft'])


def assemble(shard, attempt):
    job = next(r for r in read_json(MANIFEST)['shards'] if r['id'] == shard)
    inputs = JOBS/'inputs'/(shard+'.tsv')
    check(digest(inputs) == job['inputSha256'], shard)
    submission, = sorted((JOBS/'submissions').glob(f'*/{shard}.{attempt}.tsv'))
    new = compact(submission)
    requests = tsv(inputs)
    missing = {r['form'] for r in requests if not r['earlyDraft']}
    check(missing <= new.keys() <= {r['form'] for r in requests}, shard+' submission membership')
    if new.keys() - missing:
        check(attempt > 1 and (JOBS/'reviews'/shard/f'rejected-{attempt-1}.json').is_file(),
              'Override a frozen cache row only in a documented reread')
    rows = []
    for r in requests:
        if r['earlyDraft']:
            row = cached(r)
            if r['form'] in new:
                row = expand(r['key'], r['form'], new[r['form']])
                row['earlyDraft'] = r['earlyDraft']
                row['earlyDisposition'] = 'regenerated' if row['entries'] else 'dropped'
        else:
            row = expand(r['key'], r['form'], new[r['form']])
        validate(row, r['form'])
        rows.append(row)
    return submission, job, rows


def sample(shard, attempt, rows):
    ordered = sorted(rows, key=lambda r: sha(f"{SEED}/{shard}/{attempt}/{r['key']}".encode()))
    def risk(r):
        return (len(r['entries'])*2 + sum(len(w['senses'])+len(w['forms'])-1 for w in r['entries']),
                len(r['form']))
    keys = [ordered[0]['key'], max(ordered[1:], key=risk)['key']]
    for prior in range(1, attempt):
        reject = read_json(JOBS/'reviews'/shard/f'rejected-{prior}.json')
        original = reject['sampleKeys'] + re.findall(r'A-\d{4}\.\d{2}', reject['disposition'])
        keys.extend(k for k in original if k not in keys)
    by_key = {r['key']: r for r in rows}
    return [by_key[k] for k in keys]


def author_profile(author):
    for group in read_json(AUTHOR_ROSTER):
        if author in group['authors']:
            return group['authors'][author], group['model'], group['reasoning']
    raise ValueError(f'Unknown catalog author {author!r} in {AUTHOR_ROSTER}')


def review(shard, attempt, command, reason, reviewer=REVIEWER):
    submission, job, rows = assemble(shard, attempt)
    samples = sample(shard, attempt, rows)
    if command == 'sample':
        for r in samples:
            print(r['key'], r['form'], display(r))
        return
    check(reason, 'Review requires a disposition')
    author = submission.parent.name
    writer, model, reasoning = author_profile(author)
    check(reviewer and reviewer not in (writer, author),
          'The author cannot review their own attempt')
    folder = JOBS/'reviews'/shard
    path = folder/('accepted.json' if command == 'accept' else f'rejected-{attempt}.json')
    check(not (folder/'accepted.json').exists() and not (folder/f'rejected-{attempt}.json').exists(), shard)
    raw = ''.join(line(r) for r in rows).encode()
    receipt = dict(phase='catalog', band='A', shard=shard, attempt=attempt, schema='journal-catalog-draft-v1',
                   promptSha256=SHA_BRIEF, guidelineSha256=SHA_BRIEF, inputSha256=job['inputSha256'],
                   submission=str(submission.relative_to(ROOT)), submissionSha256=digest(submission),
                   agent=submission.parent.name, model=model,
                   reasoning=reasoning, snapshot=None,
                   outputSha256=sha(raw), reviewer=reviewer, reviewedAt=now(),
                   sampleKeys=[r['key'] for r in samples], disposition=reason, status=command)
    if command == 'accept':
        save(ROOT/'catalog/A/drafts'/(shard+'.jsonl'), raw)
    save(path, pretty(receipt))


def withdraw(shard, attempt, reason, reviewer):
    """Reopen a pre-release shard after a later peer or band sample finds an error."""
    check(not (ROOT/'registry/v1.json').exists() and not (ROOT/'releases/v1/manifest.json').exists(),
          'Published allocations are immutable; create a successor release')
    check(reason and re.search(re.escape(shard)+r'\.\d{2}', reason),'Identify the failing source key')
    folder = JOBS/'reviews'/shard
    active = folder/'accepted.json'
    archived = folder/'withdrawn'/str(attempt)
    if (archived/'accepted.json').is_file():
        receipt = read_json(archived/'accepted.json')
    else:
        receipt = read_json(active)
    check(receipt['attempt']==attempt and receipt['status']=='accept', 'Incorrect accepted attempt')
    draft = ROOT/'catalog/A/drafts'/(shard+'.jsonl')
    original = archived/'generation.jsonl'
    if not original.exists():
        check(digest(draft)==receipt['outputSha256'], 'Invalid pre-withdrawal draft')
        save(original,draft.read_bytes())
    check(digest(original)==receipt['outputSha256'], 'Invalid archived draft')
    save(archived/'accepted.json',pretty(receipt))
    rejected = folder/f'rejected-{attempt}.json'
    if rejected.exists():
        rejection = read_json(rejected)
        check(rejection['previousAcceptanceSha256']==digest(archived/'accepted.json') and
              rejection['disposition']==reason, 'Conflicting withdrawal')
    else:
        token = digest(archived/'accepted.json')
        save(rejected,pretty(dict(receipt,status='reject',reviewer=reviewer,reviewedAt=now(),
            previousAcceptanceSha256=token,disposition=reason)))
    # The receipt is the commit point. An interrupted withdrawal can replay from the archive.
    if active.exists() and read_json(active)['attempt']==attempt:
        active.unlink()
    if not active.exists() and draft.exists() and digest(draft)==receipt['outputSha256']:
        draft.unlink()


def pending(limit, author=None):
    count = 0
    for path in sorted((JOBS/'submissions').glob((author or '*')+'/*.tsv'), key=lambda p: (p.name, p.parent.name)):
        shard, attempt, _ = path.name.split('.')
        folder = JOBS/'reviews'/shard
        if (folder/'accepted.json').exists() or (folder/f'rejected-{attempt}.json').exists():
            continue
        review(shard, int(attempt), 'sample', '')
        count += 1
        if count == limit:
            break


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('command', choices=['freeze','audit-view','audit-record','sample','accept','reject','pending','record','withdraw'])
    parser.add_argument('ids', nargs='*')
    parser.add_argument('--attempt', type=int, default=1)
    parser.add_argument('--author',choices=sorted(name for group in read_json(AUTHOR_ROSTER) for name in group['authors']),
                        help='Filter pending attempts by their author')
    parser.add_argument('--reason')
    parser.add_argument('--reviewer',default=REVIEWER)
    args = parser.parse_intermixed_args()
    if args.command == 'pending':
        return pending(int(args.ids[0]) if args.ids else 12,args.author)
    if args.command == 'withdraw':
        check(len(args.ids)==1,'Withdraw one accepted attempt at a time')
        return withdraw(args.ids[0],args.attempt,args.reason,args.reviewer)
    if args.command == 'record':
        for filename in args.ids:
            for raw in Path(filename).read_text().splitlines():
                shard, attempt, status, reason = raw.split('\t')
                check(status in ('accept', 'reject'), raw)
                review(shard, int(attempt), status, reason,args.reviewer)
        return
    if args.command == 'freeze':
        freeze()
    for item in args.ids:
        if args.command.startswith('audit-'):
            print(item)
            audit(item, args.command == 'audit-record')
        else:
            review(item, args.attempt, args.command, args.reason,args.reviewer)


if __name__ == '__main__':
    main()
