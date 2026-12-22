const test = require('node:test');
const assert = require('node:assert/strict');
const { isNotFoundDiagnostics, loadShoreline, offshoreHint } = require('../lib/offshore');
const coast = loadShoreline();

function cluster(latitude, longitude) {
  return { centroidLat: latitude, centroidLon: longitude, points: [{ latitude, longitude }] };
}

test('both providers must explicitly confirm no result', () => {
  const vworld = { attempted: true, statusCode: 200, reason: 'NOT_FOUND' };
  const naver = { attempted: true, statusCode: 200, resultCode: 3 };
  assert.equal(isNotFoundDiagnostics({ vworld, naver }), true);

  for (const change of [{ attempted: false }, { statusCode: 429 }, { reason: 'ERROR' }]) {
    assert.equal(isNotFoundDiagnostics({ vworld: { ...vworld, ...change }, naver }), false);
  }

  for (const change of [{ resultCode: 0 }, { statusCode: 500 }, { attempted: false }, { resultCode: undefined }]) {
    assert.equal(isNotFoundDiagnostics({ vworld, naver: { ...naver, ...change } }), false);
  }

  assert.equal(isNotFoundDiagnostics(null), false);
});

test('inland, islands, coast, invalid coordinates and missing index are not offshore', () => {
  for (const p of [[37.5663, 126.9779], [33.36, 126.53], [37.5, 130.88], [37.67778, 126.02806],
    [35.159, 129.16], [40, 140], [NaN, 129]]) {
    assert.equal(offshoreHint(coast, cluster(...p)), null, p.join(','));
  }

  assert.equal(offshoreHint(null, cluster(36, 131)), null);
});

test('estimate uses distance, stays separate from photo fields and checks every point', () => {
  const group = cluster(36, 131);
  assert.match(offshoreHint(coast, group), /해상 추정.*10km 이상/);
  assert.deepEqual(group, cluster(36, 131));
  group.points.push({ latitude: 37.5663, longitude: 126.9779 });
  assert.equal(offshoreHint(coast, group), null);
  assert.match(offshoreHint(coast, cluster(37.67778, 125.98)), /함박도 기준 서쪽 약 4.1km/);
});

test('provider diagnostics distinguish a normal miss from an expired key', async () => {
  const http = require('../lib/http');
  const original = http.fetchJsonDetailed;
  let status = 'NOT_FOUND';
  http.fetchJsonDetailed = async url => ({
    ok: true, statusCode: 200,
    data: url.includes('vworld.kr') ? { response: { status } } : { status: { code: 3, message: 'no results' }, results: [] },
  });

  try {
    const { reverseGeocode } = require('../lib/geocode');
    const config = { vworldKey: 'example', naverId: 'example', naverSecret: 'example' };
    const miss = await reverseGeocode(36, 131, config);
    assert.equal(isNotFoundDiagnostics(miss.diagnostics), true);
    status = 'ERROR';
    const error = await reverseGeocode(36, 131, config);
    assert.equal(isNotFoundDiagnostics(error.diagnostics), false);
  } finally {
    http.fetchJsonDetailed = original;
  }
});

test('marine labels use a sea and direction without guessing country', () => {
  const { offshoreLocation } = require('../lib/offshore');
  const west = offshoreLocation(coast, cluster(37.67778, 125.98));
  assert.deepEqual(west, { state: '서해', city: '함박도 기준 서쪽 약 4.1km 해상 (추정)' });
  const strait = offshoreLocation(coast, cluster(34.8, 129.3));
  assert.equal(strait.state, '대한해협');
  assert.match(strait.city, /대마도 북단 기준 북서쪽 약 .*km 해상 \(추정\)/);
});

test('write only state and city for a group still eligible for estimates', async () => {
  const { writeOffshore } = require('../lib/offshore');
  const group = cluster(36, 131);
  let updates = 0;

  const db = { query: async (sql, params) => {
    updates++;
    assert.match(sql, /SET "state" = \$1, "city" = \$2\s+FROM/);
    assert.match(sql, /a.latitude = old.latitude AND a.longitude = old.longitude/);
    assert.match(sql, /a.city IS NOT DISTINCT FROM old.city/);
    assert.equal(params[0], '동해');
    assert.deepEqual(JSON.parse(params[2]), group.points);

    return { rowCount: 1 };
  } };

  assert.equal(await writeOffshore(db, coast, group), 1);
  assert.equal(await writeOffshore(db, null, group), 0);
  assert.equal(await writeOffshore(db, coast, cluster(37.5663, 126.9779)), 0);
  assert.equal(updates, 1);
});
