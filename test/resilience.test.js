const test = require('node:test');
const assert = require('node:assert/strict');
const { openDatabase } = require('../lib/db-retry');
const http = require('../lib/http');
const { reverseGeocode } = require('../lib/geocode');
const { checkCredentials } = require('../lib/providers');
const { isNotFoundDiagnostics } = require('../lib/offshore');
const { indexLandmarks, loadLandmarks, nearestLandmark } = require('../lib/landmarks');

test('database retry replaces and closes rejected clients, caps backoff', async () => {
  const clients = [];
  const waits = [];

  class Client {
    constructor() { clients.push(this); }
    async connect() {
      assert.equal(this.used, undefined);
      this.used = true;

      if (clients.length < 3) throw new Error('not ready');
    }
    async end() { this.closed = true; }
  }

  const db = await openDatabase(Client, { dbRetryLimit: 3, dbRetryDelayMs: 20000 }, ms => waits.push(ms));
  assert.equal(db, clients[2]);
  assert.deepEqual(waits, [20000, 30000]);
  assert.deepEqual(clients.map(c => !!c.closed), [true, true, false]);
});

test('database authentication errors do not loop', async () => {
  class Client {
    async connect() { throw Object.assign(new Error('denied'), { code: '28P01' }); }
    async end() {}
  }

  await assert.rejects(openDatabase(Client, { dbRetryLimit: 5 }, assert.fail), { code: '28P01' });
});

const vOk = { ok: true, statusCode: 200, data: { response: { status: 'OK', result: [
  { type: 'parcel', structure: { level1: '서울특별시', level2: '중구', level4L: '태평로1가' } },
] } } };

const nOk = { ok: true, statusCode: 200, data: { status: { code: 0 }, results: [
  { name: 'legalcode', region: { area1: { name: '서울특별시' }, area2: { name: '중구' }, area3: { name: '태평로1가' } } },
] } };

const nMiss = { ok: true, statusCode: 200, data: { status: { code: 3 }, results: [] } };
const vMiss = { ok: true, statusCode: 200, data: { response: { status: 'NOT_FOUND' } } };
const both = { vworldKey: 'one', naverId: 'two', naverSecret: 'three' };

test('single providers, key expiry, cooldown, rotation and HTTP failures', async t => {
  let v = vOk, n = nOk;
  const calls = { v: 0, n: 0 };
  t.mock.method(http, 'fetchJsonDetailed', async url => {
    const provider = url.includes('vworld.kr') ? 'v' : 'n';
    calls[provider]++;

    return provider === 'v' ? v : n;
  });
  const lookup = config => reverseGeocode(37.5663, 126.9779, config);
  const onlyN = { ...both, vworldKey: '' };
  const onlyV = { ...both, naverSecret: '' };
  await checkCredentials(both);
  await checkCredentials(both);
  assert.deepEqual(calls, { v: 1, n: 1 });
  assert.equal((await lookup(onlyN)).summary.selectedProvider, 'naver');
  assert.equal((await lookup(onlyV)).summary.selectedProvider, 'vworld');
  assert.deepEqual(calls, { v: 2, n: 2 });
  v = vMiss;
  n = nMiss;

  for (const config of [onlyN, onlyV, both]) assert.equal(isNotFoundDiagnostics((await lookup(config)).diagnostics), true);
  v = { ok: true, statusCode: 200, data: { response: { status: 'ERROR', error: { code: 'EXPIRE_KEY' } } } };
  assert.equal(isNotFoundDiagnostics((await lookup(both)).diagnostics), false);
  const count = calls.v;
  n = nOk;
  const fallback = await lookup(both);
  assert.equal(fallback.summary.selectedProvider, 'naver');
  assert.equal(fallback.diagnostics.vworld.reason, 'EXPIRE_KEY');
  assert.equal(calls.v, count);
  n = { ok: false, statusCode: 401 };
  v = vOk;
  const rotated = { ...both, vworldKey: 'replacement' };
  assert.equal((await lookup(rotated)).summary.selectedProvider, 'vworld');
  v = vMiss;
  assert.equal(isNotFoundDiagnostics((await lookup(rotated)).diagnostics), false);
  v = { ok: false, statusCode: 503 };
  n = nOk;
  assert.equal((await lookup({ ...rotated, naverSecret: 'new' })).summary.selectedProvider, 'naver');
  assert.equal(isNotFoundDiagnostics((await lookup({})).diagnostics), false);
});

test('distance uses the nearest segment and excludes interior island points', () => {
  const index = [indexLandmarks([['island', '섬', [[126,35],[126.5,35],[126.5,35.3],[126,35.3],[126,35]]],
    ['coast', '항구', [[126.25,34.8]]]])];

  assert.equal(nearestLandmark(index, 35.15, 126.25).km, 0);
  const near = nearestLandmark(index, 34.95, 126.25);
  assert.equal(near.name, '섬');
  assert.ok(Math.abs(near.km - 5.566) < 0.01);
  assert.equal(nearestLandmark(index, 34.81, 126.25).name, '항구');
  assert.equal(nearestLandmark(index, 37, 129), null);
});

test('the national sources include islands and coastal features across Korea', () => {
  const indexes = loadLandmarks();
  const names = new Set();

  for (const cells of indexes) for (const features of cells.values()) for (const { name } of features) names.add(name);

  for (const name of ['독도','울릉도','제주도','백령도','강화도','마라도','가거도','거제도','인천항','속초항','해운대해수욕장']) {
    assert.ok(names.has(name), name);
  }

  assert.ok(names.size > 3000);
});
