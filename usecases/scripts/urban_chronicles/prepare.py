"""Build the New York City 2011–2025 Urban Chronicles dataset."""
from argparse import ArgumentParser
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.request import urlopen
from zipfile import ZipFile
import gzip
import json
import shutil

import duckdb
import numpy as np
import pyarrow as pa
import pyarrow.compute as pc
import pyogrio
import shapely as geo
from pyproj import CRS, Transformer
from shapely.geometry import shape

ARCHIVES = "https://s-media.nyc.gov/agencies/dcp/assets/files/zip/data-tools/bytes/mappluto/"
USECASES = Path(__file__).resolve().parents[2]
CACHE = USECASES / ".cache/urban-chronicles"
SOURCES = Path(__file__).with_name("sources.json")
METRICS = ("assessland", "assesstot", "lotarea", "officearea", "resarea", "numbldgs")
CATEGORIES = ("landuse", "bldgclass", "spdist1")
COLUMNS = ("bbl", "borocode", "block", "lot", "cd", *METRICS, *CATEGORIES)
TOLERANCE = 0.01 * 3937 / 1200  # One centimeter in EPSG:2263 US survey feet.
TO_PROJECTED = Transformer.from_crs(4326, 2263, always_xy=True)
TO_LON_LAT = Transformer.from_crs(2263, 4326, always_xy=True)
BOROUGHS = {
    1: ("MN", "Manhattan"),
    2: ("BX", "Bronx"),
    3: ("BK", "Brooklyn"),
    4: ("QN", "Queens"),
    5: ("SI", "Staten Island"),
}


def checksum(path):
    with path.open("rb") as file:
        result = sha256()
        for chunk in iter(lambda: file.read(1024 * 1024), b""):
            result.update(chunk)
        return result.hexdigest()


def source_file(directory, name, url, expected_hash, download):
    path = directory / name
    if not path.exists() and download:
        temp = path.with_suffix(".partial")
        with urlopen(url, timeout=120) as response, temp.open("wb") as file:
            shutil.copyfileobj(response, file)
        if checksum(temp) != expected_hash:
            raise ValueError(f"Unexpected SHA-256 for {url}. Check that the source edition is still available.")
        temp.replace(path)
    if not path.exists():
        raise FileNotFoundError(f"{path} is missing. Run with --download or place the pinned source in --source-dir.")
    if checksum(path) != expected_hash:
        raise ValueError(f"Unexpected SHA-256 for {path}. The expected hash is {expected_hash}.")
    return path


def polygons_only(geometry):
    if geo.is_empty(geometry):
        return None
    if geometry.geom_type in ("Polygon", "MultiPolygon"):
        return geometry if geometry.area > 0 else None
    if geometry.geom_type == "GeometryCollection":
        polygons = [polygon for part in geometry.geoms if (polygon := polygons_only(part)) is not None]
        return polygons_only(geo.union_all(polygons)) if polygons else None
    return None


def extract_layers(path, directory):
    # Older archives have a primary layer per borough. Later archives have one citywide layer.
    stems = {prefix.lower() + "mappluto" for prefix, _ in BOROUGHS.values()}
    directory.mkdir()
    with ZipFile(path) as archive:
        layers = {}
        for name in archive.namelist():
            source = Path(name.casefold())
            if source.suffix == ".shp" and source.stem in stems | {"mappluto"}:
                if source.stem in layers:
                    raise ValueError(f"{path.name}: duplicate primary layer {source.stem}")
                layers[source.stem] = source.with_suffix("")
        if set(layers) not in ({"mappluto"}, stems):
            raise ValueError(f"{path.name}: unexpected primary layers {sorted(layers)}")
        for name in archive.namelist():
            source = Path(name.casefold())
            if (source.with_suffix("") == layers.get(source.stem)
                    and source.suffix in {".shp", ".shx", ".dbf", ".prj", ".cpg"}):
                with archive.open(name) as stream, (directory / source.name).open("wb") as output:
                    shutil.copyfileobj(stream, output)
    return {stem: directory / (stem + ".shp") for stem in layers}


