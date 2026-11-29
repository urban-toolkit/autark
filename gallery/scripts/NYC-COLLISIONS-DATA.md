# NYC collisions sample data

`public/data/nyc-collisions-sample.csv` contains 1,000 motor vehicle collisions from the three months ending 2026-11-29. It is a deterministic random sample of the 21,081 records with non-null coordinates in that window (~4.7%), covering 2026-08-29 through 2026-11-25. Rows are sorted by crash date descending. The sample keeps all 29 source fields with their API field names; `crash_date` uses ISO format and `location` is normalized to `(latitude, longitude)` so each incident occupies one CSV line.

Source: [NYC Open Data, Motor Vehicle Collisions - Crashes](https://data.cityofnewyork.us/Public-Safety/Motor-Vehicle-Collisions-Crashes/h9gi-nx95/about_data), queried through the [Socrata API](https://data.cityofnewyork.us/resource/h9gi-nx95.csv). The extract contains no personal identifiers.

To regenerate the file exactly:

```sh
python gallery/scripts/prepare-nyc-collisions.py
```

The script uses only the Python standard library, fixes the date window and random seed, and prints the source row count and resulting date range.
