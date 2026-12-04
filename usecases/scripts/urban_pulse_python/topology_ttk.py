#!/usr/bin/env python3
"""TTK split trees and the original branch simplification for Urban Pulse.

Produces ts-*.txt intermediates for combine.py. Equivalence must be checked
against the original implementation for each dataset; see README.md.
"""
# Derived from VIDA-NYU/urban-pulse; see UPSTREAM-LICENSE.md.
from __future__ import annotations
import argparse
from collections import defaultdict
import math
from pathlib import Path
import sys
import numpy as np
from vtkmodules.util.numpy_support import numpy_to_vtk, numpy_to_vtkIdTypeArray
from vtkmodules.vtkCommonCore import vtkPoints
from vtkmodules.vtkCommonDataModel import vtkCellArray, vtkUnstructuredGrid, VTK_TRIANGLE
from topologytoolkit import ttkMergeTree
from simplify import simplify
from combine import RESOLUTIONS, combine, compare
import json


def mesh(width, height):
    ys, xs = np.indices((height-1, width-1))
    vertices = (ys*width + xs).ravel()
    triangles = np.empty((len(vertices)*2, 3), dtype=np.int64)
    triangles[0::2] = np.stack([vertices, vertices+1, vertices+1+width], axis=1)
    triangles[1::2] = np.stack([vertices, vertices+1+width, vertices+width], axis=1)
    coords = np.zeros((width*height, 3), dtype=np.float32)
    coords[:,0] = np.tile(np.arange(width), height)
    coords[:,1] = np.repeat(np.arange(height), width)
    points = vtkPoints(); points.SetData(numpy_to_vtk(coords, deep=True))
    cells = vtkCellArray()
    cells.SetData(numpy_to_vtkIdTypeArray(np.arange(0, triangles.size+1, 3, dtype=np.int64), deep=True),
                  numpy_to_vtkIdTypeArray(triangles.ravel(), deep=True))
    grid = vtkUnstructuredGrid(); grid.SetPoints(points); grid.SetCells(VTK_TRIANGLE, cells)
    return grid


def persistence_maxima(grid, values):
    # Constant fields have a single maximum under the original vertex ordering.
    if np.all(values == values.flat[0]):
        return [(int(values.size - 1), 0.0)]
    array = numpy_to_vtk(np.ascontiguousarray(values.ravel()), deep=True)
    array.SetName('density'); grid.GetPointData().SetScalars(array); grid.Modified()
    algorithm = ttkMergeTree(); algorithm.SetThreadNumber(1); algorithm.SetTreeType(1)
    algorithm.SetInputData(grid); algorithm.SetInputArrayToProcess(0, 0, 0, 0, 'density'); algorithm.Update()
    node_data = algorithm.GetOutputDataObject(0).GetPointData()
    arc_data = algorithm.GetOutputDataObject(1).GetCellData()
    ids = node_data.GetArray('NodeId'); vertex = node_data.GetArray('VertexId')
    scalar = node_data.GetArray('Scalar'); kind = node_data.GetArray('CriticalType')
    low = arc_data.GetArray('upNodeId'); high = arc_data.GetArray('downNodeId')
    if any(x is None for x in (ids, vertex, scalar, kind, low, high)):
        raise RuntimeError('TTK returned an invalid split tree')
    raw = [(int(ids.GetTuple1(i)), int(vertex.GetTuple1(i)),
            np.float32(scalar.GetTuple1(i)), int(kind.GetTuple1(i)))
           for i in range(ids.GetNumberOfTuples())]
    raw.sort(key=lambda item: (item[2], item[1]))
    lookup = {node_id: i for i, (node_id, _, _, _) in enumerate(raw)}
    nodes = [(vertex_id, value, 1 if typ == 0 else (3 if typ == 3 else 2))
             for _, vertex_id, value, typ in raw]
    arcs = [(lookup[int(low.GetTuple1(i))], lookup[int(high.GetTuple1(i))])
            for i in range(low.GetNumberOfTuples())]
    arcs.sort(key=lambda arc: nodes[arc[1]][0])
    return simplify(nodes, arcs)


def local_maximum_times(grids, vertices):
    """Find positive spatial peaks at pulse vertices on the triangulated mesh."""
    _, height, width = grids.shape
    times = set()
    for vertex in vertices:
        y, x = divmod(vertex, width)
        values = grids[:, y, x]
        is_maximum = values > 0
        # The triangulation connects horizontal, vertical, and lower-left to upper-right vertices.
        for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1), (1, 1), (-1, -1)):
            nx, ny = x + dx, y + dy
            if 0 <= nx < width and 0 <= ny < height:
                neighbor = grids[:, ny, nx]
                # Use vertex ordering to break equal-value ties, as in the split tree.
                is_maximum &= values >= neighbor if vertex > ny * width + nx else values > neighbor
        times.update(np.flatnonzero(is_maximum).tolist())
    return times


