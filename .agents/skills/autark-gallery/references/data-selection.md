# Choose real data that proves the lesson

## Find a comparison the reader can verify

Choose what varies and what stays comparable. Check the actual values
before writing the subtitle. Avoid inferring causes from a pattern.

- [PLOT13](../../../../gallery/src/autk-plot/touch-charts.ts) starts with East
  Village and Financial District–Battery Park City. Both cover about 1.8 km²,
  yet their boundaries measure 6.85 and 13.81 km. The map lets readers inspect
  the outlines behind two nearly aligned points in the scatterplot.
- [MAP18](../../../../gallery/src/autk-map/map18.ts) compares bands over the
  same selected pixels. Compute a regional mean from sums and valid counts.
  A partial edge tile contributes fewer pixels than a full tile. Keep display
  limits and opacity out of the calculation.

## Check the source and result

1. Check `gallery/public/data/` and `gallery/scripts/` for a suitable source.
   Select an observation that demonstrates the operation, such as a histogram
   bin containing both selected and unselected neighborhoods. For new data,
   verify the publisher, redistribution terms and attribution before bundling.
   If redistribution is unavailable, choose another permitted real source
   or document the public service the lesson requires.
2. Keep the data traceable. Record the source, date or edition, relevant
   filters and units where readers can find them. Credit providers separately
   from the basemap. See [MAP03](../../../../gallery/src/autk-map/map03.html).
   Keep reusable preparation in the repository when a subset or summary
   would otherwise be hard to reproduce. [PLOT10 and PLOT11](../../../../gallery/scripts/prepare-plot-summaries.py)
   derive small, local collections from the same observations as the live pages.
3. Preserve meaning. Declare the coordinate system and distinguish projected
   distances from ground distances. Check local time, missing values, zero
   counts, group denominators and sampling before labeling a result. Trace any
   formula through computation, legend, panel and copy. Describe estimates
   and application-specific weights explicitly.
4. Follow the [identity contract](../../../../AGENTS.md#feature-identity).
   Establish identity before deriving views. Forward the same `autkId` for
   each entity, retain group contributors and use stable domain keys to match
   independent sources. Resolve a preset comparison from those keys to
   current IDs so it survives reordering.
5. Verify a result independently of the implementation. Recount a bin from
   the source, compare a spatial predicate with an independent calculation
   or evaluate one formula by hand. Check the same value in the browser.
   [DB06](../../../../gallery/test/playwright/e2e/spatial-join-multi.spec.ts)
   checks two counts for named neighborhoods. PLOT10 checks the hourly mean
   against reports and the number of days, including days with zero reports
   for that hour.
