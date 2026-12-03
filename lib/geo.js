'use strict';

/**
 * Offline geographic lookups.
 *
 * - Cities: `all-the-cities` (~135k GeoNames places), indexed in a grid whose
 *   cell size is 0.01° (coordinates quantised to 4 decimals) so a nearest
 *   neighbour query only touches a handful of cells.
 * - Countries: `world-countries` (Chinese names from `translations.zho`).
 * - Map: `world-atlas` 1:50m country borders converted with `topojson-client`
 *   and cut at the antimeridian with `antimeridian-ts`.
 */

const allCities = require('all-the-cities');
const worldCountries = require('world-countries');
const { feature: topoFeature } = require('topojson-client');
const { fixGeoJson } = require('antimeridian-ts');
const cityNames = require('./cityNames');
const { normalizeCountryCode } = require('./regions');

const GRID_SIZE = 0.01; // degrees, index keys are built from 4-decimal coordinates
const MAX_RING = 250; // ~275 km before falling back to a global scan
const EARTH_RADIUS_KM = 6371;

/** @type {Array<{cityId:number,name:string,country:string,lat:number,lng:number,population:number}>} */
const cityList = [];
/** @type {Map<string, number[]>} */
const cityGrid = new Map();

const countryByIso2 = new Map();
const countryByIso3 = new Map();
const countryByNumeric = new Map();
const countryByName = new Map();

function normalizeCountryKey(name) {
  return String(name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z]/g, '');
}

for (const country of worldCountries) {
  countryByIso2.set(country.cca2, country);
  countryByIso3.set(country.cca3, country);
  if (country.ccn3) countryByNumeric.set(country.ccn3, country);
  countryByName.set(normalizeCountryKey(country.name.common), country);
  if (country.name.official) countryByName.set(normalizeCountryKey(country.name.official), country);
  for (const alt of country.altSpellings || []) {
    const key = normalizeCountryKey(alt);
    if (key && !countryByName.has(key)) countryByName.set(key, country);
  }
}

function buildCityIndex() {
  for (const entry of allCities) {
    if (!entry || !entry.loc || !Array.isArray(entry.loc.coordinates)) continue;
    const lng = Number(entry.loc.coordinates[0]);
    const lat = Number(entry.loc.coordinates[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    const index = cityList.length;
    cityList.push({
      cityId: entry.cityId,
      name: entry.name,
      country: entry.country,
      lat,
      lng,
      population: Number(entry.population) || 0,
    });
    const key = gridKey(lat, lng);
    const bucket = cityGrid.get(key);
    if (bucket) bucket.push(index);
    else cityGrid.set(key, [index]);
  }
}

function gridKey(lat, lng) {
  // Quantise to 4 decimals first, then bucket into a 0.01° cell.
  const qLat = Number(lat.toFixed(4));
  const qLng = Number(lng.toFixed(4));
  return `${Math.floor(qLng / GRID_SIZE)}:${Math.floor(qLat / GRID_SIZE)}`;
}

function toRad(value) {
  return (value * Math.PI) / 180;
}

function haversineKm(lat1, lng1, lat2, lng2) {
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(a)));
}

buildCityIndex();

/** Country metadata keyed by ISO alpha-2 (falls back to the raw code). */
function getCountry(code) {
  const iso2 = normalizeCountryCode(code);
  const country = countryByIso2.get(iso2);
  if (!country) {
    return {
      code: iso2,
      name: iso2,
      nameEn: iso2,
      nameZh: iso2,
      iso3: '',
      lat: 0,
      lng: 0,
    };
  }
  const nameZh =
    (country.translations && country.translations.zho && country.translations.zho.common) ||
    country.name.common;
  return {
    code: country.cca2,
    name: country.name.common,
    nameEn: country.name.common,
    nameZh,
    iso3: country.cca3,
    lat: Array.isArray(country.latlng) ? country.latlng[0] : 0,
    lng: Array.isArray(country.latlng) ? country.latlng[1] : 0,
  };
}

