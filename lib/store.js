'use strict';

/**
 * Persistence for `data/visited.json`.
 *
 * Every write goes to a temporary file first and is then renamed over the
 * target, so a crash can never leave a half written JSON file behind.
 */

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const cityNames = require('./cityNames');
const { mergeInfo, normalizeCountryCode } = require('./regions');

const ROOT = path.join(__dirname, '..');
const DATA_DIR = process.env.MAPFILLER_DATA_DIR
  ? path.resolve(process.env.MAPFILLER_DATA_DIR)
  : path.join(ROOT, 'data');
const DATA_FILE = path.join(DATA_DIR, 'visited.json');

const DEFAULT_CONFIG = {
  directories: [],
  thresholdZoom: 5,
  chinaCityZoom: 6,
  cityNameMode: cityNames.DEFAULT_NAME_MODE,
};

function emptyState() {
  return {
    cities: {},
    excluded: [],
    excludedCountries: [],
    config: { ...DEFAULT_CONFIG },
  };
}

let state = null;
let ready = null;
let writeChain = Promise.resolve();
let dirty = false;

function uniqueStrings(value) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((item) => typeof item === 'string' && item.trim()).map((item) => item.trim()))];
}

function normalizeConfig(raw) {
  const config = { ...DEFAULT_CONFIG, ...(raw && typeof raw === 'object' ? raw : {}) };
  return {
    directories: uniqueStrings(config.directories),
    thresholdZoom: clampThreshold(config.thresholdZoom),
    chinaCityZoom: clampChinaCityZoom(config.chinaCityZoom),
    cityNameMode: cityNames.normalizeMode(config.cityNameMode),
  };
}

function clampThreshold(value) {
  const number = Math.round(Number(value));
  if (!Number.isFinite(number)) return DEFAULT_CONFIG.thresholdZoom;
  return Math.min(10, Math.max(1, number));
}

function clampChinaCityZoom(value) {
  const number = Math.round(Number(value));
  if (!Number.isFinite(number)) return DEFAULT_CONFIG.chinaCityZoom;
  return Math.min(10, Math.max(2, number));
}

