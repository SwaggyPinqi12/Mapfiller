# Mapfiller

根据照片 EXIF 中的 GPS 位置，增量点亮世界地图。完全本地运行：照片解析、城市反查、国界数据、Leaflet 静态资源全部来自本地，**不依赖任何在线 API 或 CDN**。

[English documentation](README_en.md)

[**快速开始**](#快速开始) · [功能](#功能) · [使用说明](#使用说明) · [API](#api)

![Mapfiller 主界面](docs/images/screenshot-map.jpg)

## 功能

- **照片目录扫描**：输入多个绝对路径（每行一个），递归查找 jpg/jpeg/png/tif/tiff/heic/heif/webp/avif；用 `exifr` 读取 GPS，无 GPS 的照片跳过但写入日志。
- **后台任务与取消**：扫描在后台运行，界面实时显示“已处理 / 总数”、当前文件，可随时取消。
- **增量合并**：重复扫描只新增尚未记录的城市，已有城市不会重复，也不会覆盖手动取消的勾选状态。
- **离线反查城市/国家**：城市库为 `all-the-cities`，国家中文名取自 `world-countries` 的 `zho` 译名；按人口优先识别主要城市（例如 Paris、Tokyo、Beijing），而不是最近的胡同或街区。台湾地区的城市与大陆合并按中国（CN）统计和显示。
- **分级填充**：可配置分界缩放（默认 5）。低于分界时按国家填红并显示国家名；达到后切换为城市红色圆点，已点亮国家保留低饱和淡色底纹（提示该国已填充），国家名称始终保留。
- **城市名称语言**：全部中文 / 全部英文 / 国内中文国外英文（默认）。中文名来自 `china-division` + `pinyin-pro`，并内置常见国外城市与易混淆中国城市的译名表；无中文名时自动显示英文。
- **手动管理**：城市列表按国家分组，可点击国家标题展开/收起；勾选/取消任意城市；开启“手动添加城市”后点击地图任意位置反查并添加；一键清空整张地图或某个国家，均有二次确认弹窗。
- **按次扫描管理**：在扫描日志详情中，可对该次扫描新增的城市一键“屏蔽”（隐藏但保留，可一键恢复）或“删除”（从足迹移除，重扫可恢复）；日志详情会显示当前已显示/已屏蔽的城市数量。
- **排除国家**：排除后该国不再填充，扫描和手动添加都会跳过；可随时移除排除。
- **扫描日志**：每次扫描写入 `logs/scan-<时间戳>.json`，记录每个文件的路径、GPS、识别结果、汇总、新增和异常；界面可查看日志列表与详情。
- **原子持久化**：`data/visited.json` 的所有写操作都先写临时文件，再 `rename` 覆盖，避免中断导致文件损坏。

### 城市填充模式

![城市模式](docs/images/screenshot-city.jpg)

### 扫描日志详情

![扫描日志](docs/images/screenshot-log.jpg)

## 环境要求

- Node.js **18+**（开发与验证使用 Node 24）
- 无需网络；首次安装依赖时需要 npm 仓库

## 快速开始

```bash
npm install
npm start
```

打开 <http://localhost:3000>。端口可用环境变量覆盖：

```bash
PORT=3100 npm start
```

在左侧“照片目录与扫描”中填写照片目录（每行一个绝对路径），点击“开始扫描”。

## 使用说明

### 扫描照片

1. 在文本框中填写本机照片目录，例如 `D:\Photos\2024` 或 `/home/me/Pictures`。
2. 点击“开始扫描”。扫描分为“统计文件”和“读取 EXIF”两个阶段，进度条与当前文件会实时更新。
3. 扫描完成后，地图与城市列表自动刷新，可在侧栏查看最新日志。
4. 扫描中可点击“取消扫描”，已处理的照片仍会保留在足迹中，日志标记为“已取消”。

### 地图交互

- 鼠标滚轮 / 右下角按钮缩放，拖动平移。
- 缩放等级显示在右上角，填充模式提示在左上角。
- 国家红色填充时点击国家，可查看该国城市数量、清空该国或排除该国。
- 放大到分界缩放级别后，红色圆点表示城市，已点亮国家保留淡玫瑰色底纹；点击圆点查看中英文名称、国家、坐标、来源和时间，并可直接取消填充。
- 地图支持通过 URL 参数定位，便于分享或截图：`/?z=5&lat=47&lng=8`。

### 设置

- **填充分界缩放级别**：1–10，默认 5。修改后立即生效。
- **城市名称语言**：
  - `国内中文，国外英文`（默认）
  - `全部中文`（无译名时仍显示英文）
  - `全部英文`

### 手动管理

- **手动添加**：打开开关后地图光标变为十字，点击任意位置，后端按经纬度找到最近的主要城市并加入；若国家已被排除会提示且不添加。
- **取消填充**：城市列表取消勾选，或城市弹窗中的“取消填充”。
- **清空整张地图**：保留配置和排除规则，重新扫描照片可再次加入。
- **清空某个国家**：只删除该国家的城市；重新扫描可再次加入。
- **排除国家**：加入排除后，该国已有的足迹会被隐藏（数据保留），扫描和手动添加都会跳过；移除排除后恢复显示。

### 日志

侧栏“扫描日志”列出 `logs/` 下的扫描记录。点击任意一条查看：

- 状态、开始/结束时间、文件总数、含 GPS 数量、无 GPS 数量、本次新增国家/城市、异常数量
- 扫描目录
- 识别到的国家与城市汇总
- 本次新增城市，当前已显示/已屏蔽数量，以及“屏蔽”“恢复”“删除”操作按钮
- 异常信息
- 每个文件的路径、GPS、识别城市、国家与处理状态

“屏蔽”会把该次扫描新增的城市设为不显示（保留数据）；屏蔽后按钮变为“恢复本次新增城市”，可一键撤销屏蔽；“删除”会移除这些城市，之后重新扫描照片可再次加入。操作后日志详情会自动刷新，方便立即反向操作。

## 实现细节

### 离线反查

`lib/geo.js` 在启动时加载约 13.5 万个 GeoNames 城市，按 **4 位小数坐标精度**（0.01° 网格）建立哈希索引，查询时逐环向外搜索。

仅取“最近的城市”会把胡同、街区（Gulou、Eixample、West End）当成城市。因此查询分两步：

1. 找到最近地点，确定其所属国家；
2. 在该国 25 km 范围内按 `sqrt(人口) / (距离 + 1)` 评分，选出更有代表性的城市。

这样北京照片会命中 Beijing，而凡尔赛的照片仍会命中 Versailles。

台湾地区的城市在写入足迹时会把国家代码统一为 `CN`（台北、高雄等城市名仍保留），地图上的台湾岛与大陆使用同一个“中国”标签，国家统计、排除国家和清空国家都按一个中国处理；旧数据中 `TW:...` 的城市 key 会在启动时自动迁移为 `CN:...`。

中文名优先查内置译名表（常见国外城市、Harbin/Lhasa/Ürümqi 等不规则拼写、Suzhou/Fuzhou/Taizhou 等易混淆城市），再按 `china-division` 的省/市/区县名称生成拼音索引匹配；仍无结果则显示英文原名。

### 世界地图

- 国界来自 `world-atlas` 的 `countries-50m.json`（Natural Earth 1:50m），由 `topojson-client` 转为 GeoJSON。
- 对跨 180° 经线的要素（俄罗斯、斐济、南极洲）使用 `antimeridian-ts` 切割，避免横向长线和重复副本。
- 南极洲只填充、不描边（`weight: 0`），避免地图底部的横线。
- 国家标签使用 `world-countries` 的近似中心点；同一国家的多个多边形只放一个标签。
- 地图不加载在线瓦片，海洋为深色背景，陆地由国界多边形绘制，完全离线。

### 数据与日志

`data/visited.json`：

```json
{
  "cities": {
    "CN:1816670": {
      "key": "CN:1816670",
      "name": "Beijing",
      "nameZh": "北京",
      "countryCode": "CN",
      "countryName": "中国",
      "countryNameEn": "China",
      "lat": 39.9075,
      "lng": 116.39723,
      "enabled": true,
      "sources": ["scan"],
      "addedAt": "2026-12-03T12:56:19.682Z"
    }
  },
  "excluded": [],
  "excludedCountries": [],
  "config": {
    "directories": [],
    "thresholdZoom": 5,
    "cityNameMode": "cn-zh-other-en"
  }
}
```

- `excluded` 保存被取消勾选的城市 key。
- `excludedCountries` 保存被排除国家的 ISO 3166-1 alpha-2 代码。
- `sources` 记录来源：`scan`（照片扫描）或 `manual`（手动添加）。

日志示例（节选）：

```json
{
  "status": "completed",
  "directories": ["D:\\Photos\\2024"],
  "totalFiles": 31,
  "gpsCount": 29,
  "noGpsCount": 1,
  "errorCount": 1,
  "addedCityCount": 28,
  "addedCountryCount": 20,
  "cities": [{ "key": "FR:2988507", "name": "Paris", "nameZh": "巴黎", "count": 2 }],
  "addedCities": [{ "key": "FR:2988507", "name": "Paris", "nameZh": "巴黎" }],
  "files": [
    {
      "path": "D:\\Photos\\2024\\paris.jpg",
      "status": "added",
      "gps": { "lat": 48.8566, "lng": 2.3522 },
      "city": { "key": "FR:2988507", "name": "Paris", "nameZh": "巴黎", "countryCode": "FR", "countryName": "法国" }
    }
  ],
  "errors": [{ "path": "D:\\Photos\\2024\\broken.jpg", "message": "Unknown file format" }]
}
```

### 扫描任务

`lib/scanner.js` 先递归统计图片文件（`stage: indexing`），再逐个读取 EXIF（`stage: scanning`）。每处理 20 张批量落盘一次，任务结束（完成/取消/失败）都会写日志。取消通过共享标志在每个文件之间检查，不会强行中断正在解析的单张图片。

## API

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/world` | 处理后的世界地图 GeoJSON（含中文名、标签坐标、南极洲标记） |
| GET | `/api/state` | 足迹、排除规则、配置、统计和当前扫描任务 |
| GET | `/api/countries` | 全部国家、已点亮国家（含城市数）、已排除国家 |
| POST | `/api/config` | 更新 `directories` / `thresholdZoom` / `cityNameMode` |
| POST | `/api/scan` | 启动扫描，body：`{ "directories": ["..."] }`；缺省使用已保存目录 |
| GET | `/api/scan/:id` | 扫描进度与结果 |
| POST | `/api/scan/:id/cancel` | 取消扫描 |
| GET | `/api/logs` | 日志列表（最新 100 条） |
| GET | `/api/logs/:name` | 单次扫描日志详情 |
| POST | `/api/logs/:name/cities` | 操作该次扫描新增城市：`block` 屏蔽、`restore` 恢复或 `delete` 删除 |
| POST | `/api/cities` | 按经纬度添加城市：`{ "lat": 48.85, "lng": 2.35, "source": "manual" }` |
| POST | `/api/cities/toggle` | 勾选/取消城市：`{ "key": "...", "enabled": false }` |
| POST | `/api/cities/clear` | 清空：`{ "scope": "all" }` 或 `{ "scope": "country", "countryCode": "FR" }` |
| POST | `/api/exclusions` | 排除管理：`{ "type": "country", "countryCode": "IT", "action": "add" }` |

出错时返回 `{ "error": "..." }` 和对应的 HTTP 状态码。

## 项目结构

```
Mapfiller/
├─ server.js              Express 服务与 API（端口 3000，PORT 可覆盖）
├─ lib/
│  ├─ geo.js              城市反查、国家信息、世界地图 GeoJSON
│  ├─ regions.js          国家显示归一化（台湾合并到中国）
│  ├─ cityNames.js        中文城市名映射与显示模式
│  ├─ scanner.js          目录遍历、EXIF 读取、可取消扫描任务
│  ├─ store.js            原子持久化与状态组装
│  └─ logs.js             日志读写、旧数据兼容
├─ public/
│  ├─ index.html          单页界面
│  ├─ app.js              Leaflet 地图与侧栏逻辑
│  └─ style.css           深色界面样式
├─ data/                  visited.json（运行时生成）
├─ logs/                  scan-*.json（运行时生成）
├─ docs/images/           README 截图
├─ package.json
├─ README.md
└─ README_en.md
```

## 测试记录

在 Windows + Node 24 下使用 34 个测试文件（31 张含 GPS、1 张无 GPS、1 张损坏、1 个非图片文件）验证：

- 识别出 30 个城市、20 个国家（含台北、高雄，按中国合并统计），北京/上海/拉萨/乌鲁木齐等均识别为主要城市；
- 再次扫描新增 0 个城市；
- 清空法国后重新扫描，Paris 被正确加回；
- 排除意大利后，扫描跳过意大利照片，手动添加罗马返回 409；
- 清空全部后保留排除规则，重新扫描恢复 28 个城市；
- 3000 张照片扫描中取消，任务与日志均标记为 `cancelled`，已处理 1360 张；
- 三种城市名称模式、分界缩放、手动加点、城市勾选与日志弹窗均通过界面测试；
- 日志详情可“屏蔽/恢复/删除”该次扫描新增城市，屏蔽后一键恢复可还原；城市列表可按国家折叠/展开，缩放标签位于右上角；
- 对 GeoNames 同名异地的国内城市增加坐标判定（例如 台州/泰州、苏州/宿州、福州/抚州、富阳/阜阳），并修正兰溪、兰江、武原、汲水、玉湖、嵩阳、紫阳等译名。

## 已知限制

- 完全离线，因此没有 OSM 底图；海洋为纯色，陆地由国界多边形构成。
- 城市/国家来自 GeoNames 数据，极偏远地区（如马丘比丘遗址）只会匹配到数据库中最接近的居民点。
- HEIC/HEIF/AVIF 的 EXIF 支持取决于 `exifr` 与文件本身的编码方式。
- 日志中的文件路径是本机绝对路径，移动照片目录后旧日志仍保留原路径。

## 后续可扩展

时间维度筛选、JSON/GeoJSON/KML 导入导出、自定义译名、界面多语言、拖拽照片解析、文件哈希去重、扫描忽略规则、自动备份、城市搜索定位、统计面板、深色/浅色主题、离线 OSM 瓦片。

## License

MIT
