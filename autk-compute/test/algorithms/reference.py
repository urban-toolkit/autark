"""Generate deterministic float64 oracles. No Python dependency in the package."""
import json
from pathlib import Path

import numpy as np
from esda import Moran
from libpysal.weights import W
from scipy.sparse import csr_matrix
from scipy.sparse.csgraph import dijkstra
from sklearn.cluster import DBSCAN, KMeans
from sklearn.decomposition import PCA
from sklearn.linear_model import LinearRegression, LogisticRegression, Ridge
from sklearn.neighbors import KernelDensity, KNeighborsClassifier, KNeighborsRegressor
from sklearn.preprocessing import MinMaxScaler, StandardScaler

rng = np.random.default_rng(164)
# Exactly representable inputs, interleaved groups and a separate evaluation set.
x = rng.normal(size=(168, 2)) * [0.45, 0.6] + np.array([[-2, 1], [0, -1], [2, 2]])[np.arange(168) % 3]
x = np.round(x * 1024) / 1024
x, query = x[:144], x[144:]
n = len(x)
y = np.round((x @ [2.75, -1.2] + 4 + rng.normal(size=n)) * 32) / 32
label = (x @ [0.6, -0.9] + rng.normal(size=n) > 0).astype(int)
# Match initial rows, then run scikit-learn's Lloyd iterations independently.
ids = list(range(n))
state = 42
for i in range(3):
    state = (state * 1664525 + 1013904223) % 2**32
    j = i + state * (n - i) // 2**32
    ids[i], ids[j] = ids[j], ids[i]
km = KMeans(3, init=x[ids[:3]], n_init=1, tol=0, algorithm="lloyd").fit(x)
pca = PCA(2, svd_solver="full").fit(x)
if np.any(np.diff(np.sort(((query[:, None] - x)**2).sum(axis=2)), axis=1)[:, 4] == 0):
    raise ValueError("Ambiguous neighbor at the cutoff")
chain = {i: [j for j in (i-1, i+1) if 0 <= j < n] for i in range(n)}
graph = [[(1, 5), (2, 1)], [(3, 1)], [(1, 1), (3, 5)], [(4, 2)], [(2, 2)], [(4, 1)], []]
cost = np.zeros((len(graph), len(graph)))
for i, edges in enumerate(graph):
    for j, weight in edges:
        cost[i, j] = weight


def distance(sources):
    d = dijkstra(csr_matrix(cost), directed=True, indices=sources, min_only=True)
    return np.where(np.isfinite(d), d, -1)


out = dict(
    x=x, y=y, query=query, label=label, graph=graph,
    stats=np.stack([x.min(0), x.max(0), x.mean(0), x.var(0), x.std(0)]),
    z=StandardScaler().fit(x).transform(query),
    linear=LinearRegression().fit(x, y).predict(query),
    pca=pca.transform(query), eigen=pca.explained_variance_,
    kmeans=km.labels_, inertia=km.inertia_,
    dbscan=DBSCAN(eps=0.45, min_samples=5).fit_predict(x),
    knn=KNeighborsRegressor(5).fit(x, y).predict(query),
    votes=KNeighborsClassifier(5).fit(x, label).predict(query),
    moran=Moran(x[:, 0], W(chain), permutations=0).I,
    scaled=MinMaxScaler().fit(x).transform(query),
    correlation=np.corrcoef(x.T),
    kde=np.exp(KernelDensity(bandwidth=0.65).fit(x).score_samples(query)),
    ridge=Ridge(alpha=4, solver="svd").fit(x, y).predict(query),
    probability=LogisticRegression(alpha=1, tol=1e-12, max_iter=1000).fit(x, label).predict_proba(query)[:, 1],
    shortest=distance([0]), multi=distance([0, 5]),
)
Path(__file__).with_suffix(".json").write_text(json.dumps(out, default=lambda a: a.tolist(), allow_nan=False) + "\n")