function normalizeCity(raw, key) {
  if (!raw || typeof raw !== 'object') return null;
  const lat = Number(raw.lat);
  const lng = Number(raw.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

  let cityKey = raw.key || key;
  const keyPrefix =
    typeof cityKey === 'string' && cityKey.includes(':')
      ? cityKey.slice(0, cityKey.indexOf(':')).toUpperCase()
      : '';
  const rawCode = String(raw.countryCode || keyPrefix || '').toUpperCase();
  const merged = mergeInfo(rawCode);
  const countryCode = merged ? merged.code : rawCode;

  // Migrate legacy TW keys to the merged CN key.
  if (merged && typeof cityKey === 'string') {
    const separator = cityKey.indexOf(':');
    if (separator > 0) cityKey = `${countryCode}${cityKey.slice(separator)}`;
  }

  const name = String(raw.name || raw.key || key);
  // Re-resolve Chinese names on load so improved mappings also apply to
  // footprints that were stored by older versions.
  const resolvedNameZh = cityNames.zhName(name, countryCode, lat, lng);

  return {
    key: cityKey,
    name,
    nameZh: resolvedNameZh || String(raw.nameZh || ''),
    countryCode,
    countryName: merged ? merged.nameZh : String(raw.countryName || raw.countryCode || ''),
    countryNameEn: merged ? merged.nameEn : String(raw.countryNameEn || raw.countryName || ''),
    lat,
    lng,
    enabled: raw.enabled !== false,
    sources: uniqueStrings(raw.sources).length ? uniqueStrings(raw.sources) : ['scan'],
    addedAt: raw.addedAt || new Date().toISOString(),
  };
}

function normalizeState(raw) {
  const base = emptyState();
  if (!raw || typeof raw !== 'object') return base;

  // `cities` may be an object (current format) or an array (legacy format).
  const entries = Array.isArray(raw.cities)
    ? raw.cities.map((city) => [city && city.key, city])
    : Object.entries(raw.cities || {});
  const keyMap = new Map();
  for (const [key, value] of entries) {
    const city = normalizeCity(value, key);
    if (city) {
      base.cities[city.key] = city;
      if (key && key !== city.key) keyMap.set(key, city.key);
    }
  }

  base.excluded = uniqueStrings(raw.excluded)
    .map((key) => keyMap.get(key) || key)
    .filter((key) => base.cities[key]);
  base.excludedCountries = [
    ...new Set(uniqueStrings(raw.excludedCountries).map((code) => normalizeCountryCode(code))),
  ];
  base.config = normalizeConfig(raw.config);
  for (const key of base.excluded) base.cities[key].enabled = false;
  return base;
}

async function load() {
  if (state) return state;
  await fsp.mkdir(DATA_DIR, { recursive: true });
  try {
    const text = await fsp.readFile(DATA_FILE, 'utf8');
    state = normalizeState(JSON.parse(text));
  } catch (error) {
    if (error.code !== 'ENOENT') {
      console.error(`[store] 无法读取 ${DATA_FILE}，将使用空白数据: ${error.message}`);
    }
    state = emptyState();
    await save();
  }
  return state;
}

function init() {
  if (!ready) ready = load();
  return ready;
}

function save() {
  if (!state) return Promise.resolve();
  dirty = false;
  const payload = `${JSON.stringify(state, null, 2)}\n`;
  writeChain = writeChain
    .then(async () => {
      await fsp.mkdir(DATA_DIR, { recursive: true });
      const tmp = path.join(DATA_DIR, `.visited.${process.pid}.${Date.now()}.tmp`);
      await fsp.writeFile(tmp, payload, 'utf8');
      await fsp.rename(tmp, DATA_FILE);
    })
    .catch((error) => {
      dirty = true;
      console.error(`[store] 保存失败: ${error.message}`);
    });
  return writeChain;
}

/** Persist pending changes (used by the scanner to batch writes). */
async function flush() {
  if (!dirty) return;
  await save();
}

function isCountryExcluded(code) {
  return state.excludedCountries.includes(normalizeCountryCode(code));
}

/**
 * Add (or merge) a city. Existing cities are never duplicated.
 * @param {object} city result of geo.lookup()
 * @param {'scan'|'manual'} source
 * @param {{skipSave?:boolean}} [options]
 */
async function addCity(city, source = 'scan', options = {}) {
  await init();
  if (!city || !city.key) return { added: false, suppressed: true, reason: 'invalid' };

  const countryCode = normalizeCountryCode(city.countryCode);
  if (isCountryExcluded(countryCode)) {
    return { added: false, suppressed: true, reason: 'country-excluded' };
  }

  const separator = city.key.indexOf(':');
  const cityKey =
    countryCode && separator > 0 ? `${countryCode}${city.key.slice(separator)}` : city.key;
  const existing = state.cities[cityKey];
  if (existing) {
    if (!existing.sources.includes(source)) existing.sources.push(source);
    if (!existing.nameZh && city.nameZh) existing.nameZh = city.nameZh;
    if (!existing.countryName && city.countryName) existing.countryName = city.countryName;
    dirty = true;
    if (!options.skipSave) await save();
    return { added: false, city: existing, suppressed: false };
  }

  const entry = {
    key: cityKey,
    name: city.name,
    nameZh: city.nameZh || '',
    countryCode,
    countryName: city.countryName,
    countryNameEn: city.countryNameEn || city.countryName,
    lat: Number(city.lat),
    lng: Number(city.lng),
    enabled: !state.excluded.includes(cityKey),
    sources: [source],
    addedAt: new Date().toISOString(),
  };
  state.cities[entry.key] = entry;
  dirty = true;
  if (!options.skipSave) await save();
  return { added: true, city: entry, suppressed: false };
}

async function toggleCity(key, enabled) {
  await init();
  const city = state.cities[key];
  if (!city) return { ok: false, error: '城市不存在' };
  city.enabled = Boolean(enabled);
  const excluded = new Set(state.excluded);
  if (city.enabled) excluded.delete(key);
  else excluded.add(key);
  state.excluded = [...excluded];
  await save();
  return { ok: true, city };
}

async function clearCities(scope = 'all', countryCode = '') {
  await init();
  if (scope === 'country') {
    const code = normalizeCountryCode(countryCode);
    if (!code) return { removed: 0, error: '缺少国家代码' };
    let removed = 0;
    for (const [key, city] of Object.entries(state.cities)) {
      if (city.countryCode === code) {
        delete state.cities[key];
        removed += 1;
      }
    }
    state.excluded = state.excluded.filter((key) => !state.cities[key]);
    await save();
    return { removed, countryCode: code };
  }
  if (scope === 'all') {
    const removed = Object.keys(state.cities).length;
    state.cities = {};
    state.excluded = [];
    await save();
    return { removed };
  }
  return { removed: 0, error: '未知的清空范围' };
}

async function setCountryExcluded(countryCode, excluded) {
  await init();
  const code = normalizeCountryCode(countryCode);
  if (!code) return { ok: false, error: '缺少国家代码' };
  const set = new Set(state.excludedCountries);
  if (excluded) set.add(code);
  else set.delete(code);
  state.excludedCountries = [...set];
  await save();
  return { ok: true, countryCode: code, excluded: Boolean(excluded) };
}

async function setCityExcluded(key, excluded) {
  await init();
  const city = state.cities[key];
  if (!city) return { ok: false, error: '城市不存在' };
  city.enabled = !excluded;
  const set = new Set(state.excluded);
  if (excluded) set.add(key);
  else set.delete(key);
  state.excluded = [...set];
  await save();
  return { ok: true, city };
}

function resolveCityKey(key) {
  if (state.cities[key]) return key;
  if (typeof key !== 'string') return key;
  const separator = key.indexOf(':');
  if (separator <= 0) return key;
  const code = normalizeCountryCode(key.slice(0, separator));
  const mergedKey = `${code}${key.slice(separator)}`;
  return state.cities[mergedKey] ? mergedKey : key;
}

async function deleteCity(key) {
  await init();
  const resolved = resolveCityKey(key);
  const city = state.cities[resolved];
  if (!city) return { ok: false, error: '城市不存在' };
  delete state.cities[resolved];
  state.excluded = state.excluded.filter((item) => item !== resolved);
  await save();
  return { ok: true, city };
}

/**
 * Apply an action to the cities that were added by a particular scan.
 * `block` keeps the records but hides them (an exclusion), `restore` undoes
 * such a block, and `delete` removes them so a future scan can add them again.
 * @param {string[]} keys city keys recorded in the scan log
 * @param {'block'|'restore'|'delete'} action
 */
async function applyScanCities(keys, action) {
  await init();
  if (action !== 'block' && action !== 'restore' && action !== 'delete') {
    return { error: '未知操作', affected: 0 };
  }

  const targets = [...new Set((Array.isArray(keys) ? keys : []).map(resolveCityKey))];
  let affected = 0;

  if (action === 'delete') {
    for (const key of targets) {
      if (!state.cities[key]) continue;
      delete state.cities[key];
      affected += 1;
    }
    state.excluded = state.excluded.filter((key) => Boolean(state.cities[key]));
  } else if (action === 'block') {
    const excluded = new Set(state.excluded);
    for (const key of targets) {
      const city = state.cities[key];
      if (!city) continue;
      city.enabled = false;
      excluded.add(key);
      affected += 1;
    }
    state.excluded = [...excluded];
  } else {
    const excluded = new Set(state.excluded);
    for (const key of targets) {
      const city = state.cities[key];
      if (!city) continue;
      if (!city.enabled || excluded.has(key)) {
        city.enabled = true;
        excluded.delete(key);
        affected += 1;
      }
    }
    state.excluded = [...excluded];
  }

  if (affected) await save();
  return { affected, action };
}

async function updateConfig(patch) {
  await init();
  const next = { ...state.config };
  if (patch && Object.prototype.hasOwnProperty.call(patch, 'directories')) {
    next.directories = uniqueStrings(patch.directories);
  }
  if (patch && Object.prototype.hasOwnProperty.call(patch, 'thresholdZoom')) {
    next.thresholdZoom = clampThreshold(patch.thresholdZoom);
  }
  if (patch && Object.prototype.hasOwnProperty.call(patch, 'chinaCityZoom')) {
    next.chinaCityZoom = clampChinaCityZoom(patch.chinaCityZoom);
  }
  if (patch && Object.prototype.hasOwnProperty.call(patch, 'cityNameMode')) {
    next.cityNameMode = cityNames.normalizeMode(patch.cityNameMode);
  }
  state.config = normalizeConfig(next);
  await save();
  return state.config;
}

/** Serialisable state for the UI (cities of excluded countries are hidden). */
function getPublicState(extra = {}) {
  const hiddenCountries = new Set(state.excludedCountries);
  const cities = Object.values(state.cities).filter((city) => !hiddenCountries.has(city.countryCode));
  cities.sort((a, b) => {
    if (a.countryCode !== b.countryCode) return a.countryCode.localeCompare(b.countryCode);
    return a.name.localeCompare(b.name);
  });

  const countries = new Map();
  for (const city of cities) {
    const entry = countries.get(city.countryCode) || {
      code: city.countryCode,
      name: city.countryName,
      nameEn: city.countryNameEn,
      total: 0,
      enabled: 0,
    };
    entry.total += 1;
    if (city.enabled) entry.enabled += 1;
    countries.set(city.countryCode, entry);
  }

  const enabledCities = cities.filter((city) => city.enabled);
  const enabledCountries = new Set(enabledCities.map((city) => city.countryCode));

  return {
    cities,
    excluded: state.excluded,
    excludedCountries: state.excludedCountries,
    config: { ...state.config },
    stats: {
      cityCount: cities.length,
      enabledCityCount: enabledCities.length,
      countryCount: countries.size,
      enabledCountryCount: enabledCountries.size,
    },
    countrySummary: [...countries.values()].sort((a, b) =>
      String(a.name).localeCompare(String(b.name), 'zh-Hans-CN')
    ),
    ...extra,
  };
}

module.exports = {
  ROOT,
  DATA_DIR,
  DATA_FILE,
  DEFAULT_CONFIG,
  init,
  addCity,
  toggleCity,
  deleteCity,
  clearCities,
  setCountryExcluded,
  setCityExcluded,
  applyScanCities,
  updateConfig,
  getPublicState,
  isCountryExcluded,
  flush,
  save,
  getState: () => state,
};
