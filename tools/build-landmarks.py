"""Build independent regional indexes from osm.json and the GeoNames KR.zip."""
import gzip
import json
import re
from collections import Counter, defaultdict
from pathlib import Path
from zipfile import ZipFile

import numpy as np
import shapely as shp

out = Path(__file__).resolve().parents[1] / 'lib/coast'
edges = np.frombuffer(gzip.decompress((out/'edges.gz').read_bytes()), dtype='>i4').reshape(-1, 2, 2) / 1e6
shore = shp.STRtree(shp.linestrings(edges[edges[:, 0, 0] < 133]))


def usable(kind, name, geom):
    if not (124.45 < geom.centroid.x < 132 and 32.8 < geom.centroid.y < 38.7):
        return False
    if kind == 'coast':
        if '공항' in name or name.endswith(('만', '반도', '해협', '포구청', '마포구', '합포구')):
            return False
        if name in {'항구', '선착장', '등대', '나루터', '여객터미널', '방파제', '해수욕장'}:
            return False
        return bool(shore.query(geom, predicate='dwithin', distance=.025).size)
    if name in {'섬', '무인도', '무인도서'}:
        return False
    # Allow small offshore islands absent in GSHHG. Exclude inland reservoir islands.
    if shore.query(geom, predicate='dwithin', distance=.035).size:
        return True
    x, y = geom.centroid.coords[0]
    # Count crossings using all edges to the east, including Japan.
    pairs = edges[(edges[:, 0, 1] > y) != (edges[:, 1, 1] > y)]
    a, b = pairs[:, 0], pairs[:, 1]
    crossing = a[:, 0] + (y-a[:, 1]) * (b[:, 0]-a[:, 0]) / (b[:, 1]-a[:, 1])
    return (crossing > x).sum() % 2 == 0


def write(source, entries):
    features = []
    seen = set()
    for kind, name, geom in entries:
        if not usable(kind, name, geom):
            continue
        points = [[round(x, 5), round(y, 5)] for x, y in geom.simplify(.00012).coords]
        signature = (kind, name, tuple(map(tuple, points)))
        if signature not in seen:
            seen.add(signature)
            features.append([kind, name, points])
    features.sort()
    raw = json.dumps(features, ensure_ascii=False, separators=(',', ':')).encode()
    (out/(source+'.json.gz')).write_bytes(gzip.compress(raw, mtime=0))
    print(source, Counter(f[0] for f in features), 'names', len(set(f[1] for f in features)))


def osm():
    lines = defaultdict(list)
    for kind, name, coords in json.loads(Path('osm.json').read_text()):
        if len(coords) == 1:
            yield kind, name, shp.Point(coords[0])
        else:
            lines[kind, name].append(coords)
    for (kind, name), parts in lines.items():
        merged = shp.line_merge(shp.MultiLineString(parts))
        for line in shp.get_parts(merged):
            if line.length:
                yield kind, name, line


def geonames():
    with ZipFile('KR.zip') as archive:
        for row in archive.read('KR.txt').decode().splitlines():
            fields = row.split('\t')
            code = fields[7]
            if code in ('ISL', 'ISLT', 'ISLET'):
                kind = 'island'
            elif code in ('PT', 'CAPE', 'BCH', 'LTHSE', 'HBR', 'PRT', 'PIER', 'FYT', 'WHRF', 'DCK'):
                kind = 'coast'
            else:
                continue
            names = [fields[1], *fields[3].split(',')]
            name = next((v for v in names if re.fullmatch('[가-힣][가-힣 0-9·-]{1,34}', v)), None)
            if name:
                yield kind, name, shp.Point(float(fields[5]), float(fields[4]))


write('osm', osm())
write('geonames', geonames())
