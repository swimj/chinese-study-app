"""Install the verified language bundle and registry snapshot in the journal cache."""
import argparse
from contextlib import contextmanager
import fcntl
import hashlib
import json
from pathlib import Path, PurePosixPath
import re
import shutil
import tempfile
from urllib.request import urlopen
import zipfile

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / '.cache'
ARCHIVE = '.bundle.zip'
NOTICES = ('NOTICE.md', 'LICENSE.txt')


def require(condition, message):
    if not condition:
        raise ValueError(message)


def release_manifest(release):
    require(re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._-]*', release), 'Invalid release ID')
    path = ROOT / 'releases' / release / 'manifest.json'
    manifest = json.loads(path.read_bytes())
    require(manifest['releaseId'] == release, f'Release ID differs in {path}')
    return path, manifest


def payload_name(name):
    path = PurePosixPath(name)
    require(path.parts and not path.is_absolute() and path.as_posix() == name and
            all(not part.startswith('.') for part in path.parts) and
            '\\' not in name and ':' not in name, f'Invalid bundle path: {name!r}')
    return name


def sha256(path):
    digest = hashlib.sha256()
    with path.open('rb') as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            digest.update(block)
    return digest.hexdigest()


def check_hash(path, expected):
    require(path.is_file() and not path.is_symlink(), f'Missing regular file: {path}')
    actual = sha256(path)
    require(actual == expected, f'SHA-256 mismatch: {path} (expected {expected}, got {actual})')


def payload_files(root, exclude_registry=False):
    require(root.is_dir() and not root.is_symlink(), f'Missing payload directory: {root}')
    for path in sorted(root.rglob('*')):
        if exclude_registry and path.relative_to(root).parts[0] == 'registry':
            continue
        require(not path.is_symlink(), f'Unexpected symbolic link: {path}')
        if path.is_dir() or path == root / ARCHIVE:
            continue
        require(path.is_file(), f'Unexpected file type: {path}')
        yield payload_name(path.relative_to(root).as_posix()), path


def check_members(names, expected):
    seen = set()
    for name in names:
        require(name in expected, f'Unexpected bundle file: {name}')
        require(name not in seen, f'Duplicate bundle file: {name}')
        seen.add(name)
    missing = expected.keys() - seen
    if missing:
        raise ValueError(f'Missing bundle file: {min(missing)}')


def verify_payload(root, bundle, exclude_registry=False):
    files = dict(payload_files(root, exclude_registry))
    check_members(files, bundle['files'])
    for name, path in files.items():
        check_hash(path, bundle['files'][name])


def check_archive(path, bundle):
    require(path.is_file() and not path.is_symlink(), f'Missing bundle archive: {path}')
    require(path.stat().st_size == bundle['bytes'], f'Bundle size mismatch: {path}')
    check_hash(path, bundle['sha256'])


