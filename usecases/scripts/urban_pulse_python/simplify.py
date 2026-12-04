"""Branch simplification compatible with the original Urban Pulse split tree."""
# Derived from VIDA-NYU/urban-pulse; see UPSTREAM-LICENSE.md.
from __future__ import annotations
import numpy as np


def simplify(nodes, arcs):
    """Return (vertex, persistence) for selected maxima, in original order.

    nodes: (vertex_id, float32 scalar, type), with type 1=min, 2=saddle,
    3=max. arcs: (lower node index, upper node index). Node and arc ordering
    follows MergeTrees.output in the original implementation.
    """
    n, m = len(nodes), len(arcs)
    if not m: return [(nodes[-1][0], 0.0)] if nodes else []
    lower = [a for a,b in arcs]; upper = [b for a,b in arcs]
    previous = [[] for _ in nodes]; following = [[] for _ in nodes]
    for i,(a,b) in enumerate(arcs): following[a].append(i); previous[b].append(i)
    removed = [False]*m; invalid = [False]*m; in_queue = [False]*m
    def persistence(i): return np.float32(nodes[upper[i]][1] - nodes[lower[i]][1])
    weights = [persistence(i) for i in range(m)]
    # Reproduce the mutable binary heap and tie-breaking used by SimplifyCT.
    heap = [None]
    def less(a,b):
        ka=(weights[a],persistence(a),upper[a]-lower[a],-lower[a])
        kb=(weights[b],persistence(b),upper[b]-lower[b],-lower[b])
        return ka < kb
    def candidate(i):
        a,b=lower[i],upper[i]
        if not previous[a]: return len(previous[b]) > 1
        if not following[b]: return len(following[a]) > 1
        return False
    def add(i):
        if not candidate(i): return
        heap.append(i); at=len(heap)-1
        while at>1 and less(i,heap[at//2]): heap[at]=heap[at//2];at//=2
        heap[at]=i;in_queue[i]=True
    def pop():
        value=heap[1]; last=heap.pop()
        if len(heap)>1:
            at=1
            while at*2<len(heap):
                child=at*2
                if child+1<len(heap) and less(heap[child+1],heap[child]): child+=1
                if not less(heap[child],last): break
                heap[at]=heap[child];at=child
            heap[at]=last
        return value
    for i in range(m): add(i)
    order=[]
    while len(heap)>1:
        edge=pop(); in_queue[edge]=False
        if removed[edge]: continue
        if invalid[edge]:
            weights[edge]=persistence(edge); invalid[edge]=False;add(edge);continue
        if not candidate(edge): continue
        a,b=lower[edge],upper[edge]
        merged=b if not previous[a] else a
        following[a].remove(edge);previous[b].remove(edge);removed[edge]=True
        if len(previous[merged])==1 and len(following[merged])==1:
            prev=previous[merged][0];nxt=following[merged][0]
            if in_queue[prev]:
                invalid[prev]=True;removed[nxt]=True;upper[prev]=upper[nxt]
                lst=previous[upper[prev]];lst[lst.index(nxt)]=prev
            else:
                invalid[nxt]=True;removed[prev]=True;lower[nxt]=lower[prev]
                lst=following[lower[nxt]];lst[lst.index(prev)]=nxt
                if not in_queue[nxt]: add(nxt)
        order.append(edge)
    roots=[i for i in range(m) if not removed[i]]
    if len(roots)!=1: raise ValueError(f'Expected a single root branch, found {len(roots)}')
    order.extend(roots)
    count=sum(1 for i in order if nodes[upper[i]][2]==3 and persistence(i)>=np.float32(.01))
    count=max(count,1)
    result=[]
    for i in reversed(order):
        if nodes[upper[i]][2]==3:
            result.append((nodes[upper[i]][0],float(persistence(i))))
        elif nodes[lower[i]][2]==1:
            result.append((nodes[lower[i]][0],float(persistence(i))))
        if len(result)==count: break
    return result
