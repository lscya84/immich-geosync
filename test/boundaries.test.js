const test = require('node:test');
const assert = require('node:assert/strict');
const { canonicalState, reconcile, splitCoordinates, pointKey } = require('../lib/boundaries');
const { reloadLandmarks } = require('../lib/landmarks');

test('province renames are normalized without renaming Gyeonggi Gwangju', () => {
  assert.equal(canonicalState('전라남도'), '전남광주통합특별시');
  assert.equal(canonicalState('광주광역시'), '전남광주통합특별시');
  assert.equal(canonicalState('강원도'), '강원특별자치도');
  assert.equal(canonicalState('전라북도'), '전북특별자치도');
  assert.equal(reconcile({ state: '경기도', city: '광주시' }, null).state, '경기도');
  assert.equal(reconcile({state: '미확인', city:'중구'}, null), null);
});

test('boundary decisions never extend past the last complete shared administrative unit', () => {
  const from = (state, city) => ({state, city});
  assert.deepEqual(reconcile(from('전라남도', '담양군 담양읍'), from('전남광주통합특별시', '담양군 담양읍 학동리')),
    { state: '전남광주통합특별시', city: '담양군 담양읍', resolution: 'common' });
  assert.equal(reconcile(from('서울특별시','중구 명동1가'),from('서울특별시','중구 명동2가')).city, '중구');
  assert.equal(reconcile(from('서울특별시','중구'),from('서울특별시','종로구')), null);
  assert.equal(reconcile(from('강원도','철원군'),from('경기도','포천시')), null);
  assert.equal(reconcile(from('서울특별시','중구'),from('서울특별시','중구 (건물)')).resolution, 'exact');
});

test('a boundary splits by distinct GPS, leaving manual and offshore groups intact', () => {
  const r = {latitude: 37, longitude: 127};
  const points = [r,r,{...r, latitude:37.00001}].map((row,i)=>({...row,assetId:i}));
  const parent = {clusterKey:'grid',points};
  const cache = new Map([['grid',{status:'review_required',failureReason:'boundary-address-mismatch'}]]);
  const groups = splitCoordinates(parent,cache);
  assert.deepEqual(groups.map(g=>g.assetIds),[[0,1],[2]]);
  assert.equal(groups[0].clusterKey,pointKey(r));
  assert.equal(splitCoordinates({...parent,manualGroup:{}},cache).length,1);
  assert.equal(splitCoordinates(parent,new Map([['grid',{status:'not_found'}]])).length,1);
  assert.equal(splitCoordinates(parent,new Map([['grid',{validationStatus:'manual'}]])).length,1);
  assert.equal(splitCoordinates({...parent,points:[r]},new Map([[pointKey(r),{}]]))[0].clusterKey,pointKey(r));
});

test('missing monthly bundle keeps current index', () => {
  const original = {landmarks: []};
  reloadLandmarks(original, '/no/landmark-directory');
  assert.deepEqual(original, {landmarks: []});
});
