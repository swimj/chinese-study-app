"""Allocate stable catalog IDs from a fetched parent and verify sparse release transitions."""
import argparse
import hashlib
import re
from pathlib import Path

from fetch_release import CACHE, ROOT, check_hash, payload_name, release_manifest, require
from frozen_v1.catalog_shards import jsonl, line, pretty, read_json, save

PREFIX = {'word': 'jw-', 'sense': 'js-'}
WORDS = 'catalog/A/words.jsonl'
LEDGER = 'registry/allocations.jsonl'


def revisions(words, seed=False):
    result = {}
    for word in words:
        for entity, field, items in [('word', 'wordId', [word]), ('sense', 'senseId', word['senses'])]:
            for item in items:
                key = entity, item[field]
                rev = 1 if seed else item['rev']
                require(isinstance(key[1], str) and key[1] and key not in result, f'Invalid or duplicate ID: {key}')
                require(type(rev) is int and rev > 0, f'Invalid revision: {key}')
                result[key] = rev
    return result


def allocation(entity, ident, release, ref):
    return dict(entity=entity, id=ident, firstRelease=release, firstPayloadRef=ref)


class Registry:
    def __init__(self, release, live, rows, high_water):
        require(re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._-]*', release), f'Invalid release ID: {release}')
        self.release = release
        self.live = live
        self.ledger = {}
        require(high_water.keys() == PREFIX.keys(), 'Missing allocation high-water mark')
        self.high_water = high_water
        for row in rows:
            key = row['entity'], row['id']
            require(key[0] in PREFIX and isinstance(key[1], str) and key[1] and key not in self.ledger and
                    row['firstRelease'] and row['firstPayloadRef'], f'Invalid or duplicate allocation: {key}')
            self.ledger[key] = row
        require(live.keys() <= self.ledger.keys(), 'Catalog contains an unallocated ID')
        for entity, prefix in PREFIX.items():
            last = high_water[entity]
            generated = {ident for (kind, ident), row in self.ledger.items()
                         if kind == entity and row['firstRelease'] != 'seed'}
            require(type(last) is int and last == len(generated) and
                    all(f'{prefix}{i:06d}' in generated for i in range(1, last + 1)),
                    f'Ledger disagrees with {entity} high-water mark')

    @classmethod
    def from_manifest(cls, manifest, cache=None):
        """Load the pinned active revisions, cumulative allocations (including retired IDs), and counters."""
        release = manifest['releaseId']
        if release == 'seed':
            sample = ROOT / manifest['source']
            check_hash(sample, manifest['sha256'])
            live = revisions(read_json(sample), seed=True)
            rows = [allocation(kind, ident, release, 'releases/seed/catalog.json#' + ident)
                    for kind, ident in sorted(live)]
            return cls(release, live, rows, dict.fromkeys(PREFIX, 0))

        cache = cache or CACHE / release
        state_pin = manifest['idMap']
        state_path = ROOT / payload_name(state_pin['path'])
        check_hash(state_path, state_pin['sha256'])
        state = read_json(state_path)
        require(state.keys() == {'releaseId', 'parent', 'transitionSha256', 'highWater'} and
                state['releaseId'] == release and state['parent'] == manifest['parent']['releaseId'] and
                state['transitionSha256'] == manifest['transitionMap']['sha256'], 'Inconsistent registry state')
        check_hash(cache / LEDGER, manifest['registrySnapshot']['files']['allocations.jsonl'])
        check_hash(cache / WORDS, manifest['sources'][WORDS])
        return cls(release, revisions(jsonl(cache / WORDS)), jsonl(cache / LEDGER), state['highWater'])

    def allocate(self, release, requests):
        """Map each approved {entity, firstPayloadRef} in canonical merge order to its new ID."""
        require(re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._-]*', release) and release not in ('seed', self.release),
                'Allocations require a new release ID')
        high_water = self.high_water.copy()
        rows = []
        sources = set()
        for request in requests:
            kind, ref = request['entity'], request['firstPayloadRef']
            require(kind in PREFIX and isinstance(ref, str) and ref and (kind, ref) not in sources,
                    f'Invalid or duplicate allocation request: {request}')
            sources.add((kind, ref))
            high_water[kind] += 1
            ident = f'{PREFIX[kind]}{high_water[kind]:06d}'
            require((kind, ident) not in self.ledger, f'ID already allocated: {ident}')
            rows.append(allocation(kind, ident, release, ref))
        return rows

    def check_child(self, child, changes):
        require(child.release != self.release, 'Release must differ from its parent')
        for key, row in self.ledger.items():
            require(child.ledger.get(key) == row, f'Historical allocation changed: {key}')
        added = child.live.keys() - self.live.keys()
        require(added == child.ledger.keys() - self.ledger.keys(), 'New IDs must have fresh allocations')
        for key in added:
            require(child.live[key] == 1 and child.ledger[key]['firstRelease'] == child.release,
                    f'Invalid initial release or revision: {key}')
        for key in self.live.keys() & child.live.keys():
            require(child.live[key] in (self.live[key], self.live[key] + 1), f'Invalid kept revision: {key}')

        removed = self.live.keys() - child.live.keys()
        old_seen, new_seen = set(), set()
        shapes = {'replace': (1, 1), 'split': (1, 2), 'merge': (2, 1), 'retire': (1, 0)}
        for edge in changes:
            op, kind = edge['op'], edge['entity']
            require(edge.keys() == {'fromRelease', 'toRelease', 'entity', 'op', 'old', 'new', 'reason', 'evidenceRef'}
                    and op in shapes and kind in PREFIX and edge['fromRelease'] == self.release
                    and edge['toRelease'] == child.release
                    and all(isinstance(edge[k], str) and edge[k] for k in ('reason', 'evidenceRef')),
                    f'Invalid transition: {edge}')
            old_count, new_count = shapes[op]
            for side, count, allowed, live, seen in [('old', old_count, removed, self.live, old_seen),
                                                     ('new', new_count, added, child.live, new_seen)]:
                refs = edge[side]
                require(isinstance(refs, list) and (len(refs) >= 2 if count == 2 else len(refs) == count),
                        f'Wrong {op} cardinality: {side}')
                for ref in refs:
                    require(ref.keys() == {'id', 'rev'} and isinstance(ref['id'], str),
                            f'Invalid {side} transition reference: {ref}')
                    key = kind, ref['id']
                    require(key in allowed and key not in seen and type(ref['rev']) is int and live[key] == ref['rev'],
                            f'Invalid {side} transition reference: {ref}')
                    seen.add(key)
        require(old_seen == removed, 'Missing transition for a removed ID')


