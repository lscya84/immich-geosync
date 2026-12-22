Regional shoreline segments from GSHHG 2.3.7, Paul Wessel and Walter H. F. Smith,
University of Hawaiʻi and NOAA. Data distributed under LGPL-3.0-or-later.
See LICENSE.txt, COPYINGv3 and COPYING.LESSERv3 in this directory.

We extracted level-1 land/ocean edges for regional point-in-polygon tests
and approximate distance estimates on 2026-12-22. This is a modified dataset.
Each gzip record holds four signed big-endian int32 values in microdegrees
(start longitude, latitude, end longitude, latitude). No user data is included.

To regenerate, unpack gshhg-bin-2.3.7.zip from https://www.soest.hawaii.edu/pwessel/gshhg/
and run `node tools/build-coast.js /path/to/gshhs_f.b` from the repository root.
Replace edges.gz with a compatible file or set GSHHG_FILE to its absolute path.

## Korean names and geometries

Two independent indexes are included. Each gzipped JSON record contains the
feature class, a Korean name and one or more [longitude, latitude] pairs.
Counts are feature records, including multiple outlines and names repeated
between sources. The indexes are not a complete official gazetteer.

* `osm.json.gz` © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright).
  Derived database under the [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/).
  Source [Geofabrik South Korea](https://download.geofabrik.de/asia/south-korea.html),
  data through 2026-12-21. We selected named features, joined line fragments,
  simplified geometry, filtered inland points and rounded coordinates. Includes
  1,518 island records and 1,363 coastal records.
* `geonames.json.gz` © [GeoNames](https://www.geonames.org/), licensed under
  [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
  From [KR.zip](https://download.geonames.org/export/dump/KR.zip), retrieved
  2026-12-22. Selected Korean alternative names, feature types and positions,
  filtered inland points and rounded coordinates. Includes 1,397 island
  records and 715 coastal records.

To rebuild with current data, use a scratch directory containing KR.zip
and the South Korea .osm.pbf extract. With Python, osmium 4.3+,
Shapely 2.1+ and NumPy 2.x installed, run
`python /path/to/repo/tools/extract-osm.py south-korea-latest.osm.pbf`
then `python /path/to/repo/tools/build-landmarks.py`.
The second step uses the regional shoreline index above. It writes both
compressed indexes to lib/coast. Review changes in counts and run the
geographic regression tests before publishing updated data.
