const fs = require('node:fs');
const path = require('node:path');
const { gunzipSync } = require('node:zlib');

// Keep independent source indexes. See coast/README.md for attribution.
// Coordinates are [longitude, latitude]. Bins hold references, not copies.
function indexLandmarks(rows) {
  const cells = new Map();

  for (const [kind, name, points] of rows) {
    const feature = { kind, name, points };
    let west = Infinity, south = Infinity, east = -Infinity, north = -Infinity;

    for (const [x, y] of points) {
      west = Math.min(west, x);
      east = Math.max(east, x);
      south = Math.min(south, y);
      north = Math.max(north, y);
    }

    for (let i = Math.floor(west * 2); i <= Math.floor(east * 2); i++) {
      for (let j = Math.floor(south * 2); j <= Math.floor(north * 2); j++) {
        const key = i * 1000 + j;

        if (!cells.has(key)) cells.set(key, []);
        cells.get(key).push(feature);
      }
    }
  }

  return cells;
}

function loadLandmarks(directory = path.join(__dirname, 'coast')) {
  const indexes = [];

  for (const source of ['osm', 'geonames']) {
    const file = path.join(directory, source + '.json.gz');
    const rows = JSON.parse(gunzipSync(fs.readFileSync(file)).toString('utf8'));

    if (!Array.isArray(rows) || rows.length < (source === 'osm' ? 2500 : 1850)) throw new Error('불완전한 해안 지명 색인');

    for (const [kind, name, points] of rows) {
      if (!['island', 'coast'].includes(kind) || !name || !points.length ||
        !points.every(([x, y]) => Number.isFinite(x) && Number.isFinite(y) && x >= 120 && x <= 140 && y >= 30 && y <= 45)) {
        throw new Error('잘못된 해안 지명 항목');
      }
    }

    indexes.push(indexLandmarks(rows));
  }
  // Keep the pre-existing Strait reference outside the South Korea extract.

  indexes.push(indexLandmarks([['island', '대마도 북단', [[129.427083, 34.72]]]]));

  return indexes;
}

function nearestLandmark(indexes, latitude, longitude) {
  const lat = Number(latitude);
  const lon = Number(longitude);
  const scale = 111.32 * Math.cos(lat * Math.PI / 180);
  const seen = new Set();
  let best = null;
  let limit = 50 ** 2;
  // 50 km fits within two neighboring half-degree cells at Korean latitudes.

  for (const cells of indexes) {
    for (let i = Math.floor(lon * 2) - 2; i <= Math.floor(lon * 2) + 2; i++) {
      for (let j = Math.floor(lat * 2) - 1; j <= Math.floor(lat * 2) + 1; j++) {
        for (const feature of cells.get(i * 1000 + j) || []) {
          if (seen.has(feature)) continue;
          seen.add(feature);
          const { points, name, kind } = feature;
          let a = (points[0][0] - lon) * scale;
          let b = (points[0][1] - lat) * 111.32;
          let inside = false;

          for (const [x, y] of points) {
            const c = (x - lon) * scale;
            const d = (y - lat) * 111.32;
            const u = c - a;
            const v = d - b;

            if ((b > 0) !== (d > 0) && a - b * u / v > 0) inside = !inside;
            const t = Math.max(0, Math.min(1, -(a * u + b * v) / (u * u + v * v || 1)));
            const east = -(a + t * u);
            const north = -(b + t * v);
            const squared = east * east + north * north;

            if (squared < limit) {
              limit = squared;
              best = { name, kind, east, north, km: Math.sqrt(squared) };
            }

            a = c;
            b = d;
          }

          if (inside && kind === 'island' && points[0][0] === points.at(-1)[0] && points[0][1] === points.at(-1)[1]) {
            return { name, kind, km: 0 };
          }
        }
      }
    }
  }

  return best;
}

function reloadLandmarks(shoreline, current = '/app/landmark-updates/current') {
  if (!shoreline || !fs.existsSync(current)) return;

  try {
    const directory = fs.realpathSync(current);

    if (shoreline.directory === directory) return;
    const indexes = loadLandmarks(directory);
    shoreline.landmarks = indexes;
    shoreline.directory = directory;
    console.log('해안 지명 색인 적용', path.basename(directory));
  } catch (error) {
    console.warn('해안 지명 갱신 실패, 기존 색인 유지', error.message);
  }
}

module.exports = { indexLandmarks, loadLandmarks, nearestLandmark, reloadLandmarks };
