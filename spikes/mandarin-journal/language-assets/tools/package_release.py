"""Package a prepared language-asset cache and add its distribution pins to the manifest."""
import argparse
import hashlib
import json
from pathlib import Path
import tempfile
import zipfile

from fetch_release import (CACHE, NOTICES, cache_lock, check_members, payload_files,
                           release_manifest, require, sha256, verify_build_pins)

REPOSITORY = 'https://github.com/swimj/chinese-study-app'


def package(release, manifest_path, manifest):
    filename = f'mandarin-journal-language-assets-{release}.zip'
    url = f'{REPOSITORY}/releases/download/journal-language-assets-{release}/{filename}'
    paths = dict(payload_files(CACHE / release))
    for name in NOTICES:
        paths[name] = manifest_path.parent / name
    existing = manifest.get('bundle')
    if existing:
        check_members(paths, existing['files'])
    out = CACHE / 'packages'
    out.mkdir(exist_ok=True)
    # Fixed member order, timestamp and file mode keep packaging independent of the checkout.
    with tempfile.TemporaryDirectory(dir=out) as tmp:
        archive = Path(tmp) / filename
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
        verify_build_pins(manifest, hashes, CACHE / release)
        bundle = dict(url=url, bytes=archive.stat().st_size, sha256=sha256(archive), files=hashes)
        require(existing is None or existing == bundle,
                'Bundle differs from the published manifest. Use a new release ID for changed data.')
        if not existing:
            manifest['bundle'] = bundle
            updated = Path(tmp) / 'manifest.json'
            updated.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
            updated.replace(manifest_path)
        archive.replace(out / filename)
    print(f"{out / filename}\n{bundle['bytes']} bytes, SHA-256 {bundle['sha256']}")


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
