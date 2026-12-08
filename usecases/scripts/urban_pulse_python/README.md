# Urban Pulse in Python and TTK

This is a Python implementation of the original Urban Pulse pipeline for **unfiltered event-density** data. It computes density scalar fields, obtains split trees with TTK, reproduces the original iterative branch simplification, groups maxima into pulses, and computes beats and rankings. It is derived from [VIDA-NYU/urban-pulse](https://github.com/VIDA-NYU/urban-pulse); see [UPSTREAM-LICENSE.md](UPSTREAM-LICENSE.md).

Python 3.9 or later, NumPy, VTK and compatible TTK Python wrappers are required. The original optional temporal filters and weighted functions are not implemented. The combiner expects each vertex group to occur once per resolution, which is the unfiltered pipeline's output; it does not implement the original general-purpose union of arbitrary pulse sets.

## Run

The input CSV must include `timestamp` (ISO 8601 with an explicit UTC offset), `latitude`, and `longitude`. Bounds are WGS84 south, west, north and east. Events outside the bounds are rejected.

```sh
python scalars.py <events.csv> --bounds <south> <west> <north> <east> --timezone <IANA-zone> --output <grids.npz>
python topology_ttk.py <grids.npz> --output-dir <output-directory> --name flickr
```

The output directory contains `flickr-features.json`, four intermediate time-series files, and `topology-trace.json`. To use original scalar files instead, pass their directory instead of the NPZ. Supply `--legacy-maxima-caps --reference <original-features.json>` to compare output; the command exits nonzero if the comparison fails. The default tolerance is an absolute 1e-8; for comparisons of independently computed scalar grids, `--tolerance 0.00001` accounts for float32 rounding. Comparison matches pulses by vertex sets and checks coordinates, beats, flags and ranks independently of ordering. By default each time bin keeps its own simplified maxima and up to ten significant maxima. The local-maximum beat also includes positive peaks at pulse vertices in the unsimplified density mesh. The legacy option reproduces the released Java code’s carry-over caps.

To compare scalar fields directly, add `--reference <original-scalar-directory>` to the `scalars.py` command. The reference directory must contain the 44 original unfiltered `flickr_*.scalars` files.

## Original Flickr CSV import

`import_original_flickr.py` converts the original headerless `latitude,longitude,epoch` files to the case study's event format, using UTC and the [published bounds](https://github.com/VIDA-NYU/urban-pulse#computing-the-pulses). It runs the unfiltered pipeline above and stages both cities' events, pulses, provenance, and a manifest. See the [case study setup](../../src/urban-pulse/README.md#original-urban-pulse-flickr-data).

## Validation and limitations

On the local January–September 2006 Flickr sample, using identical original fields, the complete TTK topology and Python simplification reproduced 143 NYC and 111 SF pulses, including beats and rankings. Maximum absolute discrepancies across 27,433 and 21,309 numeric comparisons were 7.12e-10 and 7.27e-10, respectively. Using Python-generated fields, all results matched within 1e-5; maximum absolute differences were 1.91e-6 for NYC and 3.82e-6 for SF. This evidence covers the two sampled datasets, not every possible field, topology, equal-value tie, or platform.

Python density fields matched all 6,261,156 NYC and 5,969,700 SF grid cells (absolute tolerance 1e-9 plus relative tolerance 1e-8). That sample was nonrandom, covered only nine months, and used inferred capture time zones. It is not the original Flickr dataset served by the case study.

Each timestep rebuilds the VTK mesh because reusing it produced stale topology data with the tested TTK build. Some original implementation tie-breaking depends on input and internal ordering; additional datasets and synthetic cases are needed before claiming general equivalence. These earlier sample files are no longer shipped with the case study.

## TTK on macOS 26 ARM

The [official TTK 1.4.0 macOS 26 binary packages](https://topology-tool-kit.github.io/installation-macos-26.html) include Python 3.13 wrappers. Validation used these packages and dependencies in a temporary isolated environment; it is not a durable installation. `check_ttk.py` provides a small smoke test. The conda-forge `topologytoolkit` package was not found for osx-arm64 in the tested channel, but TTK is available through the official Apple Silicon binaries.


## Uniform 2006 YFCC15M sample

`sample_flickr_annual.py` accepts the pinned YFCC15M CSV on standard input and writes filtered city populations, reproducible random samples, and a distribution report to its output directory. It reads the source as a stream, without saving the full source file. The city populations are small enough to hold in memory. For example:

```sh
set -o pipefail
curl -fLsS https://huggingface.co/datasets/mehdidc/yfcc15m/resolve/7ef74d0624efc36c16fe3b82aa5438f7c7260706/yfcc15m.csv | python3 usecases/scripts/urban_pulse_python/sample_flickr_annual.py /tmp/flickr-2006
```

The 2006 dataset uses a 95% simple random sample per city, with seeds 2006 and 2007. The full 14,829,396-row source was streamed. The generated 131 NYC and 127 SF pulses were compared to the original C++/Java implementation: 25,151 and 24,369 numeric values agreed within 1e-5, with maximum absolute errors of 4.77e-7 and 9.54e-7 respectively; vertex sets and maxima flags also matched. This validates these samples, not all possible inputs. The provenance file records population counts and total variation distances for temporal, spatial, and joint month-by-grid distributions.

For a different interval, pass `--start` and `--end` as inclusive local capture dates. `--max-events` limits the sample per city while keeping equal selection probability within each city. For example, the exploratory paper-period sample was produced with `--start 2012-01-01 --end 2014-07-31 --max-events 20000 --exclude-nyc-coordinate 40.683166 -73.97375`. The source had no eligible photos after April 2014, so the exploratory sample did not cover the requested period.
