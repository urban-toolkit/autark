"""Check Urban Chronicles parcel counts and geometry references across all boroughs."""
from argparse import ArgumentParser
from collections import Counter
import gzip
import json
from pathlib import Path

import duckdb


def validate(root: Path) -> None:
    if not __debug__:
        raise RuntimeError("Run validation with Python assertions enabled.")
    manifest = json.loads((root / 'manifest.json').read_text())
    years = list(range(2011, 2026))
    assert [release['year'] for release in manifest['releaseDetails']] == years
    expected = {release['year']: release['rows'] for release in manifest['releaseDetails']}
    by_borough = {borough['id']: Counter() for borough in manifest['boroughs']}
    bytes_by_borough = Counter()
    geometry_by_borough = Counter()
    max_geometry_shard = max_parquet = 0
    with duckdb.connect(config={'threads': 4}) as db:
        for region in manifest['regions']:
            if not region['detail']:
                continue
            folder = root / region['id']
            borough = region['borough']
            parquet = folder / 'lots.parquet'
            max_parquet = max(max_parquet, parquet.stat().st_size)
            bytes_by_borough[borough] += sum(path.stat().st_size for path in folder.iterdir())
            index = json.loads((folder / 'index.json').read_text())
            history = {(row['block'], row['year']): row['lots'] for row in index['history']}
            groups = db.execute('''
                SELECT block, year, count(*), count(DISTINCT bbl)
                FROM read_parquet(?) GROUP BY block, year
            ''', [str(parquet)]).fetchall()
            assert {(block, year): count for block, year, count, _ in groups} == history, region
            assert all(count == unique for _, _, count, unique in groups), region
            for _, year, count, _ in groups:
                by_borough[borough][year] += count
            shapes = set()
            for filename in sorted(set(index['shapes'].values())):
                path = folder / filename
                max_geometry_shard = max(max_geometry_shard, path.stat().st_size)
                with gzip.open(path, 'rt') as handle:
                    collection = json.load(handle)
                for feature in collection['features']:
                    identifier = feature['properties']['id']
                    block = feature['properties']['block']
                    assert index['shapes'][str(block)] == filename, (region, block)
                    assert feature['geometry']['type'] in ('Polygon', 'MultiPolygon'), identifier
                    assert (block, identifier) not in shapes, identifier
                    shapes.add((block, identifier))
            references = db.execute('''
                SELECT block, geometry_id, min(year), max(year), count(*)
                FROM read_parquet(?) WHERE geometry_id IS NOT NULL
                GROUP BY block, geometry_id
            ''', [str(parquet)]).fetchall()
            assert shapes == {(block, identifier) for block, identifier, *_ in references}, region
            assert all(int(identifier.rsplit('-', 1)[1]) == first and last - first + 1 == count
                       for _, identifier, first, last, count in references), region
            geometry_by_borough[borough] += len(shapes)
            if not bytes_by_borough[borough]:
                raise AssertionError(region)
    assert sum(by_borough.values(), Counter()) == expected
    assert all(sorted(counts) == years for counts in by_borough.values())
    assert sum(geometry_by_borough.values()) == manifest['geometryVersions']
    for borough, counts in by_borough.items():
        print(f'{borough} {sum(counts.values()):,} observations, {geometry_by_borough[borough]:,} geometry versions, {bytes_by_borough[borough]/1e6:.2f} MB')
    print(f'Total: {sum(expected.values()):,} observations, {sum(geometry_by_borough.values()):,} geometry versions')
    print(f'Overview: {sum((root / name).stat().st_size for name in ("manifest.json", "neighborhoods.json.gz")):,} bytes')
    print(f'Largest Parquet file: {max_parquet:,} bytes')
    print(f'Largest geometry shard: {max_geometry_shard:,} bytes')
    print(f'Dataset size: {sum(path.stat().st_size for path in root.rglob("*") if path.is_file()):,} bytes')


if __name__ == "__main__":
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path, help="Dataset directory containing manifest.json")
    validate(parser.parse_args().directory)
