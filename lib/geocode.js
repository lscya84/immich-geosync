const { canonicalState, reconcile } = require('./boundaries');
const { fetchVworldAddressDetailed, fetchNaverAddressDetailed } = require('./providers');
const { translateLocation } = require('./geocode-utils');
const { compareProviderAddresses } = require('./address-validation');

async function reverseGeocode(lat, lon, config, options = {}) {
  if (lat == null || lon == null || Number.isNaN(Number(lat)) || Number.isNaN(Number(lon))) {
    throw new Error('lat/lon must be valid numbers');
  }

  const latitude = Number(lat);
  const longitude = Number(lon);
  const preferBuildingName = options.preferBuildingName !== false;
  const includeRaw = options.includeRaw === true;

  const vworldResult = await fetchVworldAddressDetailed(latitude, longitude, config);
  const vworldAddress = vworldResult.address;
  let address = vworldAddress ? { ...vworldAddress } : null;
  let naverResult = { address: null, attempted: false, provider: 'naver', reason: 'not-requested' };
  let naverAddress = null;

  if (options.verifyBoth || !address || (preferBuildingName && !address?.poiName)) {
    naverResult = await fetchNaverAddressDetailed(latitude, longitude, config);
    naverAddress = naverResult.address;
  }

  if (!address && naverAddress) {
    address = { ...naverAddress };
  }

  if (!address) {
    return {
      ok: false,
      lat: latitude,
      lon: longitude,
      error: 'No reverse geocoding result',
      diagnostics: {
        vworld: {
          attempted: vworldResult.attempted,
          reason: vworldResult.reason,
          statusCode: vworldResult.statusCode || 0,
        },
        naver: {
          attempted: naverResult.attempted,
          resultCode: naverResult.resultCode,
          reason: naverResult.reason,
          statusCode: naverResult.statusCode || 0,
        },
      },
    };
  }

  const agreement = reconcile(vworldAddress, naverAddress);

  if (agreement?.resolution === 'common') {
    address = { ...agreement, country: '대한민국', provider: 'common' };
  }

  if (agreement?.resolution !== 'common') {
    if (preferBuildingName && !address.poiName && naverAddress?.poiName) {
      address.poiName = naverAddress.poiName;
    }

    if (!address.country && naverAddress?.country) address.country = naverAddress.country;

    if (!address.state && naverAddress?.state) address.state = naverAddress.state;

    if (!address.city && naverAddress?.city) address.city = naverAddress.city;

    if (!address.legalDong && naverAddress?.legalDong) address.legalDong = naverAddress.legalDong;

    if (!address.roadAddress && naverAddress?.roadAddress) address.roadAddress = naverAddress.roadAddress;

    if (!address.jibunAddress && naverAddress?.jibunAddress) address.jibunAddress = naverAddress.jibunAddress;

    const mappedState = translateLocation(address.state);
    const mappedCity = translateLocation(address.city);

    if (mappedState) address.state = mappedState;

    if (mappedCity) address.city = mappedCity;

    if (preferBuildingName && address.poiName && address.city && !address.city.includes(address.poiName)) {
      address.city = `${address.city} (${address.poiName})`.trim();
    }

  }

  address.state = canonicalState(address.state);

  const result = {
    ok: true,
    lat: latitude,
    lon: longitude,
    summary: {
      country: address.country || '',
      state: address.state || '',
      city: address.city || '',
      legalDong: address.legalDong || '',
      buildingName: address.poiName || '',
      roadAddress: address.roadAddress || '',
      jibunAddress: address.jibunAddress || '',
      selectedProvider: address.provider || '',
      resolution: agreement?.resolution || 'review',
      providerAgreement: compareProviderAddresses(vworldAddress, naverAddress),
    },
    providers: {
      vworld: vworldAddress ? {
        country: vworldAddress.country || '',
        state: vworldAddress.state || '',
        city: vworldAddress.city || '',
        legalDong: vworldAddress.legalDong || '',
        buildingName: vworldAddress.poiName || '',
        roadAddress: vworldAddress.roadAddress || '',
        jibunAddress: vworldAddress.jibunAddress || '',
      } : null,
      naver: naverAddress ? {
        country: naverAddress.country || '',
        state: naverAddress.state || '',
        city: naverAddress.city || '',
        legalDong: naverAddress.legalDong || '',
        buildingName: naverAddress.poiName || '',
        roadAddress: naverAddress.roadAddress || '',
        jibunAddress: naverAddress.jibunAddress || '',
      } : null,
    },
    diagnostics: {
      vworld: {
        attempted: vworldResult.attempted,
        reason: vworldResult.reason,
        statusCode: vworldResult.statusCode || 0,
      },
      naver: {
        attempted: naverResult.attempted,
        reason: naverResult.reason,
        statusCode: naverResult.statusCode || 0,
      },
    },
  };

  if (includeRaw) {
    result.raw = {
      selected: address,
      vworld: vworldAddress,
      naver: naverAddress,
    };
  }

  return result;
}

module.exports = {
  reverseGeocode,
  fetchVworldAddressDetailed,
  fetchNaverAddressDetailed,
  translateLocation,
};
