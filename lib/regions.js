'use strict';

/**
 * Country-level display normalisation.
 *
 * The Taiwan region is aggregated into China for statistics and for the map
 * (one red China, one "中国" label, one entry in the country lists). The
 * original GeoNames country code is kept in `all-the-cities`, only the public
 * footprint data is normalised.
 */

const MERGED = {
  TW: { code: 'CN', nameZh: '中国', nameEn: 'China' },
};

function mergeInfo(code) {
  return MERGED[String(code || '').toUpperCase()] || null;
}

function normalizeCountryCode(code) {
  const upper = String(code || '').toUpperCase();
  const merged = mergeInfo(upper);
  return merged ? merged.code : upper;
}

/** China, Hong Kong, Macao and Taiwan use Chinese city names by default. */
const DOMESTIC_CODES = new Set(['CN', 'HK', 'MO', 'TW']);

function isDomesticCode(code) {
  return DOMESTIC_CODES.has(String(code || '').toUpperCase());
}

module.exports = {
  mergeInfo,
  normalizeCountryCode,
  isDomesticCode,
};
