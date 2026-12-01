"""Reconcile draft senses, keep seed identities, then allocate permanent IDs once."""
import argparse
import re
from collections import defaultdict
from pathlib import Path

from build_release import (ALLOCATIONS, MENUS, PARENT, RELEASE, SEED_PATH, STATE, TRANSITIONS, WORDS,
                           accepted_batches, seed_ids)
from catalog_shards import JOBS, ROOT, check, digest, jsonl, line, now, pretty, read_json, save, sha, tsv

ALIAS = JOBS / 'aliases'
EXAMPLES = ROOT / 'registry/seed-examples.tsv'


class Components:
    def __init__(self, keys):
        self.parent = {k:k for k in keys}

    def root(self, k):
        while k != self.parent[k]:
            self.parent[k] = self.parent[self.parent[k]]
            k = self.parent[k]
        return k

    def link(self, left, right):
        a, b = sorted((self.root(left), self.root(right)))
        self.parent[b] = a


def draft_rows(reverse=False):
    forms = {}
    receipts = sorted((JOBS/'reviews').glob('*/accepted.json'),reverse=reverse)
    for receipt_path in receipts:
        receipt = read_json(receipt_path)
        path = ROOT/'catalog/A/drafts'/(receipt['shard']+'.jsonl')
        check(digest(path) == receipt['outputSha256'], path)
        for r in jsonl(path):
            check(r['form'] not in forms, r['form'])
            forms[r['form']] = r
    return forms


def seed_claims():
    examples = {r['senseId']:r['example'] for r in tsv(EXAMPLES)}
    words = read_json(SEED_PATH)
    check(set(examples) == {s['senseId'] for w in words for s in w['senses']}, 'Seed examples')
    for w in words:
        for s in w['senses']:
            s['example'] = examples[s['senseId']]
            marked = re.fullmatch(r'[^【】]*【([^【】]+)】[^【】]*',s['example'])
            check(marked and marked[1] in w['forms'], s['senseId'])
    return words


def groups(forms, seed):
    selected = {r['form'] for r in tsv(ROOT/'lex/forms.tsv')}
    members = selected | {f for w in seed for f in w['forms']}
    links = Components(members)
    for r in tsv(ROOT/'sources/headwords.tsv'):
        a,b = r['simplified'],r['traditional']
        if a in members and b in members:
            links.link(a,b)
    for w in seed + [w for r in forms.values() for w in r['entries']]:
        for f in w['forms'][1:]:
            if f in members:
                links.link(f,w['forms'][0])
    # Revisit the entire formerly linked group after a retry changes an asserted alias.
    # This only scopes the comparison. Every eligible spelling still requires adjudication.
    for previous in decision_files().values():
        first, *others = previous['group']
        for other in others:
            links.link(first,other)
    sets = defaultdict(list)
    for f in sorted(members):
        sets[links.root(f)].append(f)
    ready = {k:v for k,v in sets.items() if set(v)&selected <= forms.keys()}
    return selected, ready


def claims(group, forms, seed):
    rows = []
    def add(word, source):
        for s in word['senses']:
            eligible = sorted(set(s.get('forms',word['forms'])) & set(group))
            rows.append(dict(ref=s['senseId'], parent=word['wordId'], source=source,
                             pinyin=word['pinyin'], forms=eligible, label=s['label'],
                             notes=s.get('notes',[]), example=s['example']))
    for word in seed:
        if word['forms'][0] in group:
            add(word,'seed')
    for f in group:
        if f in forms:
            for w in forms[f]['entries']:
                add(w,f)
    return rows


def fingerprint(group,rows):
    return sha(line([group,rows]).encode())


def proposal(group,rows):
    """Conservative suggestion for an editor. Never accept a source pair automatically."""
    clusters = []
    for i,r in enumerate(rows):
        matches = [b for b in clusters if (rows[b[0]]['pinyin'],rows[b[0]]['label'].casefold()) ==
                   (r['pinyin'],r['label'].casefold()) and all(rows[j]['source'] != r['source'] for j in b)]
        if len(matches)==1:
            matches[0].append(i)
        else:
            clusters.append([i])
    return ';'.join('+'.join(str(i+1) for i in b) for b in clusters) or '-'


