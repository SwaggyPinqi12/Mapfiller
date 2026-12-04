/* Mapfiller front-end: Leaflet map + sidebar management UI. */
(function () {
  'use strict';

  const DEFAULT_STATE = {
    cities: [],
    excluded: [],
    excludedCountries: [],
    config: {
      directories: [],
      thresholdZoom: 5,
      chinaCityZoom: 6,
      cityNameMode: 'cn-zh-other-en',
    },
    stats: { cityCount: 0, enabledCityCount: 0, countryCount: 0, enabledCountryCount: 0 },
    countrySummary: [],
    activeScan: null,
  };

  const WORLD_MAX_BOUNDS = [
    [-85.5, -190],
    [85.5, 190],
  ];

  let appState = { ...DEFAULT_STATE };
  let world = null;
  let map = null;
  let countriesLayer = null;
  let countryLabelsLayer = null;
  let citiesLayer = null;
  let countryCounts = new Map();
  let countriesAll = [];
  let countryByCode = new Map();
  let manualMode = false;
  let activeScanId = null;
  let pollTimer = null;
  let logCache = [];
  let cityFilter = '';
  let collapsedCountries = new Set();
  let collapsedProvinces = new Set();
  let modalClose = null;

  let mapMode = 'world';
  let worldView = null;
  let chinaGeoData = null;
  let chinaLoadPromise = null;
  let chinaProvinceLayer = null;
  let chinaCityLayer = null;
  let chinaProvinceBorderLayer = null;
  let chinaProvinceLabelsLayer = null;
  let chinaCityLabelsLayer = null;
  let chinaProvinceCounts = new Map();
  let chinaCityCounts = new Map();
  let lastChinaCityMode = null;
  let switchingMode = false;

  const $ = (id) => document.getElementById(id);

  /* ------------------------------------------------------------------ */
  /* Utilities                                                           */
  /* ------------------------------------------------------------------ */

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function fmtNumber(value) {
    const number = Number(value) || 0;
    return number.toLocaleString('zh-CN');
  }

  function fmtDate(value) {
    if (!value) return '—';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return String(value);
    return date.toLocaleString('zh-CN', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  function baseName(filePath) {
    const parts = String(filePath || '').split(/[\\/]/);
    return parts[parts.length - 1] || filePath;
  }

  function currentMode() {
    return appState.config.cityNameMode || 'cn-zh-other-en';
  }

  function cityLabel(city) {
    if (!city) return '';
    const mode = currentMode();
    if (mode === 'all-en') return city.name || '';
    if (mode === 'all-zh') return city.nameZh || city.name || '';
    const domestic = ['CN', 'HK', 'MO', 'TW'].includes(city.countryCode);
    return domestic ? city.nameZh || city.name || '' : city.name || '';
  }

  function countryName(code, english) {
    const country = countryByCode.get(String(code || '').toUpperCase());
    if (country) return english ? country.nameEn || country.name : country.nameZh || country.name;
    return code || '未知';
  }

  function isCityMode() {
    return Boolean(map) && map.getZoom() >= Number(appState.config.thresholdZoom || 5);
  }

  function isChinaCityMode() {
    return Boolean(map) && map.getZoom() >= Number(appState.config.chinaCityZoom || 6);
  }

  /* ------------------------------------------------------------------ */
  /* HTTP                                                                */
  /* ------------------------------------------------------------------ */

  async function request(url, options = {}) {
    let response;
    try {
      response = await fetch(url, options);
    } catch (error) {
      throw new Error(`无法连接本地服务: ${error.message}`);
    }
    const text = await response.text();
    let data = {};
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = { error: text.slice(0, 200) };
      }
    }
    if (!response.ok) {
      const error = new Error(data.error || `请求失败 (${response.status})`);
      error.status = response.status;
      error.data = data;
      throw error;
    }
    return data;
  }

  const getJSON = (url) => request(url);
  const postJSON = (url, body) =>
    request(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {}),
    });

  function applyStatePayload(payload) {
    if (!payload) return;
    appState = { ...DEFAULT_STATE, ...payload };
    appState.config = { ...DEFAULT_STATE.config, ...(payload.config || {}) };
    renderAll();
  }

  async function refreshState() {
    appState = { ...DEFAULT_STATE, ...(await getJSON('/api/state')) };
    appState.config = { ...DEFAULT_STATE.config, ...(appState.config || {}) };
    renderAll();
  }

  /* ------------------------------------------------------------------ */
  /* Map                                                                 */
  /* ------------------------------------------------------------------ */

  function setupMap() {
    const params = new URLSearchParams(window.location.search);
    const startZoom = Number(params.get('z'));
    const startLat = Number(params.get('lat'));
    const startLng = Number(params.get('lng'));
    const view = {
      center: [
        Number.isFinite(startLat) && startLat >= -85 && startLat <= 85 ? startLat : 22,
        Number.isFinite(startLng) && startLng >= -180 && startLng <= 180 ? startLng : 12,
      ],
      zoom: Number.isFinite(startZoom) ? Math.min(8, Math.max(2, startZoom)) : 2,
    };

    map = L.map('map', {
      center: view.center,
      zoom: view.zoom,
      minZoom: 2,
      maxZoom: 8,
      zoomSnap: 0.5,
      zoomDelta: 0.5,
      wheelPxPerZoomLevel: 90,
      worldCopyJump: false,
      maxBounds: WORLD_MAX_BOUNDS,
      maxBoundsViscosity: 0.9,
      attributionControl: true,
      preferCanvas: true,
    });

    L.control.zoom({ position: 'bottomright' }).addTo(map);
    map.attributionControl
      .setPrefix(false)
      .addAttribution('地图数据: <a href="https://github.com/topojson/world-atlas" target="_blank">world-atlas</a> · 渲染: Leaflet（本地）');

    map.createPane('countryLabels');
    map.getPane('countryLabels').style.zIndex = 640;
    map.getPane('countryLabels').style.pointerEvents = 'none';

    map.createPane('chinaBorders');
    map.getPane('chinaBorders').style.zIndex = 430;
    map.getPane('chinaBorders').style.pointerEvents = 'none';

    map.on('zoomend', () => {
      applyZoomMode();
      updateHud();
    });
    map.on('click', onMapClick);
  }

  function countryStyle(feature) {
    const props = feature.properties || {};
    const count = countryCounts.get(props.iso2) || 0;
    const filled = count > 0;
    const cityMode = isCityMode();
    if (props.antarctica) {
      return {
        color: 'transparent',
        weight: 0,
        fillColor: filled ? (cityMode ? '#b48790' : '#e11d48') : '#1d2b3e',
        fillOpacity: filled ? (cityMode ? 0.45 : 0.78) : 0.5,
      };
    }
    if (!filled) {
      return {
        color: 'rgba(100, 116, 139, 0.55)',
        weight: 0.6,
        opacity: 1,
        fillColor: '#2a3b52',
        fillOpacity: 0.95,
        bubblingMouseEvents: true,
      };
    }
    // At city zoom the country stays tinted with a desaturated rose so the
    // user can still see which countries are filled, without competing with
    // the bright city dots.
    return {
      color: cityMode ? 'rgba(212, 165, 174, 0.5)' : 'rgba(255, 228, 230, 0.85)',
      weight: cityMode ? 0.7 : 0.9,
      opacity: 1,
      fillColor: cityMode ? '#b48790' : '#e11d48',
      fillOpacity: cityMode ? 0.45 : 0.82,
      bubblingMouseEvents: true,
    };
  }

  function renderCountries() {
    if (!world || !map) return;
    if (countriesLayer) map.removeLayer(countriesLayer);

    countriesLayer = L.geoJSON(world, {
      style: countryStyle,
      onEachFeature: (feature, layer) => {
        const props = feature.properties || {};
        layer.on('click', (event) => {
          if (manualMode) return;
          L.DomEvent.stopPropagation(event);
          const count = countryCounts.get(props.iso2) || 0;
          L.popup({ className: 'map-popup' })
            .setLatLng(event.latlng)
            .setContent(countryPopup(props, count))
            .openOn(map);
        });
        layer.on('mouseover', () => {
          if (manualMode) return;
          const count = countryCounts.get(props.iso2) || 0;
          layer.setStyle({
            weight: 1.4,
            fillOpacity: count > 0 ? (isCityMode() ? 0.62 : 0.94) : 1,
          });
        });
        layer.on('mouseout', () => {
          if (countriesLayer) countriesLayer.resetStyle(layer);
        });
      },
    });
    countriesLayer.addTo(map);
  }

  function countryPopup(props, count) {
    const zh = props.nameZh || props.nameEn || props.name;
    const en = props.nameEn || props.name || '';
    const hasCode = Boolean(props.iso2);
    return `
      <div class="popup">
        <h3>${esc(zh)}</h3>
        <div class="popup-sub">${esc(en)}${props.iso2 ? ` · ${esc(props.iso2)}` : ''}</div>
        <div class="kv"><span>已点亮城市</span><span>${count}</span></div>
        <div class="popup-actions">
          ${count > 0 && hasCode ? `<button class="btn danger ghost" type="button" data-action="clear-country" data-code="${esc(props.iso2)}">清空该国</button>` : ''}
          ${hasCode ? `<button class="btn ghost" type="button" data-action="exclude-country" data-code="${esc(props.iso2)}">排除该国</button>` : ''}
        </div>
      </div>`;
  }

  function renderCountryLabels() {
    if (!world || !map) return;
    if (countryLabelsLayer) map.removeLayer(countryLabelsLayer);
    countryLabelsLayer = L.layerGroup();

    const english = currentMode() === 'all-en';
    const placed = new Set();
    for (const feature of world.features) {
      const props = feature.properties || {};
      if (!props.iso2 || placed.has(props.iso2)) continue;
      const count = countryCounts.get(props.iso2) || 0;
      if (!count) continue;
      placed.add(props.iso2);
      const text = english ? props.nameEn || props.name : props.nameZh || props.nameEn;
      const marker = L.marker([props.labelLat, props.labelLng], {
        pane: 'countryLabels',
        interactive: false,
        keyboard: false,
        icon: L.divIcon({
          className: 'country-label',
          html: `<span>${esc(text)}<b>${count}</b></span>`,
          iconSize: [0, 0],
          iconAnchor: [0, 0],
        }),
      });
      marker.addTo(countryLabelsLayer);
    }
    countryLabelsLayer.addTo(map);
  }

  function radiusForZoom() {
    const zoom = map ? map.getZoom() : 2;
    const threshold = Number(appState.config.thresholdZoom || 5);
    if (zoom >= threshold + 2) return 5.5;
    if (zoom >= threshold + 1) return 5;
    return 4.5;
  }

  function renderCities() {
    if (!map) return;
    if (citiesLayer) map.removeLayer(citiesLayer);
    citiesLayer = L.layerGroup();

    for (const city of appState.cities) {
      if (!city.enabled) continue;
      const dot = L.circleMarker([city.lat, city.lng], {
        radius: radiusForZoom(),
        color: '#fff1f2',
        weight: 1,
        opacity: 0.95,
        fillColor: '#fb7185',
        fillOpacity: 0.98,
        bubblingMouseEvents: true,
      });
      dot.bindTooltip(cityLabel(city), {
        permanent: true,
        direction: 'auto',
        offset: [7, 0],
        className: 'city-label',
        opacity: 1,
      });
      dot.on('click', (event) => {
        if (manualMode) return;
        L.DomEvent.stopPropagation(event);
        L.popup({ className: 'map-popup' })
          .setLatLng(dot.getLatLng())
          .setContent(cityPopup(city))
          .openOn(map);
      });
      dot.addTo(citiesLayer);
    }
    applyZoomMode();
  }

  function cityPopup(city) {
    const label = cityLabel(city);
    const sub = [city.name !== label ? city.name : '', city.nameZh && city.nameZh !== label ? city.nameZh : '']
      .filter(Boolean)
      .join(' · ');
    const sources = (city.sources || []).map((source) => (source === 'manual' ? '手动添加' : '照片扫描')).join('、');
    return `
      <div class="popup">
        <h3>${esc(label)}</h3>
        <div class="popup-sub">${esc(sub || city.countryName)}</div>
        <div class="kv"><span>国家</span><span>${esc(city.countryName)}</span></div>
        <div class="kv"><span>坐标</span><span>${Number(city.lat).toFixed(4)}, ${Number(city.lng).toFixed(4)}</span></div>
        <div class="kv"><span>来源</span><span>${esc(sources || '照片扫描')}</span></div>
        <div class="kv"><span>加入时间</span><span>${esc(fmtDate(city.addedAt))}</span></div>
        <div class="popup-actions">
          <button class="btn danger ghost" type="button" data-action="toggle-city" data-key="${esc(city.key)}" data-enabled="false">取消填充</button>
        </div>
      </div>`;
  }

  function removeWorldLayers() {
    if (!map) return;
    for (const layer of [countriesLayer, countryLabelsLayer, citiesLayer]) {
      if (layer && map.hasLayer(layer)) map.removeLayer(layer);
    }
    countriesLayer = null;
    countryLabelsLayer = null;
    citiesLayer = null;
  }

  function removeChinaLayers() {
    if (!map) return;
    for (const layer of [
      chinaProvinceLayer,
      chinaCityLayer,
      chinaProvinceBorderLayer,
      chinaProvinceLabelsLayer,
      chinaCityLabelsLayer,
    ]) {
      if (layer && map.hasLayer(layer)) map.removeLayer(layer);
    }
    chinaProvinceLayer = null;
    chinaCityLayer = null;
    chinaProvinceBorderLayer = null;
    chinaProvinceLabelsLayer = null;
    chinaCityLabelsLayer = null;
    lastChinaCityMode = null;
  }

  function computeChinaCounts() {
    chinaProvinceCounts = new Map();
    chinaCityCounts = new Map();
    for (const city of appState.cities) {
      if (!city.enabled || !city.cnProvinceCode) continue;
      chinaProvinceCounts.set(
        city.cnProvinceCode,
        (chinaProvinceCounts.get(city.cnProvinceCode) || 0) + 1
      );
      if (city.cnCityKey) {
        chinaCityCounts.set(city.cnCityKey, (chinaCityCounts.get(city.cnCityKey) || 0) + 1);
      }
    }
  }

  function chinaProvinceStyle(feature) {
    const props = feature.properties || {};
    const count = chinaProvinceCounts.get(props.code) || 0;
    const cityMode = isChinaCityMode();
    const filled = count > 0;
    if (!filled) {
      return {
        color: 'rgba(100, 116, 139, 0.55)',
        weight: 0.6,
        opacity: 1,
        fillColor: '#2a3b52',
        fillOpacity: 0.95,
        bubblingMouseEvents: true,
      };
    }
    return {
      color: cityMode ? 'rgba(255, 228, 230, 0.4)' : 'rgba(255, 228, 230, 0.85)',
      weight: cityMode ? 0.4 : 0.9,
      opacity: 1,
      fillColor: cityMode ? '#b48790' : '#e11d48',
      fillOpacity: cityMode ? 0.45 : 0.82,
      bubblingMouseEvents: true,
    };
  }

  function chinaProvinceBorderStyle() {
    const cityMode = isChinaCityMode();
    return {
      color: cityMode ? 'rgba(255, 214, 222, 0.75)' : 'rgba(226, 232, 240, 0.5)',
      weight: cityMode ? 1.7 : 1,
      opacity: 0.95,
      fill: false,
      interactive: false,
    };
  }

  function chinaCityStyle(feature) {
    const count = chinaCityCounts.get(feature.properties.key) || 0;
    return {
      color: count > 0 ? 'rgba(255, 228, 230, 0.6)' : 'rgba(148, 163, 184, 0.3)',
      weight: count > 0 ? 0.55 : 0.3,
      opacity: 1,
      fillColor: '#e11d48',
      fillOpacity: count > 0 ? 0.82 : 0,
      bubblingMouseEvents: true,
    };
  }

  function chinaProvincePopup(feature) {
    const props = feature.properties;
    const count = chinaProvinceCounts.get(props.code) || 0;
    const names = appState.cities
      .filter((city) => city.enabled && city.cnProvinceCode === props.code)
      .map(cityLabel)
      .slice(0, 8);
    return `
      <div class="popup">
        <h3>${esc(props.name)}</h3>
        <div class="popup-sub">中国 · 省级</div>
        <div class="kv"><span>已点亮足迹</span><span>${count}</span></div>
        ${names.length ? `<div class="popup-sub" style="margin-top:6px">${esc(names.join('、'))}${count > names.length ? '…' : ''}</div>` : ''}
      </div>`;
  }

  function chinaCityPopup(feature) {
    const props = feature.properties;
    const count = chinaCityCounts.get(props.key) || 0;
    const names = appState.cities
      .filter((city) => city.enabled && city.cnCityKey === props.key)
      .map(cityLabel)
      .slice(0, 8);
    return `
      <div class="popup">
        <h3>${esc(props.shortName || props.name)}</h3>
        <div class="popup-sub">${esc(props.province)} · 市级</div>
        <div class="kv"><span>已点亮足迹</span><span>${count}</span></div>
        ${names.length ? `<div class="popup-sub" style="margin-top:6px">${esc(names.join('、'))}${count > names.length ? '…' : ''}</div>` : ''}
      </div>`;
  }

  function renderChinaProvinceLabels(cityMode) {
    if (!map || !chinaGeoData) return;
    if (chinaProvinceLabelsLayer) map.removeLayer(chinaProvinceLabelsLayer);
    chinaProvinceLabelsLayer = L.layerGroup();
    for (const feature of chinaGeoData.provinces.features) {
      const props = feature.properties;
      if (!props.label) continue;
      const count = chinaProvinceCounts.get(props.code) || 0;
      if (cityMode && !count) continue;
      const marker = L.marker([props.centerLat, props.centerLng], {
        pane: 'countryLabels',
        interactive: false,
        keyboard: false,
        icon: L.divIcon({
          className: 'country-label',
          html: `<span>${esc(props.name)}${count ? `<b>${count}</b>` : ''}</span>`,
          iconSize: [0, 0],
          iconAnchor: [0, 0],
        }),
      });
      marker.addTo(chinaProvinceLabelsLayer);
    }
    chinaProvinceLabelsLayer.addTo(map);
  }

  function renderChinaCityLabels(cityMode) {
    if (!map || !chinaGeoData) return;
    if (chinaCityLabelsLayer) map.removeLayer(chinaCityLabelsLayer);
    chinaCityLabelsLayer = null;
    if (!cityMode) return;
    chinaCityLabelsLayer = L.layerGroup();
    for (const feature of chinaGeoData.cities.features) {
      const props = feature.properties;
      const count = chinaCityCounts.get(props.key) || 0;
      if (!count) continue;
      const marker = L.marker([props.centerLat, props.centerLng], {
        pane: 'countryLabels',
        interactive: false,
        keyboard: false,
        icon: L.divIcon({
          className: 'china-city-label',
          html: `<span>${esc(props.shortName || props.name)}<b>${count}</b></span>`,
          iconSize: [0, 0],
          iconAnchor: [0, 0],
        }),
      });
      marker.addTo(chinaCityLabelsLayer);
    }
    chinaCityLabelsLayer.addTo(map);
  }

  function renderChinaMap() {
    if (!map || !chinaGeoData) return;
    removeWorldLayers();
    computeChinaCounts();

    if (chinaProvinceLayer && map.hasLayer(chinaProvinceLayer)) map.removeLayer(chinaProvinceLayer);
    if (chinaCityLayer && map.hasLayer(chinaCityLayer)) map.removeLayer(chinaCityLayer);

    chinaProvinceLayer = L.geoJSON(chinaGeoData.provinces, {
      style: chinaProvinceStyle,
      onEachFeature: (feature, layer) => {
        layer.on('click', (event) => {
          if (manualMode) return;
          L.DomEvent.stopPropagation(event);
          L.popup({ className: 'map-popup' })
            .setLatLng(event.latlng)
            .setContent(chinaProvincePopup(feature))
            .openOn(map);
        });
        layer.on('mouseover', () => {
          if (manualMode) return;
          const count = chinaProvinceCounts.get(feature.properties.code) || 0;
          layer.setStyle({
            weight: 1.3,
            fillOpacity: count > 0 ? (isChinaCityMode() ? 0.65 : 0.94) : 0.78,
          });
        });
        layer.on('mouseout', () => {
          if (chinaProvinceLayer) chinaProvinceLayer.resetStyle(layer);
        });
      },
    });
    chinaProvinceLayer.addTo(map);

    chinaCityLayer = L.geoJSON(chinaGeoData.cities, {
      style: chinaCityStyle,
      onEachFeature: (feature, layer) => {
        layer.on('click', (event) => {
          if (manualMode) return;
          L.DomEvent.stopPropagation(event);
          L.popup({ className: 'map-popup' })
            .setLatLng(event.latlng)
            .setContent(chinaCityPopup(feature))
            .openOn(map);
        });
        layer.on('mouseover', () => {
          if (manualMode) return;
          const count = chinaCityCounts.get(feature.properties.key) || 0;
          layer.setStyle({ weight: 1.2, fillOpacity: count > 0 ? 0.92 : 0.12 });
        });
        layer.on('mouseout', () => {
          if (chinaCityLayer) chinaCityLayer.resetStyle(layer);
        });
      },
    });

    // Draw province borders in a separate pane above the city polygons so
    // province outlines stay clearly thicker than city outlines.
    chinaProvinceBorderLayer = L.geoJSON(chinaGeoData.provinces, {
      style: chinaProvinceBorderStyle,
      pane: 'chinaBorders',
      interactive: false,
    });
    chinaProvinceBorderLayer.addTo(map);

    const cityMode = isChinaCityMode();
    renderChinaProvinceLabels(cityMode);
    renderChinaCityLabels(cityMode);
    lastChinaCityMode = cityMode;
    applyZoomMode();
    updateHud();
  }

  function renderWorldMap() {
    if (!world || !map) return;
    removeChinaLayers();
    countryCounts = new Map();
    for (const city of appState.cities) {
      if (!city.enabled) continue;
      countryCounts.set(city.countryCode, (countryCounts.get(city.countryCode) || 0) + 1);
    }
    renderCountries();
    renderCountryLabels();
    renderCities();
    applyZoomMode();
    updateHud();
  }

  function applyZoomMode() {
    if (!map) return;

    if (mapMode === 'china') {
      if (!chinaGeoData) return;
      const cityMode = isChinaCityMode();
      const threshold = Number(appState.config.chinaCityZoom || 6);

      if (chinaProvinceLayer) chinaProvinceLayer.setStyle(chinaProvinceStyle);
      if (chinaProvinceBorderLayer) chinaProvinceBorderLayer.setStyle(chinaProvinceBorderStyle);
      if (chinaCityLayer) {
        if (cityMode) {
          if (!map.hasLayer(chinaCityLayer)) chinaCityLayer.addTo(map);
        } else if (map.hasLayer(chinaCityLayer)) {
          map.removeLayer(chinaCityLayer);
        }
      }
      if (lastChinaCityMode !== cityMode) {
        lastChinaCityMode = cityMode;
        renderChinaProvinceLabels(cityMode);
        renderChinaCityLabels(cityMode);
      }

      document.body.classList.toggle('china-city-mode', cityMode);
      const layerInfo = $('layer-info');
      if (layerInfo) {
        if (!appState.cities.length) layerInfo.textContent = '暂无足迹，先扫描照片';
        else layerInfo.textContent = cityMode
          ? `中国市级填充 · 分界缩放 ${threshold}`
          : `中国省级填充 · 分界缩放 ${threshold}`;
      }
      return;
    }

    const cityMode = isCityMode();
    const threshold = Number(appState.config.thresholdZoom || 5);

    if (countriesLayer) countriesLayer.setStyle(countryStyle);

    if (citiesLayer) {
      if (cityMode) {
        if (!map.hasLayer(citiesLayer)) citiesLayer.addTo(map);
      } else if (map.hasLayer(citiesLayer)) {
        map.removeLayer(citiesLayer);
      }
      const radius = radiusForZoom();
      citiesLayer.eachLayer((layer) => {
        if (layer.setRadius) layer.setRadius(radius);
      });
    }

    document.body.classList.toggle('city-mode', cityMode);
    const layerInfo = $('layer-info');
    if (layerInfo) {
      if (!appState.cities.length) layerInfo.textContent = '暂无足迹，先扫描照片';
      else layerInfo.textContent = cityMode
        ? `城市圆点模式 · 分界缩放 ${threshold}`
        : `国家填充模式 · 分界缩放 ${threshold}`;
    }
  }

  function updateHud() {
    if (!map) return;
    const zoom = map.getZoom();
    const china = mapMode === 'china';
    const zoomInfo = $('zoom-info');
    if (zoomInfo) {
      zoomInfo.textContent = china
        ? `缩放 ${zoom} · 中国${isChinaCityMode() ? '市级' : '省级'}`
        : `缩放 ${zoom} · ${isCityMode() ? '城市级' : '国家级'}`;
    }
    const statZoom = $('stat-zoom');
    if (statZoom) statZoom.textContent = String(zoom);
    const hint = $('manual-hint');
    if (hint) hint.classList.toggle('visible', manualMode);
    document.body.classList.toggle('manual-mode', manualMode);
  }

  function renderMap() {
    if (!map) return;
    if (mapMode === 'china') {
      if (chinaGeoData) renderChinaMap();
      return;
    }
    renderWorldMap();
  }

  async function onMapClick(event) {
    if (!manualMode) return;
    const lat = Number(event.latlng.lat.toFixed(6));
    const lng = Number(event.latlng.wrap().lng.toFixed(6));
    try {
      const data = await postJSON('/api/cities', { lat, lng, source: 'manual' });
      applyStatePayload(data.state);
      if (data.city) {
        const city = data.city;
        L.popup({ className: 'map-popup' })
          .setLatLng([city.lat, city.lng])
          .setContent(cityPopup(city))
          .openOn(map);
        toast(
          `${data.added === false ? '已存在' : '已添加'}：${cityLabel(city)} · ${countryName(city.countryCode)}`,
          'success'
        );
      }
    } catch (error) {
      toast(error.message, 'error');
    }
  }

  /* ------------------------------------------------------------------ */
  /* Rendering: sidebar                                                  */
  /* ------------------------------------------------------------------ */

  function renderAll() {
    renderStats();
    renderDirectories();
    renderSettings();
    renderSelects();
    renderExcludedList();
    renderCityList();
    renderMap();
    updateHud();
  }

  function renderStats() {
    const stats = appState.stats || {};
    $('stat-cities').textContent = fmtNumber(stats.enabledCityCount || 0);
    $('stat-countries').textContent = fmtNumber(stats.enabledCountryCount || 0);
  }

  function renderDirectories() {
    const textarea = $('directories');
    if (!textarea || document.activeElement === textarea) return;
    const directories = appState.config.directories || [];
    if (textarea.value.trim() === directories.join('\n').trim()) return;
    textarea.value = directories.join('\n');
  }

  function renderSettings() {
    const threshold = $('threshold-zoom');
    if (threshold && document.activeElement !== threshold) {
      threshold.value = String(appState.config.thresholdZoom || 5);
    }
    const chinaCityZoom = $('china-city-zoom');
    if (chinaCityZoom && document.activeElement !== chinaCityZoom) {
      chinaCityZoom.value = String(appState.config.chinaCityZoom || 6);
    }
    const mode = $('name-mode');
    if (mode && document.activeElement !== mode) mode.value = currentMode();
  }

  function optionList(items, selected, placeholder) {
    if (!items.length) return `<option value="">${esc(placeholder)}</option>`;
    return items
      .map(
        (item) =>
          `<option value="${esc(item.value)}"${item.value === selected ? ' selected' : ''}>${esc(item.label)}</option>`
      )
      .join('');
  }

  function renderSelects() {
    const visited = (appState.countrySummary || [])
      .filter((country) => country.total > 0)
      .map((country) => ({
        value: country.code,
        label: `${country.name || country.code} · ${country.total} 城`,
      }));

    const clearSelect = $('clear-country');
    if (clearSelect) {
      const selected = clearSelect.value;
      clearSelect.innerHTML = optionList(visited, selected, '暂无足迹');
      clearSelect.disabled = !visited.length;
    }

    const excludeSelect = $('exclude-country');
    if (excludeSelect) {
      const excluded = new Set(appState.excludedCountries || []);
      const selected = excludeSelect.value;
      const items = countriesAll
        .filter((country) => !excluded.has(country.code))
        .map((country) => ({
          value: country.code,
          label: `${country.nameZh} · ${country.nameEn}`,
        }));
      excludeSelect.innerHTML = optionList(items, selected, '国家列表加载中…');
      excludeSelect.disabled = !items.length;
    }
  }

  function renderExcludedList() {
    const list = $('excluded-list');
    if (!list) return;
    const excluded = appState.excludedCountries || [];
    if (!excluded.length) {
      list.innerHTML = '<li class="empty">尚未排除任何国家</li>';
      return;
    }
    list.innerHTML = excluded
      .map((code) => {
        const country = countryByCode.get(code);
        const label = country ? `${country.nameZh} ${country.nameEn}` : code;
        return `<li>${esc(label)}<button type="button" data-action="remove-exclusion" data-code="${esc(code)}" title="移除排除">×</button></li>`;
      })
      .join('');
  }

  function renderCityList() {
    const list = $('city-list');
    if (!list) return;
    const chinaMode = mapMode === 'china';
    const domesticCodes = new Set(['CN', 'HK', 'MO', 'TW']);
    const baseCities = chinaMode
      ? appState.cities.filter((city) => domesticCodes.has(city.countryCode))
      : appState.cities;
    const term = cityFilter.trim().toLowerCase();

    const cities = baseCities
      .filter((city) => {
        if (!term) return true;
        return (
          String(city.name || '').toLowerCase().includes(term) ||
          String(city.nameZh || '').toLowerCase().includes(term) ||
          String(city.countryName || '').toLowerCase().includes(term) ||
          String(city.countryCode || '').toLowerCase().includes(term) ||
          String(city.cnProvince || '').toLowerCase().includes(term) ||
          String(city.cnCity || '').toLowerCase().includes(term)
        );
      })
      .sort((a, b) => {
        if (chinaMode) {
          const provinceCompare = String(a.cnProvince || '').localeCompare(
            String(b.cnProvince || ''),
            'zh-Hans-CN'
          );
          if (provinceCompare) return provinceCompare;
        } else if (a.countryCode !== b.countryCode) {
          return a.countryCode.localeCompare(b.countryCode);
        }
        return cityLabel(a).localeCompare(cityLabel(b), 'zh-Hans-CN');
      });

    const enabled = baseCities.filter((city) => city.enabled).length;
    const countEl = $('city-count');
    if (countEl) {
      if (!baseCities.length) {
        countEl.textContent = chinaMode ? '暂无中国城市' : '暂无城市';
      } else if (chinaMode) {
        countEl.textContent = `${baseCities.length} 个中国城市 · ${enabled} 已显示`;
      } else {
        countEl.textContent = `${baseCities.length} 个 · ${enabled} 已显示`;
      }
    }

    if (!cities.length) {
      list.innerHTML = `<li class="empty-state">${
        baseCities.length
          ? '没有匹配的城市'
          : chinaMode
            ? '还没有中国城市的足迹'
            : '还没有足迹，扫描照片或手动添加城市'
      }</li>`;
      return;
    }

    const groups = new Map();
    for (const city of cities) {
      const key = chinaMode
        ? city.cnProvinceCode || city.cnProvince || '??'
        : city.countryCode || '??';
      if (!groups.has(key)) {
        groups.set(key, {
          label: chinaMode ? city.cnProvince || '未知省份' : countryName(key),
          cities: [],
        });
      }
      groups.get(key).cities.push(city);
    }

    const orderedGroups = [...groups.entries()].sort((a, b) => {
      if (chinaMode) return a[1].label.localeCompare(b[1].label, 'zh-Hans-CN');
      return a[0].localeCompare(b[0]);
    });

    const html = [];
    const filtering = Boolean(term);
    for (const [key, group] of orderedGroups) {
      // While searching, always show matching rows; collapse state only
      // applies to the normal (unfiltered) list.
      const collapsedSet = chinaMode ? collapsedProvinces : collapsedCountries;
      const collapsed = !filtering && collapsedSet.has(key);
      html.push(`
        <li class="city-group${collapsed ? ' collapsed' : ''}">
          <button type="button" class="city-group-title" data-group="${esc(key)}"
            aria-expanded="${!collapsed}" title="点击展开/收起">
            <span class="chevron">▾</span>
            <span class="group-name">${esc(group.label)}</span>
            <span class="group-meta">${group.cities.length} 城</span>
          </button>
          <ul class="city-group-list">`);
      for (const city of group.cities) {
        const label = cityLabel(city);
        const english =
          city.name && city.name !== label
            ? city.name
            : city.nameZh && city.nameZh !== label
              ? city.nameZh
              : '';
        const meta = chinaMode
          ? city.cnCityShort || city.cnCity || ''
          : city.countryName || key;
        html.push(`
            <li class="city-row${city.enabled ? '' : ' off'}">
              <label>
                <input type="checkbox" data-key="${esc(city.key)}" ${city.enabled ? 'checked' : ''}>
                <span class="city-name">${esc(label)}</span>
                ${english ? `<span class="city-en">${esc(english)}</span>` : ''}
              </label>
              ${meta ? `<span class="city-country">${esc(meta)}</span>` : ''}
              <button class="city-delete" type="button" data-action="delete-city"
                data-key="${esc(city.key)}" title="从足迹中删除 ${esc(label)}">×</button>
            </li>`);
      }
      html.push('</ul></li>');
    }
    list.innerHTML = html.join('');
  }

  /* ------------------------------------------------------------------ */
  /* Rendering: logs                                                     */
  /* ------------------------------------------------------------------ */

  const LOG_STATUS = {
    completed: { label: '完成', cls: 'ok' },
    cancelled: { label: '已取消', cls: 'warn' },
    failed: { label: '失败', cls: 'err' },
    invalid: { label: '损坏', cls: 'err' },
  };

  function renderLogs() {
    const list = $('log-list');
    if (!list) return;
    if (!logCache.length) {
      list.innerHTML = '<li class="empty-state">还没有扫描日志</li>';
      return;
    }
    list.innerHTML = logCache
      .map((log) => {
        const status = LOG_STATUS[log.status] || { label: log.status || '未知', cls: '' };
        return `
          <li>
            <button class="log-item" type="button" data-action="view-log" data-log="${esc(log.name)}">
              <span class="log-top">
                <span>${esc(fmtDate(log.startedAt) || log.name)}</span>
                <span class="badge ${status.cls}">${esc(status.label)}</span>
              </span>
              <span class="log-sub">${log.totalFiles} 个文件 · ${log.gpsCount} 张含 GPS · 新增 ${log.addedCityCount} 城</span>
              <span class="log-sub">${esc((log.directories || []).join(' · ').slice(0, 120))}</span>
            </button>
          </li>`;
      })
      .join('');
  }

  async function loadLogs() {
    try {
      const data = await getJSON('/api/logs');
      logCache = data.logs || [];
      renderLogs();
    } catch (error) {
      toast(error.message, 'error');
    }
  }

  function fileStatus(status) {
    const map = {
      added: { label: '新增', cls: 'new' },
      existing: { label: '已存在', cls: 'ok' },
      'skipped-no-gps': { label: '无 GPS', cls: 'warn' },
      'skipped-country-excluded': { label: '国家已排除', cls: 'warn' },
      'skipped-city-excluded': { label: '城市已排除', cls: 'warn' },
      error: { label: '错误', cls: 'err' },
    };
    return map[status] || { label: status || '—', cls: '' };
  }

  function fileCity(city) {
    if (!city) return '—';
    const zh = city.nameZh && city.nameZh !== city.name ? `${city.nameZh} / ` : '';
    return `${zh}${city.name || ''}`;
  }

  async function openLogDetail(name) {
    try {
      const log = await getJSON(`/api/logs/${encodeURIComponent(name)}`);
      const shown = log.files.slice(0, 300);
      const rows = shown
        .map((file) => {
          const status = fileStatus(file.status);
          return `<tr>
            <td class="path">${esc(file.path || '—')}</td>
            <td>${file.gps ? `${Number(file.gps.lat).toFixed(4)}, ${Number(file.gps.lng).toFixed(4)}` : '—'}</td>
            <td>${esc(fileCity(file.city))}</td>
            <td>${esc(file.city && file.city.countryName ? file.city.countryName : '—')}</td>
            <td><span class="status-pill ${status.cls}">${esc(status.label)}</span></td>
          </tr>`;
        })
        .join('');

      const countryTags = log.countries
        .map((country) => `<span>${esc(country.name || country.code)} · ${country.count}</span>`)
        .join('');
      const cityTags = log.cities
        .slice(0, 60)
        .map(
          (city) =>
            `<span>${esc(city.nameZh || city.name)}${city.nameZh ? ` / ${esc(city.name)}` : ''} · ${city.count}</span>`
        )
        .join('');
      const addedTags = log.addedCities
        .map((city) => `<span>${esc(city.nameZh || city.name)} · ${esc(city.countryName || city.countryCode)}</span>`)
        .join('');
      const errors = log.errors
        .slice(0, 30)
        .map((error) => `<li>${esc(error.path || '')} — ${esc(error.message || error)}</li>`)
        .join('');
      const status = LOG_STATUS[log.status] || { label: log.status, cls: '' };
      const addedCities = log.addedCities || [];

      // Match the log keys against the current footprint so the dialog can
      // show whether this scan's cities are currently visible or blocked.
      const byKey = new Map(appState.cities.map((city) => [city.key, city]));
      const bySuffix = new Map(
        appState.cities.map((city) => [city.key.slice(city.key.indexOf(':')), city])
      );
      const relatedMap = new Map();
      for (const item of addedCities) {
        const key = String((item && item.key) || '');
        const separator = key.indexOf(':');
        const city =
          byKey.get(key) || (separator >= 0 ? bySuffix.get(key.slice(separator)) : null);
        if (city) relatedMap.set(city.key, city);
      }
      const related = [...relatedMap.values()];
      const visibleCount = related.filter((city) => city.enabled).length;
      const blockedCount = related.length - visibleCount;
      const missingCount = addedCities.length - related.length;

      const body = `
        <div class="log-meta">
          <div><span>状态</span><b><span class="badge ${status.cls}">${esc(status.label)}</span></b></div>
          <div><span>开始时间</span><b>${esc(fmtDate(log.startedAt))}</b></div>
          <div><span>结束时间</span><b>${esc(fmtDate(log.finishedAt))}</b></div>
          <div><span>文件总数</span><b>${fmtNumber(log.totalFiles)}</b></div>
          <div><span>含 GPS</span><b>${fmtNumber(log.gpsCount)}</b></div>
          <div><span>无 GPS</span><b>${fmtNumber(log.noGpsCount)}</b></div>
          <div><span>本次新增</span><b>${fmtNumber(log.addedCityCount)} 城市 / ${fmtNumber(log.addedCountryCount)} 国家</b></div>
          <div><span>异常</span><b>${fmtNumber(log.errorCount)}</b></div>
          <div style="grid-column: 1 / -1"><span>扫描目录</span><b>${esc((log.directories || []).join(' · ') || '—')}</b></div>
        </div>

        <div class="log-section log-manage">
          <h3>本次新增城市管理</h3>
          <div class="log-state">
            当前状态：已显示 ${visibleCount} · 已屏蔽 ${blockedCount}${
              missingCount > 0 ? ` · 已不存在 ${missingCount}` : ''
            }
          </div>
          <div class="log-actions">
            <button class="btn ghost" type="button" data-action="block-log-cities"
              data-log="${esc(log.name)}" title="隐藏本次扫描新增的城市，可一键恢复"
              ${visibleCount > 0 ? '' : 'disabled'}>屏蔽本次新增城市${visibleCount > 0 ? ` (${visibleCount})` : ''}</button>
            <button class="btn primary" type="button" data-action="restore-log-cities"
              data-log="${esc(log.name)}" title="${blockedCount > 0 ? '恢复本次扫描中被屏蔽的城市' : '当前没有被屏蔽的城市'}"
              ${blockedCount > 0 ? '' : 'disabled'}>恢复本次新增城市${blockedCount > 0 ? ` (${blockedCount})` : '（暂无屏蔽）'}</button>
            <button class="btn danger ghost" type="button" data-action="delete-log-cities"
              data-log="${esc(log.name)}" title="从足迹中移除本次扫描新增的城市"
              ${related.length > 0 ? '' : 'disabled'}>删除本次新增城市${related.length > 0 ? ` (${related.length})` : ''}</button>
          </div>
          <p class="muted">屏蔽后可点“恢复本次新增城市”一键撤销，只影响仍存在且被屏蔽的城市；删除会从足迹中移除，重新扫描照片可再次加入。</p>
          <div class="log-tags added-tags">${addedTags || '<span>无新增城市</span>'}</div>
        </div>
        <div class="log-section">
          <h3>识别到的国家</h3>
          <div class="log-tags">${countryTags || '<span>无</span>'}</div>
        </div>
        <div class="log-section">
          <h3>识别到的城市</h3>
          <div class="log-tags">${cityTags || '<span>无</span>'}</div>
        </div>
        ${errors ? `<div class="log-section"><h3>异常信息</h3><ul class="error-list">${errors}</ul></div>` : ''}
        <div class="log-section">
          <h3>文件明细 <span class="muted">（显示 ${shown.length} / ${log.files.length}，完整内容见 logs/${esc(log.name)}）</span></h3>
          <div class="log-table-wrap">
            <table class="log-table">
              <thead><tr><th>文件</th><th>GPS</th><th>识别城市</th><th>国家</th><th>状态</th></tr></thead>
              <tbody>${rows || '<tr><td colspan="5">没有文件记录</td></tr>'}</tbody>
            </table>
          </div>
        </div>`;

      openModal({
        title: '扫描日志',
        body,
        actions: [{ label: '关闭', kind: 'ghost' }],
      });
    } catch (error) {
      toast(error.message, 'error');
    }
  }

  /* ------------------------------------------------------------------ */
  /* Actions                                                             */
  /* ------------------------------------------------------------------ */

  async function saveDirectories() {
    const directories = $('directories').value
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    try {
      const data = await postJSON('/api/config', { directories });
      applyStatePayload(data.state);
      toast('照片目录已保存', 'success');
    } catch (error) {
      toast(error.message, 'error');
    }
  }

  async function startScan() {
    const directories = $('directories').value
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    if (!directories.length) {
      toast('请先填写至少一个照片目录', 'error');
      return;
    }
    setScanBusy(true);
    try {
      const data = await postJSON('/api/scan', { directories });
      activeScanId = data.job.id;
      appState.config.directories = directories;
      renderProgress({ ...data.job, status: 'running', stage: data.job.stage || 'indexing' });
      pollScan();
      toast('扫描已开始', 'success');
    } catch (error) {
      setScanBusy(false);
      toast(error.message, 'error');
      if (error.data && error.data.scanId) {
        activeScanId = error.data.scanId;
        pollScan();
      }
    }
  }

  function setScanBusy(busy) {
    const scanBtn = $('btn-scan');
    const cancelBtn = $('btn-cancel-scan');
    if (scanBtn) scanBtn.disabled = busy;
    if (cancelBtn) cancelBtn.disabled = !busy;
  }

  async function cancelScan() {
    if (!activeScanId) return;
    const cancelBtn = $('btn-cancel-scan');
    if (cancelBtn) cancelBtn.disabled = true;
    try {
      await postJSON(`/api/scan/${encodeURIComponent(activeScanId)}/cancel`, {});
      toast('正在取消扫描…');
    } catch (error) {
      toast(error.message, 'error');
    }
  }

  function renderProgress(job) {
    const wrap = $('scan-progress');
    if (!wrap) return;
    wrap.classList.remove('hidden');

    const bar = $('scan-bar');
    const barWrap = $('scan-bar-wrap');
    const text = $('scan-text');
    const file = $('scan-file');
    const total = Number(job.totalFiles) || 0;
    const processed = Number(job.processed) || 0;

    if (job.status === 'running') {
      if (job.stage === 'indexing') {
        barWrap.classList.add('indeterminate');
        text.textContent = `正在统计文件… 已发现 ${fmtNumber(job.indexedFiles || 0)} 张图片`;
        file.textContent = (job.directories || []).join(' · ');
        file.title = file.textContent;
        return;
      }
      barWrap.classList.remove('indeterminate');
      const pct = total ? Math.min(100, Math.round((processed / total) * 100)) : 0;
      bar.style.width = `${pct}%`;
      text.textContent = job.stage === 'cancelling'
        ? `正在取消… ${processed}/${total || '?'}`
        : `已处理 ${fmtNumber(processed)} / ${fmtNumber(total)} · 含 GPS ${fmtNumber(job.gpsCount || 0)} · 新增城市 ${fmtNumber(job.addedCityCount || 0)}`;
      file.textContent = job.currentFile ? baseName(job.currentFile) : '';
      file.title = job.currentFile || '';
      return;
    }

    barWrap.classList.remove('indeterminate');
    const pct = total ? Math.min(100, Math.round((processed / total) * 100)) : 0;
    bar.style.width = `${pct}%`;

    if (job.status === 'cancelled') {
      text.textContent = `扫描已取消：处理 ${fmtNumber(processed)} / ${fmtNumber(total)} 个文件，新增 ${fmtNumber(job.addedCityCount || 0)} 个城市`;
    } else if (job.status === 'failed') {
      text.textContent = `扫描失败：${job.message || '未知错误'}`;
    } else {
      text.textContent = `扫描完成：${fmtNumber(total)} 个文件，${fmtNumber(job.gpsCount || 0)} 张含 GPS，新增 ${fmtNumber(job.addedCityCount || 0)} 个城市`;
    }
    file.textContent = job.logName ? `日志：logs/${job.logName}` : '';
    file.title = job.logName || '';
  }

  function pollScan() {
    if (!activeScanId) return;
    if (pollTimer) clearTimeout(pollTimer);
    const scanId = activeScanId;

    const tick = async () => {
      try {
        const job = await getJSON(`/api/scan/${encodeURIComponent(scanId)}`);
        renderProgress(job);
        if (job.status === 'running') {
          pollTimer = setTimeout(tick, 700);
          return;
        }
        activeScanId = null;
        pollTimer = null;
        setScanBusy(false);
        await refreshState();
        await loadLogs();
        if (job.status === 'failed') toast(`扫描失败：${job.message || ''}`, 'error');
        else if (job.status === 'cancelled')
          toast(`扫描已取消，新增 ${job.addedCityCount || 0} 个城市`, 'warn');
        else
          toast(
            `扫描完成：${job.totalFiles} 个文件，新增 ${job.addedCityCount || 0} 个城市`,
            'success'
          );
      } catch (error) {
        activeScanId = null;
        pollTimer = null;
        setScanBusy(false);
        toast(error.message, 'error');
      }
    };

    pollTimer = setTimeout(tick, 300);
  }

  async function toggleCity(key, enabled) {
    try {
      const data = await postJSON('/api/cities/toggle', { key, enabled });
      applyStatePayload(data.state);
      map.closePopup();
      toast(enabled ? '已恢复填充' : '已取消填充', 'success');
    } catch (error) {
      toast(error.message, 'error');
      renderCityList();
    }
  }

  async function deleteCity(key) {
    const city = appState.cities.find((item) => item.key === key);
    const label = city ? cityLabel(city) : '该城市';
    const ok = await confirmDialog({
      title: '删除城市',
      message: `确定从足迹中删除 <strong>${esc(label)}</strong> 吗？该城市会从所有来源中移除，之后重新扫描照片可再次加入。`,
      confirmLabel: '删除',
      kind: 'danger',
    });
    if (!ok) return;
    try {
      const data = await postJSON('/api/cities/delete', { key });
      applyStatePayload(data.state);
      map.closePopup();
      toast(`已删除 ${label}`, 'success');
    } catch (error) {
      toast(error.message, 'error');
    }
  }

  async function operateLogCities(name, action) {
    const isDelete = action === 'delete';
    const isRestore = action === 'restore';
    const verb = isDelete ? '删除' : isRestore ? '恢复' : '屏蔽';
    const ok = await confirmDialog({
      title: `${verb}本次新增城市`,
      message: isDelete
        ? '确定删除<strong>这次扫描新增的城市</strong>吗？它们会从足迹中移除，之后重新扫描照片仍可再次加入。'
        : isRestore
          ? '确定恢复<strong>这次扫描新增且当前被屏蔽的城市</strong>吗？它们会重新显示在地图上。'
          : '确定屏蔽<strong>这次扫描新增的城市</strong>吗？城市会保留但不再显示，之后可点“恢复本次新增城市”一键撤销。',
      confirmLabel: verb,
      kind: isDelete ? 'danger' : 'primary',
    });
    if (!ok) return;
    try {
      const data = await postJSON(`/api/logs/${encodeURIComponent(name)}/cities`, { action });
      applyStatePayload(data.state);
      if (!isDelete) {
        // Re-open the scan detail so the opposite action is immediately
        // available (block → restore, restore → block).
        await openLogDetail(name);
      }
      toast(
        data.affected
          ? `已${verb} ${data.affected} 个城市`
          : '没有需要操作的城市，可能已被删除',
        data.affected ? 'success' : 'info'
      );
    } catch (error) {
      toast(error.message, 'error');
    }
  }

  async function clearAll() {
    const ok = await confirmDialog({
      title: '清空整张地图',
      message:
        '确定要清空所有已点亮城市吗？<strong>排除规则会保留</strong>，日记/日志不会删除；清空后重新扫描照片即可再次加入。',
      confirmLabel: '清空地图',
    });
    if (!ok) return;
    try {
      const data = await postJSON('/api/cities/clear', { scope: 'all' });
      applyStatePayload(data.state);
      map.closePopup();
      toast(`已清空 ${data.removed} 个城市`, 'success');
    } catch (error) {
      toast(error.message, 'error');
    }
  }

  async function clearCountry(code) {
    const label = countryName(code);
    const ok = await confirmDialog({
      title: '清空国家足迹',
      message: `确定要清空 <strong>${esc(label)}</strong> 的全部城市吗？重新扫描照片可以再次加入。`,
      confirmLabel: '清空该国',
    });
    if (!ok) return;
    try {
      const data = await postJSON('/api/cities/clear', { scope: 'country', countryCode: code });
      applyStatePayload(data.state);
      map.closePopup();
      toast(`已清空 ${label} 的 ${data.removed} 个城市`, 'success');
    } catch (error) {
      toast(error.message, 'error');
    }
  }

  async function excludeCountry(code) {
    const label = countryName(code);
    const ok = await confirmDialog({
      title: '排除国家',
      message: `确定排除 <strong>${esc(label)}</strong> 吗？排除后该国不再填充，扫描和手动添加都会跳过；可随时移除排除。`,
      confirmLabel: '排除该国',
    });
    if (!ok) return;
    try {
      const data = await postJSON('/api/exclusions', { type: 'country', countryCode: code, action: 'add' });
      applyStatePayload(data.state);
      map.closePopup();
      toast(`已排除 ${label}`, 'success');
    } catch (error) {
      toast(error.message, 'error');
    }
  }

  async function removeExclusion(code) {
    try {
      const data = await postJSON('/api/exclusions', {
        type: 'country',
        countryCode: code,
        action: 'remove',
      });
      applyStatePayload(data.state);
      toast(`已移除排除：${countryName(code)}`, 'success');
    } catch (error) {
      toast(error.message, 'error');
    }
  }

  async function saveThreshold(value) {
    const threshold = Math.min(10, Math.max(1, Math.round(Number(value) || 5)));
    try {
      const data = await postJSON('/api/config', { thresholdZoom: threshold });
      applyStatePayload(data.state);
      applyZoomMode();
      toast(`分界缩放级别：${threshold}`, 'success');
    } catch (error) {
      toast(error.message, 'error');
    }
  }

  async function saveChinaCityZoom(value) {
    const zoom = Math.min(10, Math.max(3, Math.round(Number(value) || 6)));
    try {
      const data = await postJSON('/api/config', { chinaCityZoom: zoom });
      applyStatePayload(data.state);
      applyZoomMode();
      toast(`中国地图市级分界：${zoom}`, 'success');
    } catch (error) {
      toast(error.message, 'error');
    }
  }

  async function saveNameMode(value) {
    try {
      const data = await postJSON('/api/config', { cityNameMode: value });
      applyStatePayload(data.state);
      toast('城市名称语言已更新', 'success');
    } catch (error) {
      toast(error.message, 'error');
    }
  }

  /* ------------------------------------------------------------------ */
  /* Modal / toast                                                       */
  /* ------------------------------------------------------------------ */

  function openModal({ title, body, actions = [], narrow = false, onClose = null }) {
    const root = $('modal-root');
    const titleEl = $('modal-title');
    const bodyEl = $('modal-body');
    const actionsEl = $('modal-actions');

    titleEl.textContent = title || '';
    bodyEl.innerHTML = body || '';
    actionsEl.innerHTML = '';
    root.querySelector('.modal-card').classList.toggle('narrow', Boolean(narrow));

    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      root.classList.add('hidden');
      root.setAttribute('aria-hidden', 'true');
      modalClose = null;
      if (onClose) onClose();
    };

    for (const action of actions) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `btn ${action.kind || 'ghost'}`;
      button.textContent = action.label;
      button.addEventListener('click', () => {
        if (action.onClick) action.onClick(close);
        else close();
      });
      actionsEl.appendChild(button);
    }

    root.classList.remove('hidden');
    root.setAttribute('aria-hidden', 'false');
    modalClose = close;
    const primary = actionsEl.querySelector('.btn.primary, .btn.danger');
    if (primary) primary.focus();
    return close;
  }

  function confirmDialog({ title, message, confirmLabel = '确认', kind = 'danger' }) {
    return new Promise((resolve) => {
      let settled = false;
      const finish = (value) => {
        if (settled) return;
        settled = true;
        resolve(value);
      };
      openModal({
        title,
        body: `<p class="confirm-text">${message}</p>`,
        narrow: true,
        onClose: () => finish(false),
        actions: [
          {
            label: '取消',
            kind: 'ghost',
            onClick: (close) => {
              finish(false);
              close();
            },
          },
          {
            label: confirmLabel,
            kind,
            onClick: (close) => {
              finish(true);
              close();
            },
          },
        ],
      });
    });
  }

  function toast(message, type = 'info') {
    const stack = $('toasts');
    if (!stack) return;
    const item = document.createElement('div');
    item.className = `toast ${type}`;
    item.textContent = message;
    stack.appendChild(item);
    setTimeout(() => {
      item.classList.add('leaving');
      setTimeout(() => item.remove(), 260);
    }, 3400);
    while (stack.children.length > 4) stack.firstElementChild.remove();
  }

  /* ------------------------------------------------------------------ */
  /* Events                                                              */
  /* ------------------------------------------------------------------ */

  function bindEvents() {
    $('btn-save-dirs').addEventListener('click', saveDirectories);
    $('btn-scan').addEventListener('click', startScan);
    $('btn-cancel-scan').addEventListener('click', cancelScan);
    $('btn-refresh-logs').addEventListener('click', loadLogs);

    $('threshold-zoom').addEventListener('change', (event) => {
      saveThreshold(event.target.value);
    });

    $('china-city-zoom').addEventListener('change', (event) => {
      saveChinaCityZoom(event.target.value);
    });

    document.querySelectorAll('[data-map-mode]').forEach((button) => {
      button.addEventListener('click', () => switchMapMode(button.dataset.mapMode));
    });

    $('name-mode').addEventListener('change', (event) => {
      saveNameMode(event.target.value);
    });

    $('manual-add').addEventListener('change', (event) => {
      manualMode = event.target.checked;
      updateHud();
      if (manualMode) toast('手动添加已开启：点击地图任意位置添加城市');
    });

    $('btn-clear-all').addEventListener('click', clearAll);

    $('btn-clear-country').addEventListener('click', () => {
      const select = $('clear-country');
      if (!select.value) {
        toast('当前没有可清空的国家', 'error');
        return;
      }
      clearCountry(select.value);
    });

    $('btn-add-exclude').addEventListener('click', () => {
      const select = $('exclude-country');
      if (!select.value) {
        toast('请选择要排除的国家', 'error');
        return;
      }
      excludeCountry(select.value);
    });

    $('city-filter').addEventListener('input', (event) => {
      cityFilter = event.target.value || '';
      renderCityList();
    });

    $('city-list').addEventListener('change', (event) => {
      const input = event.target.closest('input[data-key]');
      if (!input) return;
      toggleCity(input.dataset.key, input.checked);
    });

    $('city-list').addEventListener('click', (event) => {
      const header = event.target.closest('.city-group-title');
      if (!header || cityFilter.trim()) return;
      const code = header.dataset.group;
      if (!code) return;
      const collapsedSet = mapMode === 'china' ? collapsedProvinces : collapsedCountries;
      if (collapsedSet.has(code)) collapsedSet.delete(code);
      else collapsedSet.add(code);
      renderCityList();
    });

    $('log-list').addEventListener('click', (event) => {
      const button = event.target.closest('[data-action="view-log"]');
      if (button) openLogDetail(button.dataset.log);
    });

    document.addEventListener('click', async (event) => {
      const button = event.target.closest('[data-action]');
      if (!button) return;
      const action = button.dataset.action;
      if (action === 'toggle-city') {
        const enabled = button.dataset.enabled === 'true';
        await toggleCity(button.dataset.key, enabled);
      } else if (action === 'delete-city') {
        await deleteCity(button.dataset.key);
      } else if (action === 'clear-country') {
        await clearCountry(button.dataset.code);
      } else if (action === 'exclude-country') {
        await excludeCountry(button.dataset.code);
      } else if (action === 'remove-exclusion') {
        await removeExclusion(button.dataset.code);
      } else if (action === 'block-log-cities') {
        await operateLogCities(button.dataset.log, 'block');
      } else if (action === 'restore-log-cities') {
        await operateLogCities(button.dataset.log, 'restore');
      } else if (action === 'delete-log-cities') {
        await operateLogCities(button.dataset.log, 'delete');
      }
    });

    $('modal-root').addEventListener('click', (event) => {
      if (event.target.closest('[data-modal-close]')) {
        if (modalClose) modalClose();
      }
    });

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && modalClose) modalClose();
    });

    $('sidebar-close').addEventListener('click', () => {
      $('sidebar').classList.add('collapsed');
      setTimeout(() => map && map.invalidateSize(), 280);
    });
    $('sidebar-open').addEventListener('click', () => {
      $('sidebar').classList.remove('collapsed');
      setTimeout(() => map && map.invalidateSize(), 280);
    });

    window.addEventListener('resize', () => {
      if (map) map.invalidateSize();
    });
  }

  /* ------------------------------------------------------------------ */
  /* Boot                                                                */
  /* ------------------------------------------------------------------ */

  async function loadCountries() {
    const data = await getJSON('/api/countries');
    countriesAll = data.all || [];
    countryByCode = new Map(countriesAll.map((country) => [country.code, country]));
    renderSelects();
  }

  function showMapLoading(text) {
    const loading = $('map-loading');
    if (!loading) return;
    loading.innerHTML = `<span></span>${esc(text)}`;
    loading.classList.remove('done');
  }

  function hideMapLoading() {
    const loading = $('map-loading');
    if (loading) loading.classList.add('done');
  }

  function setModeButtons() {
    document.querySelectorAll('[data-map-mode]').forEach((button) => {
      button.classList.toggle('active', button.dataset.mapMode === mapMode);
    });
  }

  async function switchMapMode(mode) {
    if ((mode !== 'world' && mode !== 'china') || mode === mapMode || switchingMode) return;
    switchingMode = true;
    try {
      if (mode === 'china') {
        if (!chinaGeoData) {
          showMapLoading('正在加载中国地图…');
          if (!chinaLoadPromise) {
            chinaLoadPromise = getJSON('/api/china').then((data) => {
              chinaGeoData = data;
              return data;
            });
          }
          try {
            await chinaLoadPromise;
          } catch (error) {
            chinaLoadPromise = null;
            hideMapLoading();
            toast(`中国地图加载失败：${error.message}`, 'error');
            return;
          } finally {
            chinaLoadPromise = null;
          }
        }

        worldView = { center: map.getCenter(), zoom: map.getZoom() };
        mapMode = 'china';
        setModeButtons();
        document.body.classList.add('china-mode');
        map.setMaxBounds(chinaGeoData.maxBounds);
        renderChinaMap();
        map.fitBounds(chinaGeoData.viewBounds, { padding: [20, 20], maxZoom: 6.5 });
        hideMapLoading();
      } else {
        mapMode = 'world';
        setModeButtons();
        document.body.classList.remove('china-mode');
        map.setMaxBounds(WORLD_MAX_BOUNDS);
        renderWorldMap();
        if (worldView) map.setView(worldView.center, worldView.zoom);
        hideMapLoading();
      }
      applyZoomMode();
      updateHud();
      renderCityList();
    } finally {
      switchingMode = false;
    }
  }

  async function loadWorld() {
    showMapLoading('正在加载世界地图…');
    try {
      world = await getJSON('/api/world');
      renderMap();
    } catch (error) {
      toast(`世界地图加载失败：${error.message}`, 'error');
    } finally {
      hideMapLoading();
    }
  }

  async function init() {
    setupMap();
    bindEvents();
    setModeButtons();

    try {
      await loadCountries();
    } catch (error) {
      toast(error.message, 'error');
    }

    await loadWorld();

    try {
      await refreshState();
    } catch (error) {
      toast(error.message, 'error');
    }

    await loadLogs();

    if (appState.activeScan && appState.activeScan.id) {
      activeScanId = appState.activeScan.id;
      setScanBusy(true);
      renderProgress({ ...appState.activeScan, status: 'running', stage: appState.activeScan.stage || 'scanning' });
      pollScan();
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
