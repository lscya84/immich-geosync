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