def decision_files():
    ledger = {}
    superseded = set()
    for path in sorted(ALIAS.glob('*.jsonl')):
        for r in jsonl(path):
            key = sha(line(r).encode())
            check(key not in ledger, 'Duplicate reconciliation record')
            ledger[key] = r
            for ref in r.get('supersedes', []):
                check(ref not in superseded, 'Conflicting alias revisions')
                superseded.add(ref)
    check(superseded <= ledger.keys(), 'Missing previous reconciliation')
    decisions = {}
    claimed = set()
    for k, r in ledger.items():
        if k not in superseded:
            check(not claimed.intersection(r['group']), 'Overlapping active reconciliation')
            claimed.update(r['group'])
            decisions[r['group'][0]] = r
    return decisions


def interpret(spec, group, rows):
    """Read numbered claim clusters, optional eligible spellings and explicit holds."""
    if not rows:
        check(spec == '-', 'Empty group requires a dash')
        return [], []
    seen = set()
    output, held = [], []
    for clause in spec.split(';'):
        refs, sep, restriction = clause.partition('@')
        hold = refs.startswith('!')
        indices = [int(n)-1 for n in refs.lstrip('!').split('+')]
        check(all(0 <= i < len(rows) and i not in seen for i in indices) and len(set(indices))==len(indices),
              f'Invalid or repeated claim in {group}: {clause}')
        seen.update(indices)
        matched = [rows[i] for i in indices]
        check(all(r['source'] != 'seed' for r in (matched if hold else matched[1:])),
              'Keep each archived seed card as its own primary payload')
        if hold:
            check(not sep, 'Held claim has an eligible spelling')
            held.extend(r['ref'] for r in matched)
            continue
        if not sep:
            eligible = sorted({f for r in matched for f in r['forms']})
        elif restriction == '*':
            eligible = list(group)
        else:
            eligible = sorted(restriction.split(','))
            check(len(eligible)==len(set(eligible)) and set(eligible)<=set(group),'Invalid explicit form subset')
        first = matched[0]
        example_form = re.search('【([^】]+)】',first['example'])[1]
        check(example_form in eligible and eligible, 'Chosen primary example outside approved forms')
        output.append((matched, eligible))
    check(seen==set(range(len(rows))), f'Unaccounted claims in {group}: {set(range(len(rows)))-seen}')
    return output, held


def conflicting_readings(clusters):
    """Return true if a transitive match folds two draft readings of one spelling together."""
    parents = Components(r['parent'] for match,_ in clusters for r in match)
    for match,_ in clusters:
        for r in match[1:]:
            parents.link(match[0]['parent'],r['parent'])
    by_source = defaultdict(set)
    for match,_ in clusters:
        for r in match:
            by_source[parents.root(r['parent']),r['source']].add(r['parent'])
    return any(len(v)>1 for v in by_source.values())


def reconcile(spec, group, rows):
    """Optionally specify reading owners independently of the temporary draft parents.

    After a slash, list one representative claim from each kept sense cluster.
    Plus joins senses under one reading owner and semicolon separates owners.
    This can separate same-sounding homographs in a single temporary parent.
    """
    sense_spec, sep, reading_spec = spec.partition('/')
    clusters, held = interpret(sense_spec, group, rows)
    owners = {}
    if sep:
        primary = {m[0]['ref']:(m,eligible) for m,eligible in clusters}
        for group_spec in reading_spec.split(';'):
            indices = [int(n)-1 for n in group_spec.split('+')]
            check(all(0 <= i < len(rows) for i in indices),'Invalid reading representative')
            refs = [rows[i]['ref'] for i in indices]
            check(all(ref in primary and ref not in owners for ref in refs), 'Reading representatives must be primary kept claims')
            check(len(set(refs)) == len(refs),'Duplicate reading representative')
            for ref in refs:
                owners[ref] = 'reviewed-reading/'+refs[0]
        check(owners.keys()==primary.keys(),'Reading decision must cover every accepted sense')
    return clusters,held,owners


def context(reverse=False):
    forms = draft_rows(reverse)
    seed = seed_claims()
    selected, ready = groups(forms,seed)
    return forms,seed,selected,ready


def needs_review(group,rows):
    return len(group)>1 or any(r['source']=='seed' for r in rows)


