'use strict';

/**
 * China province / city boundaries and point lookup.
 *
 * Data: `china-geojson` (MIT, antvis/china-geojson), served locally.
 * - `China` is a FeatureCollection of provinces (adcode + short name).
 * - Every other export is one province with prefecture/county features.
 *
 * Lookups use a bounding-box test followed by ray casting, with a small cache
 * keyed by 4-decimal coordinates so repeated state requests stay cheap.
 */

const chinaGeojson = require('china-geojson');
const { union } = require('@turf/union');

const CHINA_MAP_BOUNDS = {
  view: [
    [17, 73],
    [54, 135],
  ],
  max: [
    [3, 70],
    [56, 141],
  ],
};

const EARTH_RADIUS_KM = 6371;
let dataCache = null;
let mapCache = null;
let mapJsonCache = null;
const locateCache = new Map();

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

function shortName(name) {
  return String(name || '').replace(/(特别行政区|自治州|自治区|地区|林区|市|盟|区|县)$/, '');
}

function bboxOfGeometry(geometry) {
  let minLng = 180;
  let maxLng = -180;
  let minLat = 90;
  let maxLat = -90;

  const walk = (node) => {
    if (!Array.isArray(node)) return;
    if (typeof node[0] === 'number') {
      const [lng, lat] = node;
      if (lng < minLng) minLng = lng;
      if (lng > maxLng) maxLng = lng;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
      return;
    }
    for (const child of node) walk(child);
  };

  if (geometry && geometry.coordinates) walk(geometry.coordinates);
  return [minLng, minLat, maxLng, maxLat];
}

function centerForFeature(feature) {
  const cp = feature.properties && feature.properties.cp;
  if (Array.isArray(cp) && Number.isFinite(cp[0]) && Number.isFinite(cp[1])) {
    return { lng: cp[0], lat: cp[1] };
  }
  const bbox = bboxOfGeometry(feature.geometry);
  return {
    lng: (bbox[0] + bbox[2]) / 2,
    lat: (bbox[1] + bbox[3]) / 2,
  };
}

function loadData() {
  if (dataCache) return dataCache;

  const provinces = [];
  const provinceByName = new Map();
  const provinceByCode = new Map();

  for (const source of chinaGeojson.China.features) {
    const props = source.properties || {};
    const name = props.name;
    if (!name) continue;
    // "南海诸岛" is a cartographic inset rectangle rather than a province; it
    // would draw an empty box in the bottom-right corner of the map.
    if (name === '南海诸岛') continue;
    const code = String(props.id || name);
    const center = centerForFeature(source);
    const bbox = bboxOfGeometry(source.geometry);
    const feature = {
      type: 'Feature',
      properties: {
        code,
        name,
        centerLat: center.lat,
        centerLng: center.lng,
        label: name !== '南海诸岛',
      },
      geometry: source.geometry,
    };
    const entry = { feature, bbox };
    provinces.push(entry);
    provinceByName.set(name, entry);
    provinceByCode.set(code, entry);
  }

  const cities = [];
  const citiesByProvince = new Map();

  for (const [provinceName, collection] of Object.entries(chinaGeojson)) {
    if (provinceName === 'China') continue;
    const province = provinceByName.get(provinceName);
    if (!province || !collection || !Array.isArray(collection.features)) continue;

    const list = [];
    for (const source of collection.features) {
      const props = source.properties || {};
      const name = String(props.name || '');
      if (!name) continue;
      const center = centerForFeature(source);
      const bbox = bboxOfGeometry(source.geometry);
      const key = `${province.feature.properties.code}:${name}`;
      const feature = {
        type: 'Feature',
        properties: {
          key,
          name,
          shortName: shortName(name),
          province: provinceName,
          provinceCode: province.feature.properties.code,
          centerLat: center.lat,
          centerLng: center.lng,
        },
        geometry: source.geometry,
      };
      const entry = { feature, bbox };
      cities.push(entry);
      list.push(entry);
    }
    citiesByProvince.set(province.feature.properties.code, list);
  }

  dataCache = {
    provinces,
    cities,
    citiesByProvince,
    provinceByName,
    provinceByCode,
  };
  return dataCache;
}

function ringContains(ring, lng, lat) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const xi = Number(ring[i][0]);
    const yi = Number(ring[i][1]);
    const xj = Number(ring[j][0]);
    const yj = Number(ring[j][1]);
    if (yi > lat !== yj > lat) {
      const x = ((xj - xi) * (lat - yi)) / (yj - yi) + xi;
      if (lng < x) inside = !inside;
    }
  }
  return inside;
}

function pointInEntry(entry, lng, lat) {
  const bbox = entry.bbox;
  if (lng < bbox[0] || lng > bbox[2] || lat < bbox[1] || lat > bbox[3]) return false;
  const geometry = entry.feature.geometry;
  if (!geometry) return false;
  const polygons =
    geometry.type === 'Polygon'
      ? [geometry.coordinates]
      : geometry.type === 'MultiPolygon'
        ? geometry.coordinates
        : [];
  for (const polygon of polygons) {
    if (!polygon.length || !ringContains(polygon[0], lng, lat)) continue;
    let inHole = false;
    for (let i = 1; i < polygon.length; i += 1) {
      if (ringContains(polygon[i], lng, lat)) {
        inHole = true;
        break;
      }
    }
    if (!inHole) return true;
  }
  return false;
}

