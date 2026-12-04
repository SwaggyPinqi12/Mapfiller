'use strict';

const path = require('path');
const express = require('express');

const geo = require('./lib/geo');
const chinaGeo = require('./lib/chinaGeo');
const store = require('./lib/store');
const logs = require('./lib/logs');
const scanner = require('./lib/scanner');

const ROOT = __dirname;
const PORT = Number(process.env.PORT) || 3000;

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '2mb' }));

function fail(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function withChinaLocation(city) {
  if (!['CN', 'HK', 'MO', 'TW'].includes(city.countryCode)) return city;
  const location = chinaGeo.locate(city.lat, city.lng);
  if (!location) return city;
  return {
    ...city,
    cnProvinceCode: location.provinceCode,
    cnProvince: location.provinceName,
    cnCityKey: location.cityKey,
    cnCity: location.cityName,
    cnCityShort: location.cityShortName,
  };
}

function statePayload(extra = {}) {
  const active = scanner.getActiveJob();
  const payload = store.getPublicState({
    activeScan: active ? publicActiveScan(active) : null,
    ...extra,
  });
  payload.cities = payload.cities.map(withChinaLocation);
  return payload;
}

function publicActiveScan(job) {
  return {
    id: job.id,
    status: job.status,
    stage: job.stage,
    totalFiles: job.totalFiles,
    processed: job.processed,
    currentFile: job.currentFile,
  };
}

/* -------------------------------------------------------------------------- */
/* World map                                                                  */
/* -------------------------------------------------------------------------- */

app.get('/api/world', (req, res) => {
  res.set('Content-Type', 'application/json; charset=utf-8');
  res.set('Cache-Control', 'no-cache');
  res.send(geo.getWorldJson());
});

app.get('/api/china', (req, res) => {
  res.set('Content-Type', 'application/json; charset=utf-8');
  res.set('Cache-Control', 'no-cache');
  res.send(chinaGeo.getChinaJson());
});

/* -------------------------------------------------------------------------- */
/* State / config                                                             */
/* -------------------------------------------------------------------------- */

app.get('/api/state', (req, res) => {
  res.json(statePayload());
});

app.get('/api/countries', (req, res) => {
  const state = store.getPublicState();
  res.json({
    all: geo.getAllCountries(),
    visited: state.countrySummary,
    excluded: state.excludedCountries,
  });
});

app.post('/api/config', async (req, res, next) => {
  try {
    const body = req.body || {};
    const config = await store.updateConfig({
      directories: body.directories,
      thresholdZoom: body.thresholdZoom,
      chinaCityZoom: body.chinaCityZoom,
      cityNameMode: body.cityNameMode,
    });
    res.json({ ok: true, config, state: statePayload() });
  } catch (error) {
    next(error);
  }
});

/* -------------------------------------------------------------------------- */
/* Scanning                                                                   */
/* -------------------------------------------------------------------------- */

app.post('/api/scan', async (req, res, next) => {
  try {
    const body = req.body || {};
    const config = store.getState().config;
    const directories =
      body.directories !== undefined ? body.directories : config.directories;
    const list = Array.isArray(directories) ? directories : [];
    const clean = [...new Set(list.map((item) => String(item || '').trim()).filter(Boolean))];

    if (!clean.length) throw fail(400, '请先填写至少一个照片目录（每行一个绝对路径）');
    if (!clean.every((directory) => path.isAbsolute(directory))) {
      throw fail(400, '目录必须是绝对路径，例如 D:\\Photos 或 /home/me/Pictures');
    }

    await store.updateConfig({ directories: clean });
    const job = await scanner.startScan(clean);
    res.status(202).json({ ok: true, job });
  } catch (error) {
    next(error);
  }
});

app.get('/api/scan/:id', (req, res) => {
  const job = scanner.getPublicJob(req.params.id);
  if (!job) throw fail(404, '扫描任务不存在');
  res.json(job);
});

app.post('/api/scan/:id/cancel', (req, res) => {
  const result = scanner.cancelJob(req.params.id);
  if (!result.ok) throw fail(result.status || 400, result.error || '无法取消扫描');
  res.json({ ok: true, job: result.job });
});

/* -------------------------------------------------------------------------- */
/* Logs                                                                       */
/* -------------------------------------------------------------------------- */

app.get('/api/logs', async (req, res, next) => {
  try {
    res.json({ logs: await logs.listLogs() });
  } catch (error) {
    next(error);
  }
});

app.get('/api/logs/:name', async (req, res, next) => {
  try {
    res.json(await logs.readLog(req.params.name));
  } catch (error) {
    next(error);
  }
});

app.post('/api/logs/:name/cities', async (req, res, next) => {
  try {
    const action = (req.body || {}).action;
    if (action !== 'block' && action !== 'restore' && action !== 'delete') {
      throw fail(400, 'action 必须是 block、restore 或 delete');
    }
    const log = await logs.readLog(req.params.name);
    const keys = [...new Set((log.addedCities || []).map((city) => city && city.key).filter(Boolean))];
    if (!keys.length) throw fail(400, '该次扫描没有新增城市');

    const result = await store.applyScanCities(keys, action);
    if (result.error) throw fail(400, result.error);

    res.json({
      ok: true,
      action,
      requested: keys.length,
      affected: result.affected,
      state: statePayload(),
    });
  } catch (error) {
    next(error);
  }
});

/* -------------------------------------------------------------------------- */
/* Cities                                                                     */
/* -------------------------------------------------------------------------- */

app.post('/api/cities', async (req, res, next) => {
  try {
    const body = req.body || {};
    const lat = Number(body.lat);
    const lng = Number(body.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      throw fail(400, '缺少有效的经纬度');
    }
    if (Math.abs(lat) > 90 || Math.abs(lng) > 180) {
      throw fail(400, '经纬度超出范围');
    }

    const city = geo.lookup(lat, lng);
    if (!city) throw fail(422, '无法在该位置匹配到城市');
    if (store.isCountryExcluded(city.countryCode)) {
      throw fail(409, `${city.countryName} 已被排除，无法添加该城市`);
    }

    const result = await store.addCity(city, 'manual');
    res.json({
      ok: true,
      added: result.added,
      city: result.city || city,
      distanceKm: city.distanceKm,
      state: statePayload(),
    });
  } catch (error) {
    next(error);
  }
});

app.post('/api/cities/delete', async (req, res, next) => {
  try {
    const body = req.body || {};
    if (!body.key) throw fail(400, '缺少城市 key');
    const result = await store.deleteCity(String(body.key));
    if (!result.ok) throw fail(404, result.error);
    res.json({ ok: true, city: result.city, state: statePayload() });
  } catch (error) {
    next(error);
  }
});

app.post('/api/cities/toggle', async (req, res, next) => {
  try {
    const body = req.body || {};
    if (!body.key) throw fail(400, '缺少城市 key');
    const result = await store.toggleCity(String(body.key), Boolean(body.enabled));
    if (!result.ok) throw fail(404, result.error);
    res.json({ ok: true, state: statePayload() });
  } catch (error) {
    next(error);
  }
});

app.post('/api/cities/clear', async (req, res, next) => {
  try {
    const body = req.body || {};
    const scope = body.scope === 'country' ? 'country' : body.scope === 'all' ? 'all' : null;
    if (!scope) throw fail(400, '请指定清空范围');
    const result = await store.clearCities(scope, body.countryCode);
    if (result.error) throw fail(400, result.error);
    res.json({
      ok: true,
      removed: result.removed,
      scope,
      countryCode: result.countryCode || null,
      state: statePayload(),
    });
  } catch (error) {
    next(error);
  }
});

app.post('/api/exclusions', async (req, res, next) => {
  try {
    const body = req.body || {};
    const type = body.type === 'city' ? 'city' : 'country';
    const action = body.action === 'remove' ? 'remove' : 'add';
    const excluded = action === 'add';

    if (type === 'country') {
      const code = String(body.countryCode || body.code || '').trim().toUpperCase();
      if (!code) throw fail(400, '缺少国家代码');
      const result = await store.setCountryExcluded(code, excluded);
      if (!result.ok) throw fail(400, result.error);
    } else {
      const key = String(body.key || '').trim();
      if (!key) throw fail(400, '缺少城市 key');
      const result = await store.setCityExcluded(key, excluded);
      if (!result.ok) throw fail(404, result.error);
    }

    res.json({
      ok: true,
      type,
      action,
      state: statePayload(),
    });
  } catch (error) {
    next(error);
  }
});

/* -------------------------------------------------------------------------- */
/* Static assets                                                              */
/* -------------------------------------------------------------------------- */

app.use(
  '/vendor/leaflet',
  express.static(path.join(ROOT, 'node_modules', 'leaflet', 'dist'), {
    index: false,
    maxAge: '7d',
  })
);
app.use(express.static(path.join(ROOT, 'public')));
app.use('/docs', express.static(path.join(ROOT, 'docs')));

app.use('/api', (req, res) => {
  res.status(404).json({ error: '接口不存在' });
});

/* -------------------------------------------------------------------------- */
/* Errors                                                                     */
/* -------------------------------------------------------------------------- */

app.use((error, req, res, next) => {
  if (res.headersSent) {
    next(error);
    return;
  }
  const status = Number(error.status) >= 400 ? Number(error.status) : 500;
  if (status >= 500) console.error(error.stack || error);
  res.status(status).json({ error: error.message || '服务器内部错误' });
});

async function main() {
  await store.init();
  app.listen(PORT, () => {
    const state = store.getPublicState();
    console.log(`Mapfiller 已启动: http://localhost:${PORT}`);
    console.log(`城市库: ${geo.cityCount} 个城市 · 已记录 ${state.stats.cityCount} 个城市`);
    if (!state.stats.cityCount) {
      console.log('提示: 在界面中输入照片目录并开始扫描，即可填充地图。');
    }
  });
}

main().catch((error) => {
  console.error('启动失败:', error);
  process.exitCode = 1;
});
