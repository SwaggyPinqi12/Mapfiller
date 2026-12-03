'use strict';

/**
 * Background photo scanner.
 *
 * A scan consists of two phases:
 *  1. indexing: walk every configured directory and collect image files;
 *  2. scanning: read EXIF GPS data and merge the resulting cities into the
 *     store, one file at a time so the job can be cancelled at any moment.
 */

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const exifr = require('exifr');

const geo = require('./geo');
const store = require('./store');
const logs = require('./logs');

const IMAGE_EXTENSIONS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.tif',
  '.tiff',
  '.heic',
  '.heif',
  '.webp',
  '.avif',
]);

/** @type {Map<string, object>} */
const jobs = new Map();

function timestamp() {
  return new Date().toISOString();
}

function isImageFile(filePath) {
  return IMAGE_EXTENSIONS.has(path.extname(filePath).toLowerCase());
}

function createJob(directories) {
  const startedAt = timestamp();
  return {
    id: crypto.randomUUID(),
    status: 'running',
    stage: 'indexing',
    directories,
    totalFiles: 0,
    indexedFiles: 0,
    processed: 0,
    currentFile: '',
    gpsCount: 0,
    noGpsCount: 0,
    errorCount: 0,
    addedCityCount: 0,
    addedCountryCount: 0,
    startedAt,
    finishedAt: null,
    logName: logs.logFileName(new Date(startedAt)),
    errors: [],
    files: [],
    citySummary: [],
    countrySummary: [],
    addedCities: [],
    addedCountries: [],
    cancelRequested: false,
  };
}

function publicJob(job) {
  if (!job) return null;
  return {
    id: job.id,
    status: job.status,
    stage: job.stage,
    directories: job.directories,
    totalFiles: job.totalFiles,
    indexedFiles: job.indexedFiles,
    processed: job.processed,
    currentFile: job.currentFile,
    gpsCount: job.gpsCount,
    noGpsCount: job.noGpsCount,
    errorCount: job.errorCount,
    addedCityCount: job.addedCityCount,
    addedCountryCount: job.addedCountryCount,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
    logName: job.logName,
    cancelRequested: job.cancelRequested,
    errors: job.errors.slice(0, 20),
    message: job.message || '',
  };
}

function isAbsoluteDirectory(value) {
  return typeof value === 'string' && value.trim() && path.isAbsolute(value.trim());
}

/**
 * Recursively collect image files. Symlinks are ignored to avoid cycles.
 */
async function collectImages(job, directories) {
  const found = [];
  const seen = new Set();
  const stack = [];

  for (const directory of directories) {
    stack.push(path.resolve(directory));
  }

  while (stack.length) {
    if (job.cancelRequested) break;
    const current = stack.pop();
    let entries;
    try {
      entries = await fsp.readdir(current, { withFileTypes: true });
    } catch (error) {
      job.errorCount += 1;
      job.errors.push({ path: current, message: `无法读取目录: ${error.message}`, at: timestamp() });
      continue;
    }

    for (const entry of entries) {
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(fullPath);
      } else if (entry.isFile() && isImageFile(fullPath)) {
        if (seen.has(fullPath)) continue;
        seen.add(fullPath);
        found.push(fullPath);
        job.indexedFiles = found.length;
      }
    }
  }

  found.sort((a, b) => a.localeCompare(b));
  return found;
}

async function readPhotoMeta(filePath) {
  // `gps: true` makes exifr expose the computed `latitude` / `longitude`
  // fields; a `pick` list would discard those computed values.
  const parsed = await exifr.parse(filePath, { gps: true });
  if (!parsed) return { gps: null, takenAt: null };
  const lat = Number(parsed.latitude);
  const lng = Number(parsed.longitude);
  const gps =
    Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180
      ? { lat, lng }
      : null;
  const takenAt =
    parsed.DateTimeOriginal instanceof Date && !Number.isNaN(parsed.DateTimeOriginal.getTime())
      ? parsed.DateTimeOriginal.toISOString()
      : typeof parsed.DateTimeOriginal === 'string'
        ? parsed.DateTimeOriginal
        : null;
  return { gps, takenAt };
}

function bumpSummary(map, key, factory) {
  const current = map.get(key);
  if (current) current.count += 1;
  else map.set(key, { ...factory(), count: 1 });
}

