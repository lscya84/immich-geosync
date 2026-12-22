const { fetchVworldAddressDetailed: vworld } = require('./vworld');
const { fetchNaverAddressDetailed: naver } = require('./naver');

function createProvider(provider, request, credentials) {
  let blocked;

  return async (lat, lon, config) => {
    const keys = credentials(config);
    const empty = { provider, address: null, attempted: false, statusCode: 0 };

    if (!keys.every(Boolean)) return { ...empty, reason: 'missing-' + provider + '-key' };

    if (blocked && keys.every((key, i) => key === blocked.keys[i]) && Date.now() < blocked.until) {
      return { ...empty, reason: blocked.reason };
    }

    let result;

    try {
      result = await request(lat, lon, config);
    } catch {
      return { ...empty, attempted: true, reason: 'request-failed' };
    }

    const expired = result.reason === 'EXPIRE_KEY';

    const rejected = [401, 403].includes(result.statusCode) ||
      ['INVALID_KEY', 'INCORRECT_KEY', 'UNREGISTERED_KEY', 'INVALID_PARAMETER_KEY'].includes(result.reason);

    if (expired || rejected) {
      const reason = expired ? 'EXPIRE_KEY' : 'auth-rejected';
      blocked = { keys, reason, until: Date.now() + 3600000 };
      console.warn(provider, expired ? '인증키 만료 (EXPIRE_KEY)' : '인증 거부', '1시간 동안 해당 인증 정보 사용 보류');

      return { ...result, address: null, reason };
    }

    if (blocked) {
      if (result.address) console.log(provider, '인증 재확인 성공');
      blocked = null;
    }

    if (result.address && (!result.address.state || !result.address.city)) {
      return { ...result, address: null, reason: 'incomplete-address' };
    }

    return result;
  };
}

const fetchVworldAddressDetailed = createProvider('vworld', vworld, c => [c.vworldKey]);
const fetchNaverAddressDetailed = createProvider('naver', naver, c => [c.naverId, c.naverSecret]);

let nextProbe = 0;

// A public control point allows expiry detection even on all-cache-hit days.
async function checkCredentials(config) {
  if (Date.now() < nextProbe) return;
  nextProbe = Date.now() + 86400000;

  const results = await Promise.all([fetchVworldAddressDetailed, fetchNaverAddressDetailed].map(
    fetchAddress => fetchAddress(37.5663, 126.9779, config),
  ));

  for (const result of results) {
    if (result.address) console.log(result.provider, '주소 조회 인증 정상');
    else if (!result.reason.startsWith('missing-')) console.warn(result.provider, '기준점 조회 실패', result.statusCode);
  }

  if (results.every(r => r.reason.startsWith('missing-'))) console.warn('사용 가능한 주소 API 인증 정보 없음');
}

module.exports = { fetchVworldAddressDetailed, fetchNaverAddressDetailed, checkCredentials };