def verify_build_pins(manifest, payload):
    """Reconcile distribution hashes with the compiler's existing file pins."""
    files = manifest['bundle']['files']
    snapshot = manifest['registrySnapshot']['files']

    def pin(name, expected):
        if name in files:
            require(files[name] == expected, f'Build and bundle SHA-256 differ: {name}')
        elif name.startswith('registry/') and name[len('registry/'):] in snapshot:
            require(snapshot[name[len('registry/'):]] == expected, f'Build and registry SHA-256 differ: {name}')
        else:
            check_hash(ROOT / payload_name(name), expected)

    release = manifest['releaseId']
    revision = payload / 'releases' / release / 'source-revision.txt'
    require(revision.read_text(encoding='utf-8').strip() == manifest['sourceRevision'],
            f'Source revision differs: {revision}')
    for name in NOTICES:
        check_hash(ROOT / 'releases' / release / name, files[name])
        require(files[name] == snapshot[name], f'Registry attribution differs: {name}')
    require('allocations.jsonl' in snapshot, 'Missing allocation ledger in registry snapshot')
    for name, expected in manifest['sources'].items():
        pin(name, expected)
    for record in ('lexCut', 'credits'):
        pin(manifest[record]['path'], manifest[record]['sha256'])
    for record in ('idMap', 'transitionMap'):
        check_hash(ROOT / payload_name(manifest[record]['path']), manifest[record]['sha256'])
    for name, binary in manifest['binaries'].items():
        path = payload_name(f'releases/{release}/{name}')
        require(files[path] == binary['sha256'], f'Binary pin differs: {name}')
        require((payload / path).stat().st_size == binary['bytes'], f'Binary size differs: {name}')
    for name, expected in manifest['builder']['sources'].items():
        version = manifest['builder']['version']
        check_hash(ROOT / 'tools' / f'frozen_v{version}' / payload_name(name), expected)
    for shard, digest in manifest['acceptedBatches'].items():
        band = shard.split('-', 1)[0]
        pin(f'catalog/{band}/drafts/{shard}.jsonl', digest)
    for tree in manifest['audit']:
        prefix = tree['path'] + '/'
        records = [f'{files[name]}\t{name[len(prefix):]}\n' for name in sorted(files) if name.startswith(prefix)]
        require(len(records) == tree['files'] and
                hashlib.sha256(''.join(records).encode()).hexdigest() == tree['sha256'],
                f"Audit tree differs: {tree['path']}")

    def json_digest(value):
        canonical = json.dumps(value, ensure_ascii=False, separators=(',', ':')).encode()
        return hashlib.sha256(canonical).hexdigest()

    sources = dict(batches=manifest['acceptedBatches'], sources=manifest['sources'])
    require(json_digest(sources) == manifest['catalogSourceSha256'], 'Catalog source digest differs')
    parent = manifest['parent']
    pin(parent['source'], parent['sha256'])
    pin(parent['manifest'], parent['manifestSha256'])
    source = payload / payload_name(parent['source'])
    require(json_digest(json.loads(source.read_bytes())) == parent['catalogDigest'],
            f'Parent catalog digest differs: {source}')


@contextmanager
def cache_lock(release):
    CACHE.mkdir(exist_ok=True)
    with (CACHE / ('.' + release + '.lock')).open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        yield


def download(bundle, root):
    root.mkdir()
    archive = root / ARCHIVE
    with urlopen(bundle['url'], timeout=60) as response, archive.open('xb') as output:
        shutil.copyfileobj(response, output)
    check_archive(archive, bundle)
    with zipfile.ZipFile(archive) as packed:
        check_members(packed.namelist(), bundle['files'])
        for entry in packed.infolist():
            path = root / payload_name(entry.filename)
            path.parent.mkdir(parents=True, exist_ok=True)
            with packed.open(entry) as src, path.open('xb') as dest:
                shutil.copyfileobj(src, dest)
    verify_payload(root, bundle)


def install(release, manifest, repair):
    bundle, snapshot = manifest['bundle'], manifest['registrySnapshot']
    require(all(name.split('/')[0] != 'registry' for name in bundle['files']),
            'The registry directory is reserved for the snapshot')
    target = CACHE / release
    with tempfile.TemporaryDirectory(dir=CACHE, prefix=f'.{release}-') as stage:
        if target.exists() and not repair:
            check_archive(target / ARCHIVE, bundle)
            verify_payload(target, bundle, exclude_registry=True)
            verify_build_pins(manifest, target)
            registry = target / 'registry'
            if registry.exists():
                check_archive(registry / ARCHIVE, snapshot)
                verify_payload(registry, snapshot)
            else:
                # A checkout that fetched the original v1 needs only the additional asset.
                staged_registry = Path(stage) / 'registry'
                download(snapshot, staged_registry)
                staged_registry.rename(registry)
            print(f'Verified bundle and registry snapshot: {target}')
            return

        payload = Path(stage) / 'payload'
        download(bundle, payload)
        download(snapshot, payload / 'registry')
        verify_build_pins(manifest, payload)

        # Only replace a damaged cache once its replacement is fully verified.
        backup = Path(stage) / 'prior'
        try:
            if target.exists():
                target.rename(backup)
            payload.rename(target)
        finally:
            if backup.exists() and not target.exists():
                backup.rename(target)
    print(f'Installed and verified bundle and registry snapshot in {target}')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('release', help='release ID, e.g. v1')
    parser.add_argument('--repair', action='store_true', help='download again and replace the release cache')
    args = parser.parse_args()
    try:
        _, manifest = release_manifest(args.release)
        with cache_lock(args.release):
            install(args.release, manifest, args.repair)
    except (OSError, ValueError, KeyError, zipfile.BadZipFile) as error:
        parser.exit(1, f'{error}\n')


if __name__ == '__main__':
    main()