def review_groups(args):
    forms,seed,_,ready = context()
    existing = decision_files()
    if args.command in ('list','conflicts','show'):
        n = 0
        shown = {}
        for first,group in sorted(ready.items()):
            rows = claims(group,forms,seed)
            fp = fingerprint(group,rows)
            current = existing.get(first)
            if args.only and first not in args.only:
                continue
            if args.bucket and int(sha(first.encode()), 16) % args.bucket[1] != args.bucket[0]:
                continue
            if args.command == 'show':
                if current:
                    print('RECORDED',first,sha(line(current).encode()),current['clusters'])
            elif args.command == 'conflicts':
                if not current or current['claimsSha256'] != fp or '/' in current['clusters']:
                    continue
                clusters, _ = interpret(current['clusters'],group,rows)
                if not conflicting_readings(clusters):
                    continue
                print('REVISE',first,sha(line(current).encode()),current['clusters'])
            elif not needs_review(group,rows) or (current and current['claimsSha256']==fp):
                continue
            shown[first] = fp
            if args.compact:
                print('/'.join(group), ' | '.join(
                    f"{i} {r['source']} {r['pinyin']} {r['label']}" for i,r in enumerate(rows,1)) or 'all held')
                n += 1
                if n == args.limit:
                    break
                continue
            print(' / '.join(group),'| suggestion',proposal(group,rows))
            for i,r in enumerate(rows,1):
                print(i,r['source'],r['pinyin'],r['label'],r['example'],' '.join(r['forms']))
            for f in group:
                if f in forms and forms[f]['held']:
                    print('held',f,' '.join(forms[f]['held']))
            n+=1
            if n==args.limit:
                break
        if args.snapshot:
            save(args.snapshot,pretty(shown))
        return
    shown = read_json(args.snapshot) if args.snapshot else None
    output = []
    for raw in args.input.read_text().splitlines():
        first, spec, reason, *previous = raw.split('\t')
        check(len(previous)<=1,'At most one previous decision digest per editorial revision')
        group = ready[first]
        rows = claims(group,forms,seed)
        old = [r for r in existing.values() if set(group).intersection(r['group'])]
        fp = fingerprint(group,rows)
        if shown is not None:
            check(shown.get(first) == fp, 'Reinspect changed group: '+first)
        if previous:
            check(len(old)==1 and sha(line(old[0]).encode())==previous[0], 'Stale editorial revision: '+first)
        else:
            check(all(r['claimsSha256'] != fp for r in old), 'Supply prior digest to revise unchanged evidence: '+first)
        check(all(set(r['group'])<=set(group) for r in old) and needs_review(group,rows) and reason,first)
        if spec == '=':
            spec = proposal(group,rows)
        clusters,_,owners = reconcile(spec,group,rows)
        check(owners or not conflicting_readings(clusters),
              'Specify reading owners after / to prevent conflicting prior readings from collapsing: '+first)
        disposition = dict(group=group,claimsSha256=fingerprint(group,rows),clusters=spec,reason=reason,
                           reviewer=args.reviewer,reviewedAt=now())
        if old:
            disposition['supersedes'] = [sha(line(r).encode()) for r in old]
            for r in old:
                del existing[r['group'][0]]
        existing[first] = disposition
        output.append(line(disposition))
    check(output,'Empty reconciliation')
    save(ALIAS/(args.input.stem+'.jsonl'),''.join(output).encode())


def hold_category(reasons):
    # Retain verbatim evidence; these stable categories describe why a menu is empty.
    joined = ' '.join(reasons).lower()
    if any(s in joined for s in ['open ', 'compositional', 'composition', 'transparent', 'productive ',
                                 'regular ', 'combination', 'syntactic', 'freely ', 'phrase']):
        return 'open-construction'
    if any(s in joined for s in ['bound','fragment','larger','independent','standalone']):
        return 'lexical-boundary'
    return 'uncertain-reading-or-meaning'


