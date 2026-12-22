const { loadLandmarks, nearestLandmark } = require('./landmarks');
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

  return { data, bands, landmarks: loadLandmarks() };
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

function offshoreLocation(shoreline, cluster) {
  const lat = Number(cluster.centroidLat);
  const lon = Number(cluster.centroidLon);
  const distance = offshoreDistanceKm(shoreline, lat, lon);

  if (distance === null) return null;
  const reference = nearestLandmark(shoreline.landmarks, lat, lon);

  if (reference && reference.km < 2) return null;
  const seen = new Set([[lat, lon].join(',')]);

  for (const p of cluster.points) {
    const key = [p.latitude, p.longitude].join(',');

    if (seen.has(key)) continue;
    seen.add(key);

    if (offshoreDistanceKm(shoreline, Number(p.latitude), Number(p.longitude)) === null) return null;
    const near = nearestLandmark(shoreline.landmarks, p.latitude, p.longitude);

    if (near && near.km < 2) return null;
  }

  const state = seaName(lat, lon);

  if (reference) {
    const bearing = Math.round(Math.atan2(reference.east, reference.north) * 4 / Math.PI);
    const direction = ['북', '북동', '동', '남동', '남', '남서', '서', '북서'][(bearing + 8) % 8];

    return { state, city: reference.name + ' 기준 ' + direction + '쪽 약 ' + reference.km.toFixed(1) + 'km 해상 (추정)' };
  }

  const range = distance >= 10 ? '10km 이상' : '약 ' + distance.toFixed(1) + 'km';

  return { state, city: '지도상 해안에서 ' + range + ' 해상 (추정)' };
}

function seaName(lat, lon) {
  if (lon >= 125.7 && lon <= 127.3 && lat >= 32.8 && lat < 33.8) return '제주 인근 해역';

  if (lon < 126.9 && lat >= 34.5 && lat < 38.5) return '서해';

  if (lon >= 128.7 && lon <= 130 && lat >= 34 && lat <= 35.25) return '대한해협';

  if (lon >= 129.1 && lat >= 35.25 && lat <= 38.7) return '동해';

  if (lon >= 125.7 && lon <= 128.7 && lat >= 33.6 && lat < 35.25) return '남해';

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

  const vMiss = v?.attempted === true && v.statusCode === 200 && v.reason === 'NOT_FOUND';
  const nMiss = n?.attempted === true && n.statusCode === 200 && n.resultCode === 3;

  // A configured but failed provider is not evidence that the location has no address.
  return (vMiss && nMiss) || (vMiss && n?.reason === 'missing-naver-key')
    || (nMiss && v?.reason === 'missing-vworld-key');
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