def read_release(layers, release, borough):
    prefix, _ = BOROUGHS[borough]
    citywide = "mappluto" in layers
    layer = layers["mappluto" if citywide else prefix.lower() + "mappluto"]
    info = pyogrio.read_info(layer)
    if CRS.from_user_input(info["crs"]).to_epsg() != 2263:
        raise ValueError(f"Unexpected projection for {release['edition']}")
    field_names = {name.lower(): name for name in info["fields"]}
    where = f'{field_names["borocode"]} = {borough}' if citywide else None
    meta, raw = pyogrio.read_arrow(layer, columns=[field_names[name] for name in COLUMNS], where=where)
    if not citywide and raw.num_rows != info["features"]:
        raise ValueError(f"{prefix} {release['edition']}: unexpected number of rows ({raw.num_rows})")
    raw = raw.rename_columns([name.lower() for name in raw.column_names])
    order = pc.sort_indices(raw, sort_keys=[("bbl", "ascending")])
    raw = raw.take(order)
    bbl = pc.cast(raw["bbl"], pa.int64()).to_numpy()
    blocks = pc.cast(raw["block"], pa.int32()).to_numpy()
    lots = pc.cast(raw["lot"], pa.int32()).to_numpy()
    boroughs = pc.cast(raw["borocode"], pa.int32()).to_numpy()
    if not np.all((boroughs == borough) & (bbl == boroughs.astype(np.int64) * 10**9 + blocks * 10**4 + lots)):
        raise ValueError(f"{release['edition']}: BBL disagrees with borough, block or lot fields")
    if np.any(bbl[1:] == bbl[:-1]):
        raise ValueError(f"{release['edition']}: duplicate BBL")
    shapes = geo.from_wkb(raw[(meta["geometry_name"] or "wkb_geometry").lower()].to_numpy())
    repair = (~geo.is_valid(shapes)) & (~geo.is_missing(shapes))
    for index in np.flatnonzero(repair):
        shapes[index] = polygons_only(geo.make_valid(shapes[index]))
    usable = np.isin(geo.get_type_id(shapes), [3, 6]) & ~geo.is_empty(shapes) & (geo.area(shapes) > 0)
    shapes[~usable] = None
    columns = {
        "year": pa.array(np.full(len(bbl), release["year"], dtype=np.int16)),
        "bbl": pa.array(bbl),
        "block": pa.array(blocks),
        "cd": pc.cast(raw["cd"], pa.int16()),
    }
    for name in METRICS:
        values = pc.cast(raw[name], pa.int64())
        columns[name] = pc.if_else(pc.greater_equal(values, 0), values, None)
    for name in CATEGORIES:
        values = pc.utf8_trim_whitespace(pc.cast(raw[name], pa.string()))
        columns[name] = pc.if_else(pc.equal(values, ""), None, values)
    print(f"{prefix} {release['edition']}: {len(bbl):,} observations, {repair.sum()} repaired, {(~usable).sum()} unmapped", flush=True)
    return pa.table(columns), bbl, blocks, shapes, {
        "rows": len(bbl), "repaired": int(repair.sum()), "unmapped": int((~usable).sum()),
    }


def topology(shape):
    parts = (shape,) if shape.geom_type == "Polygon" else shape.geoms
    return sorted(len(part.interiors) for part in parts)


def reusable(old, new):
    if geo.equals_exact(old, new, 0):
        return True
    if geo.hausdorff_distance(old.boundary, new.boundary) > TOLERANCE:
        return False
    if topology(old) != topology(new):
        return False
    if not geo.equals_exact(old, new, TOLERANCE):
        if not (geo.covered_by(old.boundary, new.boundary.buffer(TOLERANCE, quad_segs=12))
                and geo.covered_by(new.boundary, old.boundary.buffer(TOLERANCE, quad_segs=12))):
            return False
    return old.intersection(new).area >= 0.999 * max(old.area, new.area)


