#!/usr/bin/env python3
"""Generate the local Autark case-study dataset from the original Urban Pulse Flickr CSVs."""

import argparse
import csv
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

SCRIPTS = Path(__file__).resolve().parent
DEFAULT_OUTPUT = SCRIPTS.parents[1] / '.cache' / 'urban-pulse-original'
CITY_BOUNDS = {
    'nyc': ('New York City', 'NYC', (40.6746, -74.0492, 40.8941, -73.8769)),
    'sf': ('San Francisco', 'SF', (37.6542, -122.534, 37.8361, -122.344)),
}


def convert_events(source, target, bounds):
    """Convert headerless latitude,longitude,epoch rows, retaining all in-bounds events."""
    south, west, north, east = bounds
    total = kept = 0
    first = last = None
    with source.open(newline='', encoding='utf-8') as stream, target.open('w', newline='', encoding='utf-8') as output:
        writer = csv.writer(output, lineterminator='\n')
        writer.writerow(['timestamp', 'latitude', 'longitude'])
        for total, row in enumerate(csv.reader(stream), 1):
            try:
                lat, lon, epoch = row
                latitude, longitude = float(lat), float(lon)
                if not (-90 <= latitude <= 90 and -180 <= longitude <= 180):
                    raise ValueError('invalid WGS84 coordinates')
                timestamp = datetime.fromtimestamp(int(epoch), timezone.utc)
            except (ValueError, OverflowError, OSError) as exc:
                raise ValueError(f'{source}:{total}: {exc}') from exc
            if not (south <= latitude <= north and west <= longitude <= east):
                continue
            iso = timestamp.isoformat(timespec='seconds').replace('+00:00', 'Z')
            writer.writerow([iso, lat, lon])
            kept += 1
            first = iso if first is None else min(first, iso)
            last = iso if last is None else max(last, iso)
    if not kept:
        raise ValueError(f'{source}: no events inside the Urban Pulse bounds')
    return {'source_rows': total, 'in_bounds_rows': kept, 'outside_bounds_rows': total - kept,
            'first_timestamp': first, 'last_timestamp': last}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('nyc', type=Path, help='Original flickr_nyc.csv')
    parser.add_argument('sf', type=Path, help='Original flickr_sf.csv')
    parser.add_argument('--output-dir', type=Path, default=DEFAULT_OUTPUT, help='New directory for the app assets')
    args = parser.parse_args()
    if args.output_dir.exists():
        parser.error(f'output directory already exists: {args.output_dir}')

    manifest = {
        'version': 1,
        'notice': 'Original Urban Pulse Flickr data · UTC bins · Original study bounds',
        'heatmap': {'rows': 128, 'columns': 128, 'nearDistanceMapUnits': 650,
                    'smoothingSigma': 2.4, 'maxCountDomain': 2500},
        'datasets': [],
    }
    provenance = {'source': 'Original Urban Pulse Flickr CSVs supplied locally',
                  'time_zone': 'UTC', 'pulse_pipeline': 'Python/TTK, per-bin maxima without legacy caps',
                  'cities': {}}
    with tempfile.TemporaryDirectory(prefix='urban-pulse-import-') as directory:
        staging = Path(directory)
        for city, (label, short_label, bounds) in CITY_BOUNDS.items():
            source = getattr(args, city)
            events = staging / f'{city}-events.csv'
            features = staging / f'{city}-features.json'
            grids = staging / f'{city}-grids.npz'
            topology = staging / city
            stats = convert_events(source, events, bounds)
            print(f'{label}: retained {stats["in_bounds_rows"]:,} of {stats["source_rows"]:,} events', flush=True)
            for script, *arguments in (
                ('scalars.py', events, '--bounds', *map(str, bounds), '--timezone', 'UTC', '--output', grids),
                ('topology_ttk.py', grids, '--output-dir', topology),
                ('export_autark.py', topology / 'flickr-features.json', features),
            ):
                subprocess.run([sys.executable, SCRIPTS / script, *arguments], check=True)
            south, west, north, east = bounds
            manifest['datasets'].append({
                'id': city, 'label': label, 'shortLabel': short_label, 'timeZone': 'UTC',
                'bounds': [west, south, east, north], 'pulseFile': features.name, 'eventsFile': events.name,
                'coverage': {'start': stats['first_timestamp'][:10], 'end': stats['last_timestamp'][:10],
                             'resolutions': ['hour', 'dayOfWeek', 'month']},
            })
            provenance['cities'][city] = {
                'source_file': source.name, 'source_sha256': hashlib.sha256(source.read_bytes()).hexdigest(),
                'pulse_count': len(json.loads(features.read_text(encoding='utf-8'))['features']), **stats,
            }
        args.output_dir.mkdir(parents=True)
        for dataset in manifest['datasets']:
            for key in ('pulseFile', 'eventsFile'):
                shutil.move(staging / dataset[key], args.output_dir / dataset[key])
        for name, data in [('provenance', provenance), ('manifest', manifest)]:
            (args.output_dir / f'{name}.json').write_text(json.dumps(data, indent=2) + '\n', encoding='utf-8')
    print(f'Wrote the local Urban Pulse dataset to {args.output_dir}')


if __name__ == '__main__':
    main()