function nearestEntry(list, lat, lng, maxKm = 300) {
  let best = null;
  let bestDistance = Infinity;
  for (const entry of list) {
    const props = entry.feature.properties;
    const distance = haversineKm(lat, lng, props.centerLat, props.centerLng);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = entry;
    }
  }
  return best && bestDistance <= maxKm ? best : null;
}

/**
 * Locate a coordinate inside China.
 * @param {number} lat
 * @param {number} lng
 * @returns {null|{provinceCode:string,provinceName:string,cityKey:string,
 *   cityName:string,cityShortName:string}}
 */
function locate(lat, lng) {
  const latitude = Number(lat);
  const longitude = Number(lng);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  if (latitude < 3 || latitude > 56 || longitude < 70 || longitude > 141) return null;

  const cacheKey = `${latitude.toFixed(4)},${longitude.toFixed(4)}`;
  if (locateCache.has(cacheKey)) return locateCache.get(cacheKey);

  const data = loadData();
  let provinceEntry = null;
  let cityEntry = null;

  for (const entry of data.provinces) {
    if (pointInEntry(entry, longitude, latitude)) {
      provinceEntry = entry;
      break;
    }
  }

  if (provinceEntry) {
    const province = provinceEntry.feature.properties;
    const provinceCities = data.citiesByProvince.get(province.code) || [];
    for (const entry of provinceCities) {
      if (pointInEntry(entry, longitude, latitude)) {
        cityEntry = entry;
        break;
      }
    }
  }

  // Coastal boundaries are simplified and a point can fall just outside its
  // province polygon while still being inside a city polygon (e.g. Sanya).
  if (!cityEntry) {
    for (const entry of data.cities) {
      if (pointInEntry(entry, longitude, latitude)) {
        cityEntry = entry;
        break;
      }
    }
    if (cityEntry && !provinceEntry) {
      provinceEntry = data.provinceByCode.get(cityEntry.feature.properties.provinceCode) || null;
    }
  }

  if (!provinceEntry) provinceEntry = nearestEntry(data.provinces, latitude, longitude, 150);
  if (!provinceEntry) {
    locateCache.set(cacheKey, null);
    return null;
  }

  const province = provinceEntry.feature.properties;
  if (!cityEntry) {
    const provinceCities = data.citiesByProvince.get(province.code) || [];
    cityEntry = nearestEntry(provinceCities, latitude, longitude, 250);
  }

  const result = {
    provinceCode: province.code,
    provinceName: province.name,
    cityKey: cityEntry ? cityEntry.feature.properties.key : '',
    cityName: cityEntry ? cityEntry.feature.properties.name : '',
    cityShortName: cityEntry ? cityEntry.feature.properties.shortName : '',
  };
  locateCache.set(cacheKey, result);
  return result;
}

/**
 * Province outlines are rebuilt from their city polygons. The original
 * province file and the city files come from slightly different
 * simplifications, which made the coastline / national border and the city
 * outer boundaries disagree at higher zooms. A union of the city polygons
 * produces a province outline that shares exactly the same outer vertices.
 */
function buildAlignedProvinces(data) {
  const features = data.provinces.map((entry) => {
    const properties = entry.feature.properties;
    const cities = data.citiesByProvince.get(properties.code) || [];
    let geometry = entry.feature.geometry;

    if (cities.length === 1) {
      geometry = cities[0].feature.geometry;
    } else if (cities.length > 1) {
      try {
        const merged = union({
          type: 'FeatureCollection',
          features: cities.map((city) => city.feature),
        });
        if (merged && merged.geometry) geometry = merged.geometry;
      } catch (error) {
        // Keep the original province geometry if the union fails.
      }
    }

    return { type: 'Feature', properties, geometry };
  });

  return { type: 'FeatureCollection', features };
}

/** Processed GeoJSON for the China mode. */
function getChinaMap() {
  if (mapCache) return mapCache;
  const data = loadData();
  mapCache = {
    provinces: buildAlignedProvinces(data),
    cities: {
      type: 'FeatureCollection',
      features: data.cities.map((entry) => entry.feature),
    },
    viewBounds: CHINA_MAP_BOUNDS.view,
    maxBounds: CHINA_MAP_BOUNDS.max,
    provinceCount: data.provinces.filter((entry) => entry.feature.properties.label).length,
    cityCount: data.cities.length,
  };
  return mapCache;
}

function getChinaJson() {
  if (!mapJsonCache) mapJsonCache = JSON.stringify(getChinaMap());
  return mapJsonCache;
}

module.exports = {
  locate,
  getChinaMap,
  getChinaJson,
};