async function runJob(job) {
  const countriesBefore = new Set(
    Object.values(store.getState().cities).map((city) => city.countryCode)
  );
  const citySummary = new Map();
  const countrySummary = new Map();
  const addedCountryCodes = new Set();

  try {
    const files = await collectImages(job, job.directories);
    job.totalFiles = files.length;
    job.indexedFiles = files.length;
    job.stage = 'scanning';

    if (job.cancelRequested) {
      job.status = 'cancelled';
      job.stage = 'done';
      job.message = '扫描已取消';
    } else {
      for (let index = 0; index < files.length; index += 1) {
        if (job.cancelRequested) {
          job.status = 'cancelled';
          job.message = '用户取消了扫描';
          break;
        }

        const filePath = files[index];
        job.currentFile = filePath;
        const record = { path: filePath, status: 'existing', gps: null, city: null, error: null, takenAt: null };

        try {
          const meta = await readPhotoMeta(filePath);
          record.gps = meta.gps;
          record.takenAt = meta.takenAt;

          if (!meta.gps) {
            record.status = 'skipped-no-gps';
            job.noGpsCount += 1;
          } else {
            job.gpsCount += 1;
            const city = geo.lookup(meta.gps.lat, meta.gps.lng);
            if (!city) {
              record.status = 'error';
              record.error = '无法匹配最近城市';
              job.errorCount += 1;
              job.errors.push({ path: filePath, message: record.error, at: timestamp() });
            } else {
              record.city = {
                key: city.key,
                name: city.name,
                nameZh: city.nameZh,
                countryCode: city.countryCode,
                countryName: city.countryName,
              };

              const result = await store.addCity(city, 'scan', { skipSave: true });
              if (result.suppressed && result.reason === 'country-excluded') {
                record.status = 'skipped-country-excluded';
              } else {
                record.status = result.added ? 'added' : 'existing';
                if (result.added) {
                  job.addedCityCount += 1;
                  job.addedCities.push({
                    key: city.key,
                    name: city.name,
                    nameZh: city.nameZh,
                    countryCode: city.countryCode,
                    countryName: city.countryName,
                  });
                  if (!countriesBefore.has(city.countryCode) && !addedCountryCodes.has(city.countryCode)) {
                    addedCountryCodes.add(city.countryCode);
                    job.addedCountries.push({
                      code: city.countryCode,
                      name: city.countryName,
                      nameEn: city.countryNameEn,
                    });
                  }
                }
              }

              bumpSummary(citySummary, city.key, () => ({
                key: city.key,
                name: city.name,
                nameZh: city.nameZh,
                countryCode: city.countryCode,
                countryName: city.countryName,
              }));
              bumpSummary(countrySummary, city.countryCode, () => ({
                code: city.countryCode,
                name: city.countryName,
                nameEn: city.countryNameEn,
              }));
            }
          }
        } catch (error) {
          record.status = 'error';
          record.error = error && error.message ? error.message : String(error);
          job.errorCount += 1;
          job.errors.push({ path: filePath, message: record.error, at: timestamp() });
        }

        job.files.push(record);
        job.processed = index + 1;
        if (job.processed % 20 === 0) await store.flush();
      }

      job.addedCityCount = job.addedCities.length;
      job.addedCountryCount = job.addedCountries.length;
      job.citySummary = [...citySummary.values()].sort((a, b) => b.count - a.count);
      job.countrySummary = [...countrySummary.values()].sort((a, b) => b.count - a.count);

      if (job.status === 'running') {
        job.status = 'completed';
        job.message = '扫描完成';
      }
    }
  } catch (error) {
    job.status = 'failed';
    job.message = error && error.message ? error.message : String(error);
    job.errorCount += 1;
    job.errors.push({ path: '', message: job.message, at: timestamp() });
  } finally {
    try {
      await store.flush();
      job.finishedAt = timestamp();
      job.stage = 'done';
      job.currentFile = '';
      job.logName = await logs.writeScanLog(job);
      // The full per-file list now lives in the log file; keeping it in memory
      // would waste a lot of RAM after scanning tens of thousands of photos.
      job.files = [];
    } catch (error) {
      console.error(`[scanner] 写入扫描日志失败: ${error.message}`);
      job.message = `${job.message || ''}（日志写入失败: ${error.message}）`;
    }
  }

  return job;
}

/**
 * Start a scan. Only one scan may run at a time.
 * @param {string[]} directories absolute paths
 */
async function startScan(directories) {
  const active = getActiveJob();
  if (active) {
    const error = new Error('已有扫描任务正在运行');
    error.status = 409;
    error.scanId = active.id;
    throw error;
  }

  const normalized = [...new Set(
    (Array.isArray(directories) ? directories : [])
      .map((directory) => String(directory || '').trim())
      .filter((directory) => directory && isAbsoluteDirectory(directory))
  )];

  if (!normalized.length) {
    const error = new Error('请至少提供一个绝对路径');
    error.status = 400;
    throw error;
  }

  for (const directory of normalized) {
    let stat;
    try {
      stat = await fsp.stat(directory);
    } catch {
      const error = new Error(`目录不存在: ${directory}`);
      error.status = 400;
      throw error;
    }
    if (!stat.isDirectory()) {
      const error = new Error(`不是目录: ${directory}`);
      error.status = 400;
      throw error;
    }
  }

  const job = createJob(normalized);
  jobs.set(job.id, job);
  // Deliberately not awaited: the HTTP request returns immediately.
  runJob(job).catch((error) => {
    job.status = 'failed';
    job.message = error.message;
    job.finishedAt = timestamp();
    job.stage = 'done';
    console.error(`[scanner] 扫描失败: ${error.stack || error.message}`);
  });
  return publicJob(job);
}

function getJob(id) {
  return jobs.get(id) || null;
}

function getPublicJob(id) {
  return publicJob(jobs.get(id));
}

function getActiveJob() {
  for (const job of jobs.values()) {
    if (job.status === 'running') return job;
  }
  return null;
}

function cancelJob(id) {
  const job = jobs.get(id);
  if (!job) return { ok: false, error: '扫描任务不存在', status: 404 };
  if (job.status !== 'running') return { ok: false, error: '扫描任务已结束', status: 409 };
  job.cancelRequested = true;
  job.stage = 'cancelling';
  return { ok: true, job: publicJob(job) };
}

module.exports = {
  IMAGE_EXTENSIONS,
  startScan,
  getJob,
  getPublicJob,
  getActiveJob,
  cancelJob,
  isImageFile,
};
