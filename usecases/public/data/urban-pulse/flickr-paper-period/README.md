# Flickr sample for the paper's period

This active dataset was filtered to January 2012 through July 2014 from the YFCC15M metadata. No eligible photos were found after April 2014 in either city, so the requested interval is incomplete. It does not reconstruct the original paper's data. The 2014 monthly bins cover January through April only.

Before sampling, all 68,134 NYC records at the exact coordinate 40.683166, -73.97375 were excluded because that concentration dominated the density field. The resulting sample is uniform without replacement within each filtered city population: 20,000 out of 62,017 NYC photos and 20,000 out of 37,281 SF photos, using seeds 2006 and 2007 respectively. The distributions in `provenance.json` are relative to the populations after this exclusion. The original 2006 dataset remains in the neighboring `flickr` directory.

YFCC15M is a subset selected for English titles or descriptions, not a random sample of all Flickr photos. Capture timestamps are interpreted as local city time; ambiguous local times use the first occurrence, and nonexistent local times are excluded. The filtering, distribution comparisons, observed monthly counts and pipeline checks are recorded in `provenance.json`.

The Python/TTK pipeline keeps all maxima returned by topological simplification within each time bin and up to ten significant maxima per bin. The local-maximum beat also includes positive peaks at pulse vertices in the unsimplified density mesh. Earlier versions inherited a running limit from the released C++/Java implementation. The provenance file records the original comparison under `legacy_pulse_validation` and the change in flag counts under `maxima_selection`.