function nearestCityIndex(lat, lng) {
  let bestIndex = -1;
  let bestDistance = Infinity;

  const gx = Math.floor(Number(lng.toFixed(4)) / GRID_SIZE);
  const gy = Math.floor(Number(lat.toFixed(4)) / GRID_SIZE);

  for (let ring = 0; ring <= MAX_RING; ring += 1) {
    for (let dx = -ring; dx <= ring; dx += 1) {
      for (let dy = -ring; dy <= ring; dy += 1) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
        const bucket = cityGrid.get(`${gx + dx}:${gy + dy}`);
        if (!bucket) continue;
        for (const index of bucket) {
          const city = cityList[index];
          const distance = haversineKm(lat, lng, city.lat, city.lng);
          if (
            distance < bestDistance - 0.05 ||
            (Math.abs(distance - bestDistance) <= 0.05 &&
              bestIndex >= 0 &&
              city.population > cityList[bestIndex].population)
          ) {
            bestDistance = distance;
            bestIndex = index;
          }
        }
      }
    }
    // Any point outside the visited rings is at least ring * 0.01° away.
    if (bestIndex >= 0 && bestDistance <= ring * GRID_SIZE * 111 * 0.9) break;
  }

  if (bestIndex < 0) {
    // Ocean / very remote place: fall back to a full scan (still fast enough).
    for (let index = 0; index < cityList.length; index += 1) {
      const city = cityList[index];
      const distance = haversineKm(lat, lng, city.lat, city.lng);
      if (distance < bestDistance) {
        bestDistance = distance;
        bestIndex = index;
      }
    }
  }

  return { index: bestIndex, distanceKm: bestDistance };
}

/**
 * GeoNames contains a lot of neighbourhoods (Gulou, Eixample, West End, ...).
 * After finding the closest place we look at the same country within 40 km and
 * prefer well populated cities: a photo of Beijing should be "Beijing", not the
 * nearest hutong. The score balances population and distance so a photo taken
 * in a real suburb still resolves to that suburb.
 */
function preferredCityIndex(lat, lng, countryCode, radiusKm = 25) {
  const gx = Math.floor(Number(lng.toFixed(4)) / GRID_SIZE);
  const gy = Math.floor(Number(lat.toFixed(4)) / GRID_SIZE);
  const maxRing = Math.ceil(radiusKm / (GRID_SIZE * 111));
  let bestIndex = -1;
  let bestScore = -1;
  let bestDistance = Infinity;

  for (let ring = 0; ring <= maxRing; ring += 1) {
    for (let dx = -ring; dx <= ring; dx += 1) {
      for (let dy = -ring; dy <= ring; dy += 1) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
        const bucket = cityGrid.get(`${gx + dx}:${gy + dy}`);
        if (!bucket) continue;
        for (const index of bucket) {
          const city = cityList[index];
          if (city.country !== countryCode) continue;
          const distance = haversineKm(lat, lng, city.lat, city.lng);
          if (distance > radiusKm) continue;
          const score = Math.sqrt(Math.max(city.population, 0)) / (distance + 1);
          if (
            score > bestScore + 1e-9 ||
            (Math.abs(score - bestScore) <= 1e-9 && distance < bestDistance)
          ) {
            bestScore = score;
            bestIndex = index;
            bestDistance = distance;
          }
        }
      }
    }
  }

  return bestIndex >= 0 ? { index: bestIndex, distanceKm: bestDistance } : null;
}

function makeCityKey(city, countryCode) {
  const code = countryCode || normalizeCountryCode(city.country);
  if (city.cityId != null) return `${code}:${city.cityId}`;
  return `${code}:${city.lat.toFixed(4)}:${city.lng.toFixed(4)}`;
}

/**
 * Reverse geocode a coordinate into the nearest city.
 * @param {number} lat
 * @param {number} lng
 * @returns {null|{key:string,name:string,nameZh:string,countryCode:string,
 *   countryName:string,countryNameEn:string,lat:number,lng:number,distanceKm:number}}
 */
function lookup(lat, lng) {
  const latitude = Number(lat);
  const longitude = Number(lng);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) return null;
  if (!cityList.length) return null;

  const nearest = nearestCityIndex(latitude, longitude);
  if (nearest.index < 0) return null;

  const nearestCity = cityList[nearest.index];
  const preferred = preferredCityIndex(latitude, longitude, nearestCity.country);
  const chosen = preferred && preferred.index >= 0 ? preferred : nearest;
  const city = cityList[chosen.index];
  const distanceKm = chosen.distanceKm;
  const country = getCountry(city.country);

  return {
    key: makeCityKey(city, country.code),
    name: city.name,
    nameZh: cityNames.zhName(city.name, country.code, city.lat, city.lng),
    countryCode: country.code,
    countryName: country.nameZh,
    countryNameEn: country.nameEn,
    lat: city.lat,
    lng: city.lng,
    distanceKm: Math.round(distanceKm * 10) / 10,
  };
}