def resolve_all(forms,seed,selected,ready):
    editorial = decision_files()
    used = set()
    approved,held_refs,owners = [],defaultdict(list),{}
    for first,group in sorted(ready.items()):
        rows = claims(group,forms,seed)
        reason = ''
        if needs_review(group,rows):
            decision = editorial[first]
            check(decision['group']==group and decision['claimsSha256']==fingerprint(group,rows),
                  'Stale reconciliation for '+first)
            used.add(first)
            spec = decision['clusters']
            reason = decision['reason']
        else:
            spec = proposal(group,rows)
        clusters, held, reading_owners = reconcile(spec,group,rows)
        check(reading_owners or not conflicting_readings(clusters),'Resolve reading owner conflict: '+first)
        owners.update(reading_owners)
        for r in rows:
            if r['ref'] in held:
                held_refs[r['source']].append(dict(ref=r['ref'],reason=reason))
        published = {f for _,eligible in clusters for f in eligible}
        for f in (set(group) & selected) - published:
            if rows and reason and not held_refs[f] and not forms[f]['held']:
                held_refs[f].append(dict(reason=reason))
        approved.extend(clusters)
    check(used==editorial.keys(),'Stale alias owner records')
    check(forms.keys()==selected,'Catalog generation incomplete')
    return approved,held_refs,owners


def assign(approved,seed,selected,reviewed_owners=None):
    # Merge parent readings only on an editor-confirmed sense match.
    reviewed_owners = reviewed_owners or {}
    parents = Components(r['parent'] for matched,_ in approved for r in matched)
    for matched,_ in approved:
        if matched[0]['ref'] in reviewed_owners:
            continue
        for other in matched[1:]:
            parents.link(matched[0]['parent'],other['parent'])
    by_word = defaultdict(list)
    for matched,eligible in approved:
        owner = reviewed_owners.get(matched[0]['ref'], parents.root(matched[0]['parent']))
        by_word[owner].append((matched,eligible))
    old = seed_ids(seed)
    seq = dict(word=0,sense=0)
    def allocate(entity):
        seq[entity]+=1
        return ('jw-' if entity=='word' else 'js-') + f'{seq[entity]:06d}'
    def ordering(cluster):
        r = cluster[0][0]
        if r['source']=='seed':
            return (0, list(old).index(('sense',r['ref'])))
        return (1, r['source'].encode(), tuple(int(n) for n in re.findall(r'\d+',r['ref'])))
    def reading_claim(owner, clusters):
        first = min(clusters,key=ordering)[0][0]
        if first['source']=='seed' or not owner.startswith('reviewed-reading/'):
            return first
        representative = owner.removeprefix('reviewed-reading/')
        return next(m[0] for m,_ in clusters if m[0]['ref']==representative)
    def word_key(item):
        owner, clusters = item
        spellings = {f for _,fs in clusters for f in fs}
        first = reading_claim(owner,clusters)
        return (min(spellings).encode(), first['pinyin'].encode(), ordering(min(clusters,key=ordering)),item[0])
    words,transition,allocations = [],[],[]
    def record(entity,ident,rev,evidence):
        kept = (entity,ident) in old
        oldref = ([dict(id=ident,rev=1)] if kept else [])
        newref = dict(id=ident,rev=rev)
        allocations.append(dict(entity=entity,id=ident,firstRelease=PARENT if kept else RELEASE,
                                firstPayloadRef=(str(SEED_PATH.relative_to(ROOT))+'#'+ident if kept else evidence)))
        transition.append(dict(fromRelease=PARENT,toRelease=RELEASE,entity=entity,op='keep' if kept else 'add',
                               old=oldref,new=[newref],reason='Retain archived identity' if kept else 'New approved catalog identity',
                               evidenceRef=evidence))
    for owner,clusters in sorted(by_word.items(),key=word_key):
        clusters = sorted(clusters,key=ordering)
        existing = {r['parent'] for match,_ in clusters for r in match if r['source']=='seed'}
        check(len(existing)<=1,'Ambiguous seed reading merge')
        wid = next(iter(existing)) if existing else allocate('word')
        py = reading_claim(owner,clusters)['pinyin']
        eligible_word = sorted({f for _,fs in clusters for f in fs})
        oldword = next((w for w in seed if w['wordId']==wid),None)
        wrev = 2 if oldword and set(oldword['forms'])!=set(eligible_word) else 1
        ref = 'catalog/A/words.jsonl#'+wid
        record('word',wid,wrev,ref)
        senses = []
        for pos,(matched,eligible) in enumerate(clusters):
            r = matched[0]
            sid = r['ref'] if r['source']=='seed' else allocate('sense')
            # Seed wording stays intact; original examples are newly versioned editorial content.
            rev = 2 if r['source']=='seed' else 1
            record('sense',sid,rev,'catalog/A/words.jsonl#'+sid)
            senses.append(dict(senseId=sid,rev=rev,forms=eligible,label=r['label'],notes=r['notes'],
                               example=r['example'],editorialOrder=pos,provenance=[c['ref'] for c in matched]))
        words.append(dict(wordId=wid,rev=wrev,primaryForm=eligible_word[0],forms=eligible_word,pinyin=py,
                          senses=senses,provenance=sorted({r['parent'] for m,_ in clusters for r in m})))
    words.sort(key=lambda w:(w['primaryForm'].encode(),w['wordId']))
    allocations.sort(key=lambda r:(r['firstRelease'] != PARENT,r['entity'],r['id']))
    return words,allocations,transition,seq


