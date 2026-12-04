#!/usr/bin/env python3
"""Convert Urban Pulse/TTK features to the Autark case-study format."""
import argparse
import json
from pathlib import Path


def convert(source):
    features = []
    resolutions = {'HOUR': 'hour', 'DAYOFWEEK': 'dayOfWeek', 'MONTH': 'month'}
    for pulse in source['features']:
        vertices = pulse['gridIndex']
        if not vertices or len(vertices) != len(pulse['latLng']):
            raise ValueError('Each pulse must have matching grid vertices and coordinates')
        beats = {}
        ranks = {}
        for original, target in resolutions.items():
            series = pulse['resolutions'][original]
            beats[target] = {'fn': series['fn'], 'rawFn': series['scalars'],
                             'maxTime': series['maxTime'], 'sigMaxTime': series['sigMaxTime']}
            ranks[target] = [series['maxRank'], series['fnRank'], series['sigRank']]
        features.append({'id': str(min(vertices)), 'name': f"Flickr pulse {min(vertices)}",
                         'latLng': pulse['latLng'][vertices.index(min(vertices))],
                         'overallRank': pulse['rank'], 'rankByResolution': ranks, 'beats': beats})
    if len({feature['id'] for feature in features}) != len(features):
        raise ValueError('Pulse vertex groups must not overlap')
    return {'features': features}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    result = convert(json.loads(args.source.read_text(encoding='utf-8')))
    args.output.write_text(json.dumps(result, separators=(',', ':')) + '\n', encoding='utf-8')
    print(f"Wrote {len(result['features'])} pulses to {args.output}")


if __name__ == '__main__':
    main()