/** All countries known to `world-countries`, sorted by Chinese name. */
function getAllCountries() {
  const byCode = new Map();
  for (const country of worldCountries) {
    const meta = getCountry(country.cca2);
    if (!byCode.has(meta.code)) {
      byCode.set(meta.code, {
        code: meta.code,
        name: meta.name,
        nameEn: meta.nameEn,
        nameZh: meta.nameZh,
      });
    }
  }
  const list = [...byCode.values()];
  list.sort((a, b) => a.nameZh.localeCompare(b.nameZh, 'zh-Hans-CN'));
  return list;
}

function geometryCrossesAntimeridian(geometry) {
  if (!geometry) return false;
  let crosses = false;
  const walk = (node) => {
    if (crosses || !Array.isArray(node)) return;
    if (typeof node[0] === 'number') return;
    if (node.length && typeof node[0][0] === 'number') {
      for (let i = 1; i < node.length; i += 1) {
        if (Math.abs(node[i][0] - node[i - 1][0]) > 180) {
          crosses = true;
          return;
        }
      }
      return;
    }
    for (const child of node) walk(child);
  };
  walk(geometry.coordinates);
  return crosses;
}

function bboxCenter(geometry) {
  let minLat = 90;
  let maxLat = -90;
  let minLng = 180;
  let maxLng = -180;
  const walk = (node) => {
    if (!Array.isArray(node)) return;
    if (typeof node[0] === 'number') {
      const [lng, lat] = node;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
      if (lng < minLng) minLng = lng;
      if (lng > maxLng) maxLng = lng;
      return;
    }
    for (const child of node) walk(child);
  };
  walk(geometry.coordinates);
  return {
    lat: Number.isFinite(minLat) ? (minLat + maxLat) / 2 : 0,
    lng: Number.isFinite(minLng) ? (minLng + maxLng) / 2 : 0,
  };
}

let worldCache = null;
let worldJsonCache = null;

/**
 * Build the processed world GeoJSON once and cache it.
 * Properties: name, nameEn, nameZh, iso2, iso3, labelLat, labelLng, antarctica.
 */
function getWorld() {
  if (worldCache) return worldCache;

  const topology = require('world-atlas/countries-50m.json');
  const collection = topoFeature(topology, topology.objects.countries);

  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    const features = collection.features.map((source) => {
      const numeric = source.id != null ? String(source.id).padStart(3, '0') : null;
      let country = numeric ? countryByNumeric.get(numeric) : null;
      if (!country && source.properties && source.properties.name) {
        country = countryByName.get(normalizeCountryKey(source.properties.name)) || null;
      }

      const meta = country ? getCountry(country.cca2) : null;
      const fallbackName = (source.properties && source.properties.name) || 'Unknown';
      const center = bboxCenter(source.geometry);
      const properties = {
        name: meta ? meta.nameEn : fallbackName,
        nameEn: meta ? meta.nameEn : fallbackName,
        nameZh: meta ? meta.nameZh : fallbackName,
        iso2: meta ? meta.code : null,
        iso3: meta ? meta.iso3 : null,
        // Use the merged country's label point so Taiwan and the mainland
        // share one "中国" label.
        labelLat: meta ? meta.lat : center.lat,
        labelLng: meta ? meta.lng : center.lng,
        antarctica: (meta && meta.iso3 === 'ATA') || /antarctica/i.test(fallbackName),
      };

      let geometry = source.geometry;
      if (geometry && geometryCrossesAntimeridian(geometry)) {
        const fixed = fixGeoJson({
          type: 'Feature',
          properties,
          geometry,
        });
        geometry = fixed.geometry;
      }

      return {
        type: 'Feature',
        id: source.id,
        properties,
        geometry,
      };
    });
    worldCache = { type: 'FeatureCollection', features };
  } finally {
    console.warn = originalWarn;
  }

  return worldCache;
}

function getWorldJson() {
  if (!worldJsonCache) worldJsonCache = JSON.stringify(getWorld());
  return worldJsonCache;
}

module.exports = {
  lookup,
  getCountry,
  getAllCountries,
  getWorld,
  getWorldJson,
  normalizeCountryKey,
  cityCount: cityList.length,
};