def compile_sources(out,reverse):
    forms,seed,selected,ready = context(reverse)
    check(forms.keys()==selected,'Require all accepted source forms before allocating permanent IDs')
    accepted_batches(reverse)
    clusters,held,owners = resolve_all(forms,seed,selected,ready)
    words,allocations,transition,seq = assign(clusters,seed,selected,owners)
    prior = defaultdict(list)
    for w in seed:
        for f in w['forms']:
            prior[f].extend(s['senseId'] for s in w['senses'])
    candidates = defaultdict(list)
    for w in words:
        for s in w['senses']:
            for f in set(s['forms']) & selected:
                candidates[f].append(s)
    menus=[]
    for f in sorted(selected):
        row = forms[f]
        def menu_order(s):
            sid = s['senseId']
            if sid in prior[f]:
                return (0,prior[f].index(sid))
            local = [r for r in s['provenance'] if r.startswith(row['key']+'.')]
            if local:
                return (1, tuple(int(n) for n in re.findall(r'\d+',local[0])),sid)
            primary = s['provenance'][0]
            sequence = tuple(int(n) for n in re.findall(r'\d+',primary))
            return (2,sequence,s['editorialOrder'],sid)
        ids = [s['senseId'] for s in sorted(candidates[f],key=menu_order)]
        menu=dict(form=f,senseIds=ids,sourceKey=row['key'])
        if not ids:
            reasons = row['held']+[r['reason'] for r in held[f]]
            check(reasons,f+' has zero cards without a reason')
            menu.update(reasonCategory='alias-uncertainty' if held[f] else hold_category(reasons),reason=reasons)
        menus.append(menu)
    data={WORDS:words,MENUS:menus,ALLOCATIONS:allocations,TRANSITIONS:transition}
    for path,items in data.items():
        save(out/path.relative_to(ROOT),''.join(line(r) for r in items).encode())
    state=dict(releaseId=RELEASE,parent=PARENT,parentPayloadSha256=digest(SEED_PATH),highWater=seq,
               allocationsSha256=digest(out/ALLOCATIONS.relative_to(ROOT)),
               transitionSha256=digest(out/TRANSITIONS.relative_to(ROOT)))
    save(out/STATE.relative_to(ROOT),pretty(state))


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('command',choices=['list','conflicts','show','record','merge'])
    p.add_argument('--input',type=Path)
    p.add_argument('--snapshot',type=Path,help='Write displayed claim hashes on list or verify them on record')
    p.add_argument('--limit',type=int,default=20)
    p.add_argument('--compact',action='store_true',help='Show numbered readings and labels on a single line per group')
    p.add_argument('--only',nargs='+',help='Inspect these groups in detail by their first form')
    p.add_argument('--bucket',nargs=2,type=int,metavar=('INDEX','COUNT'),help='Disjoint review queue, zero-based')
    p.add_argument('--reviewer',default='Codex coordinator (GPT-6)')
    p.add_argument('--out',type=Path,default=ROOT)
    p.add_argument('--reverse',action='store_true')
    args=p.parse_args()
    if args.command=='merge':
        compile_sources(args.out,args.reverse)
    else:
        review_groups(args)


if __name__=='__main__':
    main()
