const fs = require('node:fs');
const path = require('node:path');
const { gunzipSync } = require('node:zlib');

// A band includes nearby shorelines and all crossings to the east for
// the land test. Keep byte offsets instead of copying each segment.
function loadShoreline(file = path.join(__dirname, 'coast/edges.gz')) {
  const data = gunzipSync(fs.readFileSync(file));

  if (!data.length || data.length % 16) throw new Error('Invalid shoreline index');
  const bands = new Map();

  for (let offset = 0; offset < data.length; offset += 16) {
    const y = data.readInt32BE(offset + 4) / 1e6;
    const endY = data.readInt32BE(offset + 12) / 1e6;
    const low = Math.floor((Math.min(y, endY) - 0.1) * 10);
    const high = Math.floor((Math.max(y, endY) + 0.1) * 10);

    for (let band = low; band <= high; band++) {
      if (!bands.has(band)) bands.set(band, []);
      bands.get(band).push(offset);
    }
  }

  return { data, bands };
}

function offshoreDistanceKm(shoreline, lat, lon) {
  if (!(lat >= 32 && lat <= 43 && lon >= 124 && lon <= 132)) return null;
  const segments = shoreline?.bands.get(Math.floor(lat * 10));

  if (!segments?.length) return null;
  let land = false;
  let nearest = Infinity;
  const scale = 111.32 * Math.cos(lat * Math.PI / 180);
  const { data } = shoreline;

  for (const offset of segments) {
    const x = data.readInt32BE(offset) / 1e6;
    const y = data.readInt32BE(offset + 4) / 1e6;
    const endX = data.readInt32BE(offset + 8) / 1e6;
    const endY = data.readInt32BE(offset + 12) / 1e6;

    if ((y > lat) !== (endY > lat) && x + (lat - y) * (endX - x) / (endY - y) > lon) land = !land;

    if (Math.min(x, endX) > lon + 0.15 || Math.max(x, endX) < lon - 0.15) continue;
    const a = (x - lon) * scale;
    const b = (y - lat) * 111.32;
    const u = (endX - x) * scale;
    const v = (endY - y) * 111.32;
    const t = Math.max(0, Math.min(1, -(a * u + b * v) / (u * u + v * v || 1)));
    nearest = Math.min(nearest, Math.hypot(a + t * u, b + t * v));
  }
  // Bands include at least 0.1 degrees on each side. More distant
  // segments may be outside the index, so only report a lower bound.

  return land || nearest < 2 ? null : Math.min(nearest, 10);
}

function offshoreLocation(bands, cluster) {
  const distance = offshoreDistanceKm(bands, cluster.centroidLat, cluster.centroidLon);

  if (distance === null) return null;
  const seen = new Set();

  for (const p of cluster.points) {
    const key = [p.latitude, p.longitude].join(',');

    if (seen.has(key)) continue;
    seen.add(key);
    const km = offshoreDistanceKm(bands, Number(p.latitude), Number(p.longitude));

    if (km === null || !describePosition(p.latitude, p.longitude, km)) return null;
  }

  return describePosition(cluster.centroidLat, cluster.centroidLon, distance);
}

// Coastal references are descriptive, not a test of territorial waters.
// The northern Tsushima reference is the outlying coastline in GSHHG.
const landmarks = [
  { name: '함박도', sea: '서해', lat: 37.67778, lon: 126.02806 },
  { name: '대마도 북단', sea: '대한해협', lat: 34.72, lon: 129.427083 },
];

function describePosition(lat, lon, distance) {
  for (const ref of landmarks) {
    const north = (lat - ref.lat) * 111.32;
    const east = (lon - ref.lon) * 111.32 * Math.cos(lat * Math.PI / 180);
    const km = Math.hypot(north, east);

    if (km < 2) return null;

    if (km > 20 || (km > distance + 0.1 && distance < 10)) continue;
    const bearing = Math.round(Math.atan2(east, north) * 4 / Math.PI);
    const direction = ['북', '북동', '동', '남동', '남', '남서', '서', '북서'][(bearing + 8) % 8];

    return {
      state: ref.sea,
      city: ref.name + ' 기준 ' + direction + '쪽 약 ' + km.toFixed(1) + 'km 해상 (추정)',
    };
  }

  const range = distance >= 10 ? '10km 이상' : '약 ' + distance.toFixed(1) + 'km';

  return { state: seaName(lat, lon), city: '지도상 해안에서 ' + range + ' 해상 (추정)' };
}

function seaName(lat, lon) {
  if (lon < 126.1 && lat >= 34.5 && lat < 38) return '서해';

  if (lon >= 128.7 && lon <= 130 && lat >= 34 && lat <= 35) return '대한해협';

  if (lon >= 129.6 && lat >= 36 && lat <= 38.7) return '동해';

  if (lon >= 126.5 && lon <= 128.6 && lat >= 33.6 && lat < 35) return '남해';

  return '해상';
}

function offshoreHint(shoreline, cluster) {
  const location = offshoreLocation(shoreline, cluster);

  return location ? '해상 추정 · ' + location.state + ' · ' + location.city : null;
}

// Compare the original metadata as well as the GPS so a concurrent edit
// cannot receive an estimate for an older location. Never assign a country.
async function writeOffshore(client, shoreline, cluster) {
  const location = offshoreLocation(shoreline, cluster);

  if (!location) return 0;

  const assets = cluster.points.map(({ assetId, latitude, longitude, state, city, country }) =>
    ({ assetId, latitude, longitude, state, city, country }));

  const result = await client.query(`
    UPDATE "asset_exif" AS a SET "state" = $1, "city" = $2
    FROM jsonb_to_recordset($3::jsonb) AS old(
      "assetId" uuid, latitude float8, longitude float8, state text, city text, country text
    )
    WHERE a."assetId" = old."assetId"
      AND a.latitude = old.latitude AND a.longitude = old.longitude
      AND a.country IS NOT DISTINCT FROM old.country
      AND a.state IS NOT DISTINCT FROM old.state AND a.city IS NOT DISTINCT FROM old.city
      AND (a.city IS NULL OR a.city !~ '[가-힣]' OR a.city LIKE '% 해상 (추정)')
      AND (a.state IS DISTINCT FROM $1 OR a.city IS DISTINCT FROM $2)
  `, [location.state, location.city, JSON.stringify(assets)]);

  return result.rowCount;
}

function isNotFoundDiagnostics(diagnostics) {
  const v = diagnostics?.vworld;
  const n = diagnostics?.naver;

  return v?.attempted === true && v.statusCode === 200 && v.reason === 'NOT_FOUND'
    && n?.attempted === true && n.statusCode === 200 && n.resultCode === 3;
}

function loadOptionalShoreline(file) {
  if (file === 'off') return null;

  try {
    return loadShoreline(file || undefined);
  } catch (error) {
    console.warn('해안선 자료 로드 실패, 일반 보류 기간 적용', error.message);

    return null;
  }
}

module.exports = { loadShoreline, loadOptionalShoreline, offshoreDistanceKm, offshoreHint, offshoreLocation, writeOffshore, isNotFoundDiagnostics };
