"""Show exact indexed lookups for the two first-release boundary controls."""
import argparse
import sqlite3
from contextlib import closing
from pathlib import Path

from build_release import LOOKUP, RELEASE
from catalog_shards import ROOT, check


def check_controls(bundle):
    def open_readonly(filename):
        uri = (bundle/filename).resolve().as_uri() + '?mode=ro&immutable=1'
        return sqlite3.connect(uri, uri=True)

    with closing(open_readonly('lex.sqlite')) as lex, closing(open_readonly('catalog.sqlite')) as catalog:
        for form in ('回答', '学会'):
            member = lex.execute('SELECT rank FROM forms WHERE form=? COLLATE BINARY', (form,)).fetchone()
            cards = catalog.execute(LOOKUP, (form,)).fetchall()
            check(member is not None and cards, 'Missing membership or cards for ' + form)
            print(f'{form} (lex rank {member[0]})')
            for _, _, pinyin, sense_id, _, label, _ in cards:
                print(f'  {sense_id}  {pinyin}  {label}')
        plan = [r[3] for r in catalog.execute('EXPLAIN QUERY PLAN ' + LOOKUP, ('回答',))]
        check(any('SEARCH f USING PRIMARY KEY (form=?)' in detail for detail in plan) and
              not any('TEMP B-TREE' in detail for detail in plan), plan)
        print('\n'.join(plan))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('bundle', nargs='?', type=Path, default=ROOT/'releases'/RELEASE)
    check_controls(parser.parse_args().bundle)
