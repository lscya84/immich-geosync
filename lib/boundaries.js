const aliases = new Map([
  ['전라남도', '전남광주통합특별시'], ['광주광역시', '전남광주통합특별시'],
  ['전남', '전남광주통합특별시'], ['강원도', '강원특별자치도'],
  ['전라북도', '전북특별자치도'], ['제주도', '제주특별자치도'],
]);

const states = new Set([
  '서울특별시', '부산광역시', '대구광역시', '인천광역시', '대전광역시', '울산광역시',
  '세종특별자치시', '경기도', '강원특별자치도', '충청북도', '충청남도', '전북특별자치도',
  '전남광주통합특별시', '경상북도', '경상남도', '제주특별자치도',
]);

function canonicalState(value) {
  const name = String(value || '').trim();

  return aliases.get(name) || name;
}

function recognizedState(value) {
  return states.has(canonicalState(value));
}

function administrativeAddress(input) {
  if (!input || !recognizedState(input.state)) return null;

  if (input.country && !['대한민국','Korea','South Korea'].includes(input.country)) return null;
  const city = String(input.city || '').replace(/\s*\([^()]*\)\s*$/, '').trim().replace(/\s+/g, ' ');

  if (!/[가-힣]/.test(city)) return null;

  return { state: canonicalState(input.state), city };
}

// A disagreement can only be narrowed to shared complete administrative tokens.
function reconcile(left, right) {
  const a = administrativeAddress(left);
  const b = administrativeAddress(right);

  if ((left && !a) || (right && !b) || (!a && !b)) return null;

  if (!a || !b) return { ...(a || b), resolution: 'single' };

  if (a.state !== b.state) return null;

  if (a.city === b.city) return { ...a, resolution: 'exact' };
  const prefix = [];
  const parts = b.city.split(' ');

  for (const token of a.city.split(' ')) {
    if (parts[prefix.length] !== token || !/[시군구읍면동리]$/.test(token)) break;
    prefix.push(token);
  }

  if (!prefix.length) return null;

  return { state: a.state, city: prefix.join(' '), resolution: 'common' };
}

function pointKey(row) {
  return 'point:' + Number(row.latitude) + ':' + Number(row.longitude);
}

function splitCoordinates(cluster, cache) {
  const parent = cache.get(cluster.clusterKey);

  if (cluster.manualGroup || cluster.overrideRule || parent?.validationStatus === 'manual') return [cluster];

  if (parent?.status === 'not_found') return [cluster];
  const buckets = new Map();

  for (const point of cluster.points) {
    const key = pointKey(point);

    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(point);
  }

  const flagged = parent?.status === 'split' || (parent?.status === 'review_required' &&
    ['boundary-address-mismatch','provider-address-mismatch','outside-south-korea-or-invalid-state'].includes(parent.failureReason));

  if (!flagged && buckets.size === 1 && !cache.has(buckets.keys().next().value)) return [cluster];

  if (parent?.status === 'review_required' && !flagged) return [cluster];

  return [...buckets].map(([key, points]) => ({
    clusterKey: key, geoCacheKey: key, clusterId: key, parentKey: cluster.clusterKey,
    centroidLat: Number(points[0].latitude), centroidLon: Number(points[0].longitude),
    points, assetIds: points.map(point => point.assetId), assetCount: points.length, uniqueCoordinateCount: 1,
  }));
}

module.exports = { canonicalState, recognizedState, reconcile, pointKey, splitCoordinates };
