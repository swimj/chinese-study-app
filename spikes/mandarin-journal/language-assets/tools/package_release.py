"""Package a prepared language bundle and registry snapshot and pin both in the manifest."""
import argparse
import hashlib
import json
from pathlib import Path
import tempfile
import zipfile

from fetch_release import (CACHE, NOTICES, cache_lock, check_members, payload_files,
                           release_manifest, require, sha256, verify_build_pins)
from release_identity import verify as verify_identity

REPOSITORY = 'https://github.com/swimj/chinese-study-app'


def pack_archive(archive, paths, release, existing):
    if existing:
        check_members(paths, existing['files'])
    # Fix member order, timestamps and file modes so a checkout can reproduce the asset.
    hashes = {}
    with zipfile.ZipFile(archive, 'w') as packed:
        for name, path in sorted(paths.items()):
            entry = zipfile.ZipInfo(name)
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            entry.compress_type = zipfile.ZIP_DEFLATED
            data = path.read_bytes()
            packed.writestr(entry, data)
            hashes[name] = hashlib.sha256(data).hexdigest()
    url = f'{REPOSITORY}/releases/download/journal-language-assets-{release}/{archive.name}'
    pin = dict(url=url, bytes=archive.stat().st_size, sha256=sha256(archive), files=hashes)
    require(existing is None or existing == pin,
            f'{archive.name} differs from the published manifest. Use a new release ID for changed data.')
    return pin


def package(release, manifest_path, manifest):
    payload = CACHE / release
    bundle = dict(payload_files(payload, exclude_registry=True))
    registry = dict(payload_files(payload / 'registry'))
    for name in NOTICES:
        for files in (bundle, registry):
            files[name] = manifest_path.parent / name
    out = CACHE / 'packages'
    out.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=out) as tmp:
        pins = {}
        for field, label, paths in [('bundle', 'assets', bundle), ('registrySnapshot', 'registry', registry)]:
            archive = Path(tmp) / f'mandarin-journal-language-{label}-{release}.zip'
            pins[field] = pack_archive(archive, paths, release, manifest.get(field))
        updated = dict(manifest, **pins)
        verify_build_pins(updated, payload)
        verify_identity(updated, payload)
        for archive in sorted(Path(tmp).glob('*.zip')):
            print(f'{out / archive.name}\n{archive.stat().st_size} bytes, SHA-256 {sha256(archive)}')
            archive.replace(out / archive.name)
        if manifest != updated:
            path = Path(tmp) / 'manifest.json'
            path.write_text(json.dumps(updated, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
            path.replace(manifest_path)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('release', help='release ID, e.g. v1')
    args = parser.parse_args()
    try:
        path, manifest = release_manifest(args.release)
        with cache_lock(args.release):
            package(args.release, path, manifest)
    except (OSError, ValueError, KeyError) as error:
        parser.exit(1, f'{error}\n')


if __name__ == '__main__':
    main()
