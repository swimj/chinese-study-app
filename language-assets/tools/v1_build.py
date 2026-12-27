"""Run the byte-pinned v1 pipeline with its inputs from git and the release cache.

The seven command names in this directory point here. The frozen builder records
paths relative to its own sources and hashes its own Python files. Give it that
layout temporarily so both the binaries and its build manifest remain reproducible.
"""
import argparse
import json
import os
import re
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

from frozen_v1.catalog_shards import jsonl, read_json, save
from fetch_release import release_manifest
from release_identity import LEDGER, WORDS, Registry, revisions, verify, write_identity

ASSETS = Path(__file__).resolve().parents[1]
dataset = os.environ.get('JOURNAL_LANGUAGE_RELEASE', 'v1')
if not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._-]*', dataset):
    sys.exit('JOURNAL_LANGUAGE_RELEASE must be a release ID such as v1')
CACHE = ASSETS / '.cache' / dataset
BUILD = ASSETS / '.cache/build' / dataset
FROZEN = ASSETS / 'tools/frozen_v1'


def prepare(work):
    # Copy the scripts: resolving __file__ in a symlink would find the git tree.
    shutil.copytree(FROZEN, work / 'tools', ignore=shutil.ignore_patterns('__pycache__'))
    for name in ('catalog', 'lex', 'registry', 'shards', 'sources'):
        (work / name).symlink_to(CACHE / name, target_is_directory=True)
    (work / 'briefs').symlink_to(ASSETS / 'briefs', target_is_directory=True)

    seed = Path('releases/seed')
    (work / seed).mkdir(parents=True)
    (work / seed / 'manifest.json').symlink_to(ASSETS / seed / 'manifest.json')
    (work / seed / 'catalog.json').symlink_to(CACHE / seed / 'catalog.json')

    release = Path('releases/v1')
    (work / release).mkdir()
    for name in ('lex.sqlite', 'catalog.sqlite', 'source-revision.txt'):
        (work / release / name).symlink_to(CACHE / release / name)

    # Transport metadata is added after compilation. Everything the builder
    # produced, including every source hash, must still match byte for byte.
    manifest = json.loads((ASSETS / release / 'manifest.json').read_bytes())
    del manifest['bundle'], manifest['registrySnapshot']
    for key in ('idMap', 'transitionMap'):
        pin = manifest[key]
        pin['sha256'] = manifest['sources'][pin['path']]
    build_manifest = json.dumps(manifest, ensure_ascii=False, indent=2) + '\n'
    (work / release / 'manifest.json').write_text(build_manifest, encoding='utf-8')


def build_args(argv, published):
    parser = argparse.ArgumentParser(description="Compile or verify v1 using the fetched release.")
    parser.add_argument('command', choices=['lex', 'build', 'verify', 'verify-partial'])
    parser.add_argument('output', nargs='?', type=Path)
    parser.add_argument('--reverse', action='store_true')
    parser.add_argument('--source-revision')
    args = parser.parse_args(argv)
    output = args.output
    if args.command == 'verify':
        if output is None or output.resolve() in (ASSETS / 'releases/v1', CACHE / 'releases/v1'):
            output = published
    elif output is None and args.command == 'build':
        output = BUILD / 'release'
    elif output is None and args.command == 'lex':
        output = BUILD / 'lex.sqlite'

    result = [args.command]
    if output is not None:
        result.append(str(output))
    if args.reverse:
        result.append('--reverse')
    if args.source_revision:
        result.extend(['--source-revision', args.source_revision])
    return result


def export_merge(staging, out):
    """Publish the candidate sources in the maintained identity format."""
    _, seed = release_manifest('seed')
    parent = Registry.from_manifest(seed)
    state = read_json(staging / 'registry/v1.json')
    child = Registry('v1', revisions(jsonl(staging / WORDS)), jsonl(staging / LEDGER), state['highWater'])
    changes = [edge for edge in jsonl(staging / 'registry/transitions/seed-to-v1.jsonl')
               if edge['op'] not in ('keep', 'add')]
    write_identity(out, parent, child, changes)
    for name in (WORDS, 'catalog/A/menus.jsonl'):
        save(out / name, (staging / name).read_bytes())


def main():
    name = Path(sys.argv[0]).name
    if not (FROZEN / name).is_file():
        sys.exit('Invoke a v1 tool such as tools/build_release.py.')
    argv = sys.argv[1:]
    if not CACHE.is_dir() and not {'-h', '--help'}.intersection(argv):
        sys.exit(f'Missing v1 language assets at {CACHE}. Fetch v1 before running the builder.')
    with tempfile.TemporaryDirectory(prefix='journal-v1-') as tmp:
        work = Path(tmp)
        prepare(work)
        published = work / 'releases/v1'
        if name == 'build_release.py':
            argv = build_args(argv, published)
            if argv[0] in ('build', 'verify'):
                _, manifest = release_manifest('v1')
                verify(manifest, CACHE)
        elif name == 'catalog_identity.py':
            output_parser = argparse.ArgumentParser(add_help=False, allow_abbrev=False)
            output_parser.add_argument('--out', type=Path, default=BUILD / 'sources')
            output, argv = output_parser.parse_known_args(argv)
            staging = work / 'merged'
            argv = ['--out', str(staging), *argv]
        elif name == 'check_release.py' and argv and Path(argv[0]).resolve() == ASSETS / 'releases/v1':
            argv[0] = str(published)
        result = subprocess.run([sys.executable, '-B', str(work / 'tools' / name), *argv])
        if name == 'catalog_identity.py' and result.returncode == 0 and (staging / WORDS).exists():
            export_merge(staging, output.out)
    sys.exit(result.returncode)


if __name__ == '__main__':
    main()