def register_geometry(year, bbl, shapes, previous, versions, latest):
    normalized = geo.normalize(shapes)
    current = {}
    refs = []
    for key, geometry in zip(bbl.tolist(), normalized):
        if geometry is None:
            refs.append(None)
            continue
        reference = previous.get(key)
        if reference is None or not reusable(versions[reference], geometry):
            reference = f"{key}-{year}"
            versions[reference] = geometry
        current[key] = reference
        latest[key] = reference
        refs.append(reference)
    return current, pa.array(refs, type=pa.string())


def neighborhood_data(path):
    features = json.loads(path.read_text())["features"]
    groups = {borough: {} for borough in BOROUGHS}
    for feature in features:
        props = feature["properties"]
        code = props["NTACode"]
        borough = props["BoroCode"]
        if borough not in groups or not code.startswith(BOROUGHS[borough][0]) or code in groups[borough]:
            raise ValueError(f"Unexpected New York City NTA code {code}")
        geometry = geo.transform(shape(feature["geometry"]), project_coordinates)
        groups[borough][code] = (props["NTAName"], polygons_only(geo.make_valid(geometry)))
    if any(not neighborhoods for neighborhoods in groups.values()):
        raise ValueError("Missing neighborhood boundaries for a borough")
    return groups


def project_coordinates(coords):
    x, y = TO_PROJECTED.transform(coords[:, 0], coords[:, 1])
    return np.column_stack([x, y])


def display_coordinates(coords):
    lon, lat = TO_LON_LAT.transform(coords[:, 0], coords[:, 1])
    return np.column_stack([lon, lat]).round(8)


def assign_blocks(block_shapes, boundaries, all_blocks, unassigned):
    codes = sorted(boundaries)
    tree = geo.STRtree([boundaries[code] for code in codes])
    memberships = {}
    disputed = 0
    for block in sorted(all_blocks):
        geometry = block_shapes.get(block)
        scores = []
        if geometry is not None:
            for index in tree.query(geometry, predicate="intersects"):
                area = geometry.intersection(boundaries[codes[index]]).area
                if area > 0:
                    scores.append((-area, codes[index]))
        disputed += len(scores) > 1
        memberships[block] = min(scores)[1] if scores else unassigned
    return memberships, disputed


def feature(geometry, props, simplify=0):
    if simplify:
        geometry = geometry.simplify(simplify, preserve_topology=True)
    geometry = geo.transform(geometry, display_coordinates)
    return {"type": "Feature", "geometry": json.loads(geo.to_geojson(geometry)), "properties": props}


def clean_block_outline(block):
    """Close narrow seams in the displayed footprint of one tax block."""
    projected = geo.transform(shape(block["geometry"]), project_coordinates)
    footprint = polygons_only(geo.make_valid(projected))
    if footprint is None:
        return None
    # Closing with a one-foot radius joins parcel gaps below two feet within a block.
    expanded = footprint.buffer(1, join_style="mitre")
    closed = polygons_only(expanded.buffer(-1, join_style="mitre"))
    display = geo.transform(footprint if closed is None else closed, display_coordinates)
    display = polygons_only(geo.make_valid(display))
    if display is None:
        return None
    return {**block, "geometry": json.loads(geo.to_geojson(display))}


def write_json(path, data, compress=False):
    path.parent.mkdir(parents=True, exist_ok=True)
    payload = json.dumps(data, allow_nan=False, separators=(",", ":"), ensure_ascii=False).encode()
    path.write_bytes(gzip.compress(payload, compresslevel=6, mtime=0) if compress else payload)


def write_features(path, features):
    write_json(path, {"type": "FeatureCollection", "features": features}, compress=True)


def history(db, where, parameters, group="year"):
    aggregates = ", ".join(f"SUM({metric})::DOUBLE AS {metric}" for metric in METRICS)
    sql = f"SELECT {group}, COUNT(*)::INTEGER AS lots, {aggregates} FROM observations {where} GROUP BY {group} ORDER BY {group}"
    cursor = db.execute(sql, parameters)
    fields = [field[0] for field in cursor.description]
    return [dict(zip(fields, record)) for record in cursor.fetchall()]


