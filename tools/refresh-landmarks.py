"""Build both indexes in isolation. Run from a checkout or installed tools/lib tree."""
from pathlib import Path
from tempfile import TemporaryDirectory
import gzip
import json
import shutil
import subprocess
import sys

root = Path(__file__).resolve().parents[1]
sources = {
    'KR.zip': 'https://download.geonames.org/export/dump/KR.zip',
    'kr.osm.pbf': 'https://download.geofabrik.de/asia/south-korea/south-korea-latest.osm.pbf',
}


def build(destination, inputs=None):
    destination = Path(destination).resolve()
    destination.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory() as temp:
        stage = Path(temp)
        coast = stage / 'lib/coast'
        coast.mkdir(parents=True)
        (stage/'tools').mkdir()
        shutil.copyfile(root/'lib/coast/edges.gz', coast/'edges.gz')
        for name, url in sources.items():
            if inputs:
                shutil.copyfile(Path(inputs)/name, stage/name)
            else:
                subprocess.run(['curl', '--fail', '--silent', '--show-error', '--location',
                                '--proto', '=https', '--retry', '3', '--max-time', '1500',
                                '-o', name, url], cwd=stage, check=True)
        for name, args in [('extract-osm.py', ['kr.osm.pbf']), ('build-landmarks.py', [])]:
            shutil.copyfile(root/'tools'/name, stage/'tools'/name)
            subprocess.run([sys.executable, 'tools/'+name, *args], cwd=stage, check=True)
        names = set()
        for file, minimum in [('osm.json.gz', 2500), ('geonames.json.gz', 1850)]:
            rows = json.loads(gzip.decompress((coast/file).read_bytes()))
            if len(rows) < minimum:
                raise ValueError('incomplete dataset: '+file)
            names.update(v[1] for v in rows)
        if not {'독도','울릉도','제주도','백령도','거제도','인천항','속초항'} <= names:
            raise ValueError('missing reference sites')
        for file in ['osm.json.gz','geonames.json.gz']:
            shutil.copyfile(coast/file, destination/file)


if __name__ == '__main__':
    build(*sys.argv[1:])
