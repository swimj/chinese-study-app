"""Coverage and nonreuse checks for sparse release transitions."""
import copy
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import fetch_release
import release_identity as identity
from fetch_release import sha256
from release_identity import LEDGER, WORDS, Registry, allocation, jsonl, line, pretty, revisions, write_identity


def live(ids):
    return {('sense', ident): rev for ident, rev in ids.items()}


def edge(op, old, new):
    def refs(ids):
        return [dict(id=ident, rev=1) for ident in ids]
    return dict(fromRelease='v1', toRelease='v2', entity='sense', op=op, old=refs(old), new=refs(new),
                reason='Reviewed meanings', evidenceRef='review#1')


class TransitionTest(unittest.TestCase):
    def setUp(self):
        # The two initial senses remain reserved after their retirement before v1.
        rows = [allocation('sense', f'js-{i:06d}', 'v1', f'word#{i}') for i in range(1, 9)]
        active = {row['id']: 1 for row in rows[2:]}
        self.parent = Registry('v1', live(active), rows, dict(sense=8, word=0))
        new = self.parent.allocate('v2', [dict(entity='sense', firstPayloadRef=f'word#{i}') for i in range(5)])
        self.assertEqual([row['id'] for row in new], [f'js-{i:06d}' for i in range(9, 14)])
        current = {'js-000003': 2, **{row['id']: 1 for row in new}}
        self.child = Registry('v2', live(current), rows + new, dict(sense=13, word=0))
        self.changes = [edge('split', ['js-000004'], ['js-000009', 'js-000010']),
                        edge('retire', ['js-000005'], []),
                        edge('merge', ['js-000006', 'js-000007'], ['js-000011']),
                        edge('replace', ['js-000008'], ['js-000012'])]

    def test_implicit_revised_keep_and_add_with_all_four_explicit_operations(self):
        self.parent.check_child(self.child, self.changes)
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            write_identity(out, self.parent, self.child, iter(self.changes))
            self.assertEqual(jsonl(out / 'registry/transitions/v1-to-v2.jsonl'), self.changes)
            self.assertEqual(len(jsonl(out / LEDGER)), 13)

    def test_requires_all_and_only_valid_edges(self):
        invalid = [self.changes[1:], self.changes + [self.changes[0]],
                   self.changes + [edge('keep', ['js-000003'], ['js-000003'])],
                   self.changes + [edge('add', [], ['js-000013'])],
                   [edge('split', ['js-000004'], ['js-000009'])] + self.changes[1:],
                   [edge('split', ['js-000004'], ['js-000009', 'js-000009'])] + self.changes[1:],
                   [edge('split', ['js-000004'], ['js-000009', 'js-000003'])] + self.changes[1:]]
        wrong_rev = copy.deepcopy(self.changes)
        wrong_rev[0]['old'][0]['rev'] = 2
        invalid_shape = copy.deepcopy(self.changes)
        invalid_shape[0]['new'][0]['extra'] = 'unknown'
        for changes in [*invalid, wrong_rev, invalid_shape]:
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                self.parent.check_child(self.child, changes)

    def test_implicit_rules_apply_even_to_ids_absent_from_the_map(self):
        for ident, rev in [('js-000002', 1), ('js-000003', 3), ('js-000013', 2)]:
            candidate = copy.deepcopy(self.child)
            candidate.live['sense', ident] = rev
            with self.subTest(ident=ident), self.assertRaises(ValueError):
                self.parent.check_child(candidate, self.changes)
        self.child = copy.deepcopy(self.child)
        self.child.ledger['sense', 'js-000001']['firstPayloadRef'] = 'reassigned'
        with self.assertRaisesRegex(ValueError, 'Historical allocation'):
            self.parent.check_child(self.child, self.changes)


class SnapshotTest(unittest.TestCase):
    def test_allocator_reads_fetched_parent_and_its_pins(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            cache = root / '.cache'
            parent = 'v1'
            words = [dict(wordId='jw-000001', rev=1, senses=[dict(senseId='js-000002', rev=2)])]
            rows = [allocation('word', 'jw-000001', parent, 'words#1'),
                    allocation('sense', 'js-000001', parent, 'words#2'),
                    allocation('sense', 'js-000002', parent, 'words#3')]
            state = dict(releaseId=parent, parent='seed', highWater=dict(word=1, sense=2), transitionSha256='a'*64)
            def put(path, data):
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(data)
                return sha256(path)
            state_path = 'registry/v1.json'
            manifest = dict(releaseId=parent, parent=dict(releaseId='seed'),
                            idMap=dict(path=state_path, sha256=put(root / state_path, pretty(state))),
                            transitionMap=dict(sha256=state['transitionSha256']),
                            sources={WORDS: put(cache / parent / WORDS, line(words[0]).encode())},
                            registrySnapshot=dict(files={'allocations.jsonl':
                                put(cache / parent / LEDGER, ''.join(map(line, rows)).encode())}))
            put(root / 'releases/v1/manifest.json', pretty(manifest))
            with patch.multiple(identity, ROOT=root, CACHE=cache), patch.object(fetch_release, 'ROOT', root):
                _, manifest = fetch_release.release_manifest(parent)
                prior = Registry.from_manifest(manifest)
                self.assertEqual(prior.live, revisions(words))
                self.assertEqual(prior.allocate('v2', [dict(entity='sense', firstPayloadRef='review#new')]),
                                 [allocation('sense', 'js-000003', 'v2', 'review#new')])
                (cache / parent / LEDGER).write_text('')
                with self.assertRaisesRegex(ValueError, 'SHA-256 mismatch'):
                    Registry.from_manifest(manifest)


if __name__ == '__main__':
    unittest.main()