def write_region(db, output, region, blocks, block_shapes, version_groups):
    directory = output / region
    directory.mkdir(parents=True, exist_ok=True)
    # Parquet keeps unselected columns out of each query. Spatial sharding is
    # separate so a lot map needs only the geometry for its group of blocks.
    lots = db.sql(
        "SELECT * EXCLUDE (region) FROM observations WHERE region = ? ORDER BY block, bbl, year",
        params=[region],
    )
    lots.write_parquet(str(directory / "lots.parquet"), compression="zstd", row_group_size=8192)
    assignments = {}
    chunk = []
    shard = 0
    for block in blocks:
        versions = version_groups.get(block, [])
        if chunk and len(chunk) + len(versions) > 750:
            write_features(directory / f"shapes-{shard}.json.gz", chunk)
            shard += 1
            chunk = []
        if versions:
            assignments[block] = f"shapes-{shard}.json.gz"
            chunk.extend(feature(geometry, {"id": reference, "block": block}) for reference, geometry in versions)
    if chunk:
        write_features(directory / f"shapes-{shard}.json.gz", chunk)
    outlines = (
        clean_block_outline(feature(block_shapes[block], {"block": block}, simplify=3))
        for block in blocks if block in block_shapes
    )
    write_features(directory / "blocks.json.gz", [outline for outline in outlines if outline is not None])
    write_json(directory / "index.json", {
        "shapes": assignments, "history": history(db, "WHERE region = ?", [region], group="block, year"),
    })


