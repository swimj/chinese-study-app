"""Transport and cache regressions, using a local archive in place of GitHub."""
import hashlib
from pathlib import Path
import shutil
import tempfile
import unittest
from unittest.mock import patch
import zipfile

import fetch_release as fetch


class ReleaseCacheTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        base = Path(tmp.name)
        self.cache = base / 'cache'
        self.cache.mkdir()
        self.asset = base / 'release.zip'
        self.name = 'lex/candidates/30000.tsv'
        with zipfile.ZipFile(self.asset, 'w') as archive:
            archive.writestr(self.name, b'frozen\n')
        self.bundle = {
            'url': self.asset.as_uri(),
            'sha256': fetch.sha256(self.asset),
            'bytes': self.asset.stat().st_size,
            'files': {self.name: hashlib.sha256(b'frozen\n').hexdigest()},
        }
        self.member = self.cache / 'v1' / self.name
        self.registry = base / 'registry.zip'
        with zipfile.ZipFile(self.registry, 'w') as archive:
            archive.writestr('allocations.jsonl', b'issued\n')
        self.snapshot = {
            'url': self.registry.as_uri(), 'bytes': self.registry.stat().st_size,
            'sha256': fetch.sha256(self.registry),
            'files': {'allocations.jsonl': hashlib.sha256(b'issued\n').hexdigest()},
        }
        self.allocations = self.cache / 'v1/registry/allocations.jsonl'
        for mock in (patch.object(fetch, 'CACHE', self.cache), patch.object(fetch, 'verify_build_pins')):
            mock.start()
            self.addCleanup(mock.stop)

    def install(self, repair=False):
        fetch.install('v1', {'bundle': self.bundle, 'registrySnapshot': self.snapshot}, repair)

    def test_verify_offline_and_repair(self):
        self.install()
        modified_at = self.member.stat().st_mtime_ns
        with patch.object(fetch, 'urlopen', side_effect=AssertionError('unexpected network access')):
            self.install()
            self.assertEqual(self.member.stat().st_mtime_ns, modified_at)
            self.member.write_bytes(b'broken\n')
            with self.assertRaisesRegex(ValueError, 'SHA-256 mismatch: .*30000.tsv'):
                self.install()
            self.member.unlink()
            with self.assertRaisesRegex(ValueError, 'Missing bundle file: lex/candidates/30000.tsv'):
                self.install()
        self.install(repair=True)
        self.assertEqual(self.member.read_bytes(), b'frozen\n')

    def test_bad_download_preserves_cache(self):
        self.install()
        self.asset.write_bytes(b'bad download')
        with self.assertRaisesRegex(ValueError, 'Bundle size mismatch'):
            self.install(repair=True)
        self.install()

    def test_existing_v1_downloads_only_the_snapshot(self):
        self.install()
        shutil.rmtree(self.allocations.parent)
        self.asset.unlink()
        self.install()
        self.assertEqual(self.allocations.read_bytes(), b'issued\n')

    def test_snapshot_verified_offline_and_repaired(self):
        self.install()
        self.allocations.write_bytes(b'wrong\n')
        with patch.object(fetch, 'urlopen', side_effect=AssertionError('unexpected network access')):
            with self.assertRaisesRegex(ValueError, 'SHA-256 mismatch: .*allocations.jsonl'):
                self.install()
        self.install(repair=True)
        self.assertEqual(self.allocations.read_bytes(), b'issued\n')

    def test_invalid_snapshot_preserves_both_installed_assets(self):
        self.install()
        self.registry.write_bytes(b'interrupted')
        with self.assertRaisesRegex(ValueError, 'size mismatch'):
            self.install(repair=True)
        self.install()
        shutil.rmtree(self.cache / 'v1')
        with self.assertRaisesRegex(ValueError, 'size mismatch'):
            self.install()
        self.assertFalse((self.cache / 'v1').exists())

    def test_interrupted_repair_restores_verified_install(self):
        self.install()
        rename = Path.rename

        def interrupted(source, target):
            if source.name == 'payload':
                raise KeyboardInterrupt
            return rename(source, target)

        with patch.object(Path, 'rename', interrupted), self.assertRaises(KeyboardInterrupt):
            self.install(repair=True)
        with patch.object(fetch, 'urlopen', side_effect=AssertionError('unexpected download')):
            self.install()

    def test_bad_member_or_archive_is_never_installed(self):
        self.bundle['sha256'] = '0' * 64
        with self.assertRaisesRegex(ValueError, 'SHA-256 mismatch'):
            self.install()
        self.bundle['sha256'] = fetch.sha256(self.asset)
        self.bundle['files'][self.name] = '0' * 64
        with self.assertRaisesRegex(ValueError, 'SHA-256 mismatch: .*30000.tsv'):
            self.install()
        del self.bundle['files'][self.name]
        with self.assertRaisesRegex(ValueError, 'Unexpected bundle file: lex/candidates/30000.tsv'):
            self.install()
        self.assertFalse((self.cache / 'v1').exists())


if __name__ == '__main__':
    unittest.main()