def get_series(grids, trace=None, *, legacy_maxima_caps=False):
    if grids.ndim != 3 or grids.shape[0] != sum(RESOLUTIONS.values()):
        raise ValueError('Expected exactly 44 grids in ALL/HOUR/DAYOFWEEK/MONTH order')
    height,width = grids.shape[1:]
    raw = grids.astype(np.float32)
    norm = raw.copy(); start=0
    for n in RESOLUTIONS.values():
        maximum = norm[start:start+n].max()
        if maximum: norm[start:start+n] /= maximum
        start += n
    all_times = defaultdict(set)
    sig_times = defaultdict(set)
    legacy_all_limit = None
    legacy_sig_limit = 10
    for i, values in enumerate(norm):
        maxima = persistence_maxima(mesh(width, height), values)
        significant = maxima[:10]
        if legacy_maxima_caps:
            legacy_all_limit = len(maxima) if legacy_all_limit is None else min(legacy_all_limit, len(maxima))
            legacy_sig_limit = min(legacy_sig_limit, len(maxima))
            maxima = maxima[:legacy_all_limit]
            significant = maxima[:legacy_sig_limit]
        if trace is not None:
            trace.append({'all': [v for v, _ in maxima], 'significant': [v for v, _ in significant]})
        for v, _ in maxima:
            all_times[v].add(i)
        for v, _ in significant:
            sig_times[v].add(i)
        print(f'Computed topology {i+1}/{len(norm)}: {len(maxima)} maxima, {len(significant)} significant',
              file=sys.stderr, flush=True)
    vertices = sorted(sig_times)
    parents={v:v for v in vertices}
    def find(v):
        while parents[v] != v:
            parents[v] = parents[parents[v]]; v=parents[v]
        return v
    def union(a,b):
        a,b=find(a),find(b)
        if a!=b: parents[b]=a
    seen=set()
    for v in vertices:
        x,y=v%width,v//width
        for dx in range(-2,3):
            for dy in range(-1,2):
                xx,yy=x+dx,y+dy
                if 0<=xx<width and 0<=yy<height and (other:=xx+yy*width) in seen: union(v,other)
        seen.add(v)
    groups=defaultdict(list)
    for v in vertices: groups[find(v)].append(v)
    pulses=[]
    for group in groups.values():
        a=set().union(*(all_times[v] for v in group)); s=set().union(*(sig_times[v] for v in group))
        if not legacy_maxima_caps:
            a.update(local_maximum_times(raw, group))
        index=np.asarray(group)
        vals=norm.reshape(len(norm),-1)[:,index].max(axis=1)
        scalars=raw.reshape(len(raw),-1)[:,index].max(axis=1)
        pulses.append((group,a,s,vals,scalars))
    return pulses


def write_series(folder, name, pulses, shape, bounds):
    height,width=shape; south,west,north,east=bounds; start=0
    folder.mkdir(parents=True,exist_ok=True)
    for resolution,length in RESOLUTIONS.items():
        with (folder/f'ts-{name}-{resolution}.txt').open('w') as f:
            f.write(f'{len(pulses)},{length}\n{width},{height}\n{west:.9f},{south:.9f},{east:.9f},{north:.9f}\n')
            for group,all_times,sig_times,vals,scalars in pulses:
                x=sum(v%width for v in group)/len(group);y=sum(v//width for v in group)/len(group)
                f.write(f'{x},{y},0,0\n'+','.join(map(str,group))+'\n')
                for arr in ([int(i in all_times) for i in range(start,start+length)],
                            [int(i in sig_times) for i in range(start,start+length)],
                            [float(v) for v in vals[start:start+length]],
                            [float(v) for v in scalars[start:start+length]]):
                    f.write(','.join(str(v) for v in arr)+'\n')
        start+=length


def load_original_grids(folder, name):
    arrays = []
    geometry = None
    for resolution, count in RESOLUTIONS.items():
        for index in range(count):
            path = folder / f'{name}_{resolution}_{index}.scalars'
            with path.open(encoding='utf-8') as stream:
                width, height = map(int, stream.readline().split(','))
                bounds = tuple(map(float, stream.readline().split(',')))
                stream.readline()
                current = (width, height, bounds)
                if geometry is None: geometry = current
                elif geometry != current: raise ValueError(f'{path}: inconsistent grid geometry')
                values = np.fromiter((float(x) for x in stream), dtype=np.float32)
                if len(values) != width * height:
                    raise ValueError(f'{path}: wrong number of grid cells')
                arrays.append(values.reshape(height, width))
    return np.stack(arrays), geometry[2]


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('grids',type=Path);p.add_argument('--output-dir',type=Path,required=True)
    p.add_argument('--name',default='flickr');p.add_argument('--reference',type=Path)
    p.add_argument('--tolerance',type=float,default=1e-8,help='Absolute tolerance for numeric reference comparison')
    p.add_argument('--legacy-maxima-caps', action='store_true',
                   help='Reproduce the released implementation’s running caps for reference comparisons')
    args=p.parse_args()
    if args.grids.is_dir():
        grids,bounds=load_original_grids(args.grids,args.name)
    else:
        with np.load(args.grids) as data:
            grids=data['grids'];bounds=data['bounds']
    trace=[]
    pulses=get_series(grids, trace, legacy_maxima_caps=args.legacy_maxima_caps)
    args.output_dir.mkdir(parents=True, exist_ok=True)
    (args.output_dir / 'topology-trace.json').write_text(json.dumps(trace, indent=2) + '\n')
    write_series(args.output_dir,args.name,pulses,grids.shape[1:],bounds)
    result=combine(args.output_dir,args.name)
    (args.output_dir/f'{args.name}-features.json').write_text(json.dumps(result,indent=2)+'\n')
    print(f'Wrote {len(pulses)} pulses')
    if args.reference:
        if args.tolerance < 0 or not math.isfinite(args.tolerance): raise ValueError('Tolerance must be finite and nonnegative')
        report=compare(result,json.loads(args.reference.read_text()),args.tolerance)
        print(json.dumps({k:v for k,v in report.items() if k!='errors'},indent=2))
        if report['errors']:
            print(f"Comparison failed with {len(report['errors'])} differences; first 10: {report['errors'][:10]}",file=sys.stderr)
            raise SystemExit(1)

if __name__=='__main__': main()
