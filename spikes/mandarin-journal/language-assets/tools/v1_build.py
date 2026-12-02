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
    for name in ('catalog', 'lex', 'shards', 'sources'):
        (work / name).symlink_to(CACHE / name, target_is_directory=True)
    (work / 'briefs').symlink_to(ASSETS / 'briefs', target_is_directory=True)
    (work / 'registry').symlink_to(ASSETS / 'registry', target_is_directory=True)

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
    manifest.pop('bundle', None)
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
        elif name == 'catalog_identity.py':
            # The identity merger emits both catalog data and candidate registry
            # files. A maintainer can review the latter before committing them.
            argv = ['--out', str(BUILD / 'sources'), *argv]
        elif name == 'check_release.py' and argv and Path(argv[0]).resolve() == ASSETS / 'releases/v1':
            argv[0] = str(published)
        result = subprocess.run([sys.executable, '-B', str(work / 'tools' / name), *argv])
    sys.exit(result.returncode)


if __name__ == '__main__':
    main()