def prepare_borough(output, releases, borough, neighborhoods):
    prefix, _ = BOROUGHS[borough]
    unassigned = "unassigned" if prefix == "BK" else f"{prefix}-unassigned"
    names = {code: name for code, (name, _) in neighborhoods.items()}
    boundaries = {code: geometry for code, (_, geometry) in neighborhoods.items()}
    versions, latest, previous = {}, {}, {}
    tables = []
    release_details = []
    all_blocks = set()
    for release, layers in releases:
        table, bbl, blocks, shapes, stats = read_release(layers, release, borough)
        previous, refs = register_geometry(release["year"], bbl, shapes, previous, versions, latest)
        tables.append(table.append_column("geometry_id", refs))
        all_blocks.update(blocks.tolist())
        release_details.append({**release, **stats})
    print(f"{prefix}: retained {len(versions):,} geometry versions", flush=True)
    footprints = defaultdict(list)
    for bbl, reference in latest.items():
        footprints[(bbl // 10**4) % 10**5].append(versions[reference])
    block_shapes = {block: polygons_only(geo.union_all(polygons)) for block, polygons in footprints.items()}
    block_shapes = {block: geometry for block, geometry in block_shapes.items() if geometry is not None}
    membership, disputed = assign_blocks(block_shapes, boundaries, all_blocks, unassigned)
    if unassigned in membership.values():
        names[unassigned] = "Unassigned blocks"
    blocks_by_region = defaultdict(list)
    for block, code in membership.items():
        blocks_by_region[code].append(block)
    table = pa.concat_tables(tables)
    table = table.append_column("region", pa.array([membership[n] for n in table["block"].to_pylist()]))
    versions_by_block = defaultdict(list)
    for reference, geometry in sorted(versions.items()):
        block = (int(reference.split("-")[0]) // 10**4) % 10**5
        versions_by_block[block].append((reference, geometry))
    with duckdb.connect(config={"threads": 2}) as db:
        db.register("observations", table)
        summaries = history(db, "", [], group="region, year")
        assert sum(row["lots"] for row in summaries) == table.num_rows
        for region, blocks in sorted(blocks_by_region.items()):
            write_region(db, output, region, blocks, block_shapes, versions_by_block)
        written = db.execute(
            "SELECT year, count(*) FROM read_parquet(?) GROUP BY year ORDER BY year",
            [[str(output / region / "lots.parquet") for region in blocks_by_region]],
        ).fetchall()
        expected = [(release["year"], release["rows"]) for release in release_details]
        if written != expected:
            raise ValueError(f"Published Parquet row counts {written} do not match the pinned releases {expected}")
    return {
        "releaseDetails": release_details,
        "geometryVersions": len(versions),
        "boundaryStraddlingBlocks": disputed,
        "regions": [
            {"id": code, "name": name, "borough": prefix, "detail": code in blocks_by_region}
            for code, name in sorted(names.items())
        ],
        "history": summaries,
    }


def prepare(source_dir, output, layers_dir, download, jobs):
    pins = json.loads(SOURCES.read_text())
    source_dir.mkdir(parents=True, exist_ok=True)
    boundary = pins["boundary"]
    boundary_path = source_file(source_dir, boundary["file"], boundary["url"], boundary["sha256"], download)
    neighborhoods = neighborhood_data(boundary_path)
    releases = []
    for release in pins["releases"]:
        filename = f"{release['edition']}.zip"
        path = source_file(source_dir, filename, ARCHIVES + release["archive"], release["sha256"], download)
        layers = extract_layers(path, layers_dir / str(release["year"]))
        releases.append((release, layers))
        print(f"Extracted {release['edition']}", flush=True)
    if jobs == 1:
        reports = [prepare_borough(output, releases, borough, neighborhoods[borough]) for borough in BOROUGHS]
    else:
        with ProcessPoolExecutor(max_workers=min(jobs, len(BOROUGHS))) as pool:
            tasks = [pool.submit(prepare_borough, output, releases, borough, neighborhoods[borough]) for borough in BOROUGHS]
            reports = [task.result() for task in tasks]
    release_details = [
        {"year": release["year"], "edition": release["edition"], "sha256": release["sha256"], **{
            key: sum(report["releaseDetails"][index][key] for report in reports)
            for key in ("rows", "repaired", "unmapped")
        }}
        for index, (release, _) in enumerate(releases)
    ]
    for (source, _), detail in zip(releases, release_details):
        if detail["rows"] != source["rows"]:
            raise ValueError(f"{detail['edition']}: expected {source['rows']:,} citywide rows, found {detail['rows']:,}")
    write_features(output / "neighborhoods.json.gz", [
        feature(geometry, {"id": code, "borough": BOROUGHS[borough][0]}, simplify=20)
        for borough, regions in neighborhoods.items()
        for code, (_, geometry) in sorted(regions.items())
    ])
    write_json(output / "manifest.json", {
        "schema": 2, "boundaries": "2010 NTAs", "boundarySource": boundary,
        "boroughs": [{"id": prefix, "name": name} for prefix, name in BOROUGHS.values()],
        "releaseDetails": release_details,
        "geometryVersions": sum(report["geometryVersions"] for report in reports),
        "boundaryStraddlingBlocks": sum(report["boundaryStraddlingBlocks"] for report in reports),
        "regions": [region for report in reports for region in report["regions"]],
        "history": [row for report in reports for row in report["history"]],
    })


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--source-dir", type=Path, default=CACHE / "source")
    parser.add_argument("--out", type=Path, default=CACHE / "citywide-2011-2025")
    parser.add_argument("--jobs", type=int, default=1, help="Number of boroughs to process in parallel")
    parser.add_argument("--download", action="store_true", help="Fetch missing source files and verify their SHA-256 hashes")
    args = parser.parse_args()
    if args.jobs < 1:
        parser.error("--jobs must be at least 1")
    if args.out.exists():
        parser.error(f"{args.out} already exists. Choose a new output directory.")
    args.out.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=args.out.parent) as temp:
        staging = Path(temp) / "data"
        layers = Path(temp) / "layers"
        layers.mkdir()
        prepare(args.source_dir, staging, layers, args.download, args.jobs)
        staging.rename(args.out)
    total = sum(file.stat().st_size for file in args.out.rglob("*") if file.is_file())
    print(f"{total / 1e6:.2f} MB in {args.out}")


if __name__ == "__main__":
    main()
