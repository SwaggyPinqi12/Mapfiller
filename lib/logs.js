'use strict';

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');

const ROOT = path.join(__dirname, '..');
const LOG_DIR = process.env.MAPFILLER_LOG_DIR
  ? path.resolve(process.env.MAPFILLER_LOG_DIR)
  : path.join(ROOT, 'logs');
const LOG_NAME_PATTERN = /^scan-[A-Za-z0-9._-]+\.json$/;

function logFileName(date = new Date()) {
  const stamp = date.toISOString().replace(/[:.]/g, '-');
  return `scan-${stamp}.json`;
}

function countGps(files) {
  return files.filter((file) => file && file.gps).length;
}

/**
 * Normalise a log written by an older version (or a truncated one).
 * Missing aggregates are recomputed from the per-file records.
 */
function normalizeLog(raw, name) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const files = (Array.isArray(source.files) ? source.files : []).map((file) => {
    const gps = file && file.gps
      ? { lat: Number(file.gps.lat), lng: Number(file.gps.lng) }
      : file && file.latitude != null && file.longitude != null
        ? { lat: Number(file.latitude), lng: Number(file.longitude) }
        : null;
    return {
      path: (file && (file.path || file.file)) || '',
      status: (file && file.status) || (file && file.error ? 'error' : gps ? 'added' : 'no-gps'),
      gps: gps && Number.isFinite(gps.lat) && Number.isFinite(gps.lng) ? gps : null,
      city: (file && file.city) || null,
      error: (file && file.error) || null,
      takenAt: (file && file.takenAt) || null,
    };
  });

  return {
    name,
    id: source.id || name,
    status: source.status || 'completed',
    startedAt: source.startedAt || source.timestamp || null,
    finishedAt: source.finishedAt || null,
    directories: Array.isArray(source.directories) ? source.directories : [],
    totalFiles: Number.isFinite(source.totalFiles) ? source.totalFiles : files.length,
    processed: Number.isFinite(source.processed) ? source.processed : files.length,
    gpsCount: Number.isFinite(source.gpsCount) ? source.gpsCount : countGps(files),
    noGpsCount: Number.isFinite(source.noGpsCount)
      ? source.noGpsCount
      : files.filter((file) => file.status === 'no-gps' || file.status === 'skipped-no-gps').length,
    errorCount: Number.isFinite(source.errorCount)
      ? source.errorCount
      : files.filter((file) => file.status === 'error' || file.error).length,
    addedCityCount: Number.isFinite(source.addedCityCount)
      ? source.addedCityCount
      : Array.isArray(source.addedCities)
        ? source.addedCities.length
        : 0,
    addedCountryCount: Number.isFinite(source.addedCountryCount)
      ? source.addedCountryCount
      : Array.isArray(source.addedCountries)
        ? source.addedCountries.length
        : 0,
    countries: Array.isArray(source.countries) ? source.countries : [],
    cities: Array.isArray(source.cities) ? source.cities : [],
    addedCities: Array.isArray(source.addedCities) ? source.addedCities : [],
    addedCountries: Array.isArray(source.addedCountries) ? source.addedCountries : [],
    errors: Array.isArray(source.errors) ? source.errors : [],
    files,
  };
}

async function writeScanLog(job) {
  await fsp.mkdir(LOG_DIR, { recursive: true });
  const name = job.logName || logFileName(new Date(job.startedAt || Date.now()));
  const payload = {
    version: 1,
    id: job.id,
    status: job.status === 'running' ? 'completed' : job.status,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
    directories: job.directories,
    totalFiles: job.totalFiles,
    processed: job.processed,
    gpsCount: job.gpsCount,
    noGpsCount: job.noGpsCount,
    errorCount: job.errorCount,
    addedCityCount: job.addedCityCount,
    addedCountryCount: job.addedCountryCount,
    countries: job.countrySummary || [],
    cities: job.citySummary || [],
    addedCities: job.addedCities || [],
    addedCountries: job.addedCountries || [],
    errors: job.errors || [],
    files: job.files || [],
  };
  const target = path.join(LOG_DIR, name);
  const tmp = path.join(LOG_DIR, `.${name}.${process.pid}.tmp`);
  await fsp.writeFile(tmp, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  await fsp.rename(tmp, target);
  return name;
}

async function listLogs(limit = 100) {
  await fsp.mkdir(LOG_DIR, { recursive: true });
  const entries = await fsp.readdir(LOG_DIR, { withFileTypes: true });
  const names = entries
    .filter((entry) => entry.isFile() && LOG_NAME_PATTERN.test(entry.name))
    .map((entry) => entry.name)
    .sort()
    .reverse()
    .slice(0, limit);

  const result = [];
  for (const name of names) {
    const filePath = path.join(LOG_DIR, name);
    try {
      const raw = JSON.parse(await fsp.readFile(filePath, 'utf8'));
      const log = normalizeLog(raw, name);
      result.push({
        name,
        id: log.id,
        status: log.status,
        startedAt: log.startedAt,
        finishedAt: log.finishedAt,
        totalFiles: log.totalFiles,
        gpsCount: log.gpsCount,
        addedCityCount: log.addedCityCount,
        addedCountryCount: log.addedCountryCount,
        errorCount: log.errorCount,
        directories: log.directories,
      });
    } catch (error) {
      result.push({
        name,
        status: 'invalid',
        startedAt: null,
        finishedAt: null,
        totalFiles: 0,
        gpsCount: 0,
        addedCityCount: 0,
        addedCountryCount: 0,
        errorCount: 0,
        directories: [],
        error: error.message,
      });
    }
  }
  return result;
}

async function readLog(name) {
  if (!LOG_NAME_PATTERN.test(String(name || ''))) {
    const error = new Error('非法的日志文件名');
    error.status = 400;
    throw error;
  }
  const filePath = path.join(LOG_DIR, name);
  let raw;
  try {
    raw = JSON.parse(await fsp.readFile(filePath, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') {
      const notFound = new Error('日志不存在');
      notFound.status = 404;
      throw notFound;
    }
    const invalid = new Error(`日志内容无法解析: ${error.message}`);
    invalid.status = 422;
    throw invalid;
  }
  return normalizeLog(raw, name);
}

module.exports = {
  ROOT,
  LOG_DIR,
  logFileName,
  writeScanLog,
  listLogs,
  readLog,
};
