#!/bin/sh
# Run from the repository root with osmium-tool. The source is the same OSM extract as DB03.
# Keep main roads, parks and water with their referenced nodes for MAP19.
# © OpenStreetMap contributors, ODbL. https://www.openstreetmap.org/copyright
set -eu
osmium tags-filter gallery/public/data/lisbon.osm.pbf w/highway=motorway,trunk,primary,secondary,tertiary w/natural=coastline,water wr/leisure=park wr/water=river,reservoir \
    --overwrite -o gallery/public/data/lisbon-context.osm.pbf
