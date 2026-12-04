#!/usr/bin/env python3
"""Compute the unfiltered density scalar grids of the original Urban Pulse."""
# Derived from VIDA-NYU/urban-pulse; see UPSTREAM-LICENSE.md.
from __future__ import annotations

import argparse
import csv
from datetime import datetime, timezone
import json
import math
from pathlib import Path
from zoneinfo import ZoneInfo
import numpy as np

ZOOM = 2**22
RESOLUTIONS = [("ALL", 1), ("HOUR", 24), ("DAYOFWEEK", 7), ("MONTH", 12)]


def project(lat, lon):
    return ((lon + 180) / 360 * 256 * ZOOM,
            (math.pi - math.atanh(math.sin(math.radians(lat)))) / math.pi * 128 * ZOOM)


def compute(path, bounds, tz):
    south, west, north, east = bounds
    if not (-90 < south < north < 90 and -180 <= west < east <= 180):
        raise ValueError("Bounds must be south west north east in WGS84")
    x0, y_bottom = project(south, west)
    x1, y_top = project(north, east)
    ground_resolution = math.cos(math.radians((south + north) / 2)) * 6378137 * 2 * math.pi / (2**30)
    cell = 50.0 / ground_resolution
    width, height = math.ceil((x1 - x0) / cell), math.ceil((y_bottom - y_top) / cell)
    grid = np.zeros((44, height, width), dtype=np.float64)
    cutoff = float(np.float32(100 / ground_resolution))
    radius = math.ceil(float(np.float32(500 / ground_resolution)) / cell)
    zone = ZoneInfo(tz)
    count = 0
    with path.open(newline='', encoding='utf-8') as stream:
        for line, row in enumerate(csv.DictReader(stream), 2):
            try:
                lat, lon = float(row['latitude']), float(row['longitude'])
                dt = datetime.fromisoformat(row['timestamp'].replace('Z', '+00:00'))
                if dt.tzinfo is None or not math.isfinite(lat) or not math.isfinite(lon):
                    raise ValueError('timestamp must include a timezone and coordinates must be finite')
                if not (south <= lat <= north and west <= lon <= east):
                    raise ValueError('coordinates fall outside bounds')
            except (KeyError, ValueError) as exc:
                raise ValueError(f'{path}:{line}: {exc}') from exc
            local = dt.astimezone(zone)
            x, y = project(lat, lon)
            cx, cy = int((x - x0) / cell), int((y - y_top) / cell)
            xs = np.arange(max(0, cx-radius), min(width-1, cx+radius)+1)
            ys = np.arange(max(0, cy-radius), min(height-1, cy+radius)+1)
            if not len(xs) or not len(ys):
                continue
            dx = x - (x0 + cell * (xs + .5))
            dy = y - (y_top + cell * (ys + .5))
            weights = np.exp(-(dy[:, None]**2 + dx[None, :]**2) / float(np.float32(cutoff) * np.float32(cutoff)))
            sl = np.ix_(ys, xs)
            for index in (0, 1+local.hour, 25+local.weekday(), 32+local.month-1):
                grid[index][sl] += weights
            count += 1
    return grid[:, ::-1, :], count


def compare(reference, grids, rtol=1e-8, atol=1e-9):
    records=[]; index=0
    for resolution, length in RESOLUTIONS:
        for bin_index in range(length):
            path=reference / f'flickr_{resolution}_{bin_index}.scalars'
            with path.open() as f:
                width, height = map(int, f.readline().split(',')); f.readline(); f.readline()
                values = np.fromiter((float(x) for x in f), dtype=np.float64, count=width*height).reshape(height,width)
            actual=grids[index]; index += 1
            if actual.shape != values.shape: raise ValueError(f'Grid dimensions differ for {path}')
            diff=np.abs(actual-values)
            records.append({'resolution':resolution, 'bin':bin_index, 'max_absolute_error':float(diff.max()),
                            'mismatches':int(np.count_nonzero(diff > atol + rtol*np.abs(values)))})
    return {'grids':len(records), 'cells':int(grids.size), 'atol':atol, 'rtol':rtol,
            'max_absolute_error':max(x['max_absolute_error'] for x in records),
            'mismatches':sum(x['mismatches'] for x in records), 'details':records}


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('events',type=Path); p.add_argument('--bounds',type=float,nargs=4,required=True,metavar=('S','W','N','E'))
    p.add_argument('--timezone',required=True); p.add_argument('--output',type=Path,required=True)
    p.add_argument('--reference',type=Path)
    args=p.parse_args(); grids,count=compute(args.events,args.bounds,args.timezone)
    np.savez_compressed(args.output, grids=grids, bounds=args.bounds, timezone=args.timezone, event_count=count)
    if args.reference:
        report=compare(args.reference,grids)
        print(json.dumps({k:v for k,v in report.items() if k!='details'},indent=2))
        if report['mismatches']: raise SystemExit(1)
    else: print(f'Wrote {grids.shape[0]} grids from {count} events to {args.output}')

if __name__ == '__main__': main()