def verify(manifest, cache=None):
    parent = manifest['parent']
    path, parent_manifest = release_manifest(parent['releaseId'])
    require(parent['manifest'] == path.relative_to(ROOT).as_posix(), 'Inconsistent parent manifest path')
    check_hash(path, parent['manifestSha256'])
    prior = Registry.from_manifest(parent_manifest)
    current = Registry.from_manifest(manifest, cache)
    pin = manifest['transitionMap']
    transition_path = ROOT / payload_name(pin['path'])
    check_hash(transition_path, pin['sha256'])
    prior.check_child(current, jsonl(transition_path))


def write_identity(out, parent, child, changes):
    """Stage the two small Git inputs and the cumulative snapshot after checking the catalogs."""
    changes = list(changes)
    parent.check_child(child, changes)
    registry = out / 'registry'
    transition = ''.join(line(edge) for edge in changes).encode()
    state = dict(releaseId=child.release, parent=parent.release, highWater=child.high_water,
                 transitionSha256=hashlib.sha256(transition).hexdigest())
    save(registry / 'transitions' / f'{parent.release}-to-{child.release}.jsonl', transition)
    save(registry / f'{child.release}.json', pretty(state))
    save(out / LEDGER, ''.join(line(row) for row in child.ledger.values()).encode())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest='command', required=True)
    checker = commands.add_parser('verify', help='Check a fetched release against its parent')
    checker.add_argument('release')
    allocator = commands.add_parser('allocate', help='Print new allocation rows in the supplied request order')
    allocator.add_argument('parent', help='Fetched parent release ID')
    allocator.add_argument('release', help='New release ID')
    allocator.add_argument('requests', type=Path, help='JSONL of {entity,firstPayloadRef}, in canonical merge order')
    args = parser.parse_args()
    try:
        if args.command == 'verify':
            _, manifest = release_manifest(args.release)
            verify(manifest)
            print('Verified identity transitions for', args.release)
        else:
            _, manifest = release_manifest(args.parent)
            parent = Registry.from_manifest(manifest)
            for row in parent.allocate(args.release, jsonl(args.requests)):
                print(line(row), end='')
    except (OSError, ValueError, KeyError) as exc:
        parser.exit(1, f'{exc}\n')


if __name__ == '__main__':
    main()
