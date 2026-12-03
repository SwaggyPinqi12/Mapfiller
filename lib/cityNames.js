'use strict';

/**
 * Chinese names for cities.
 *
 * Two sources are combined:
 *  1. a hand written table for well known foreign cities (and a few Chinese
 *     cities whose romanisation is not a plain pinyin);
 *  2. a pinyin index generated from `china-division` (province / prefecture /
 *     county names) with `pinyin-pro`.
 *
 * Cities without a Chinese name simply keep their English name.
 */

const chinaDivision = require('china-division');
const { pinyin } = require('pinyin-pro');

const NAME_MODES = ['all-zh', 'all-en', 'cn-zh-other-en'];
const DEFAULT_NAME_MODE = 'cn-zh-other-en';

/** Remove diacritics / punctuation so that "Xi'an", "Xi’an" and "Xian" match. */
function normalizeName(name) {
  return String(name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z]/g, '');
}

/** Chinese administrative suffixes that are not part of the city name. */
function stripAdminSuffix(name) {
  let value = String(name || '').trim();
  for (let i = 0; i < 3; i += 1) {
    const next = value.replace(
      /(特别行政区|自治区|自治州|自治县|自治旗|地区|林区|新区|矿区|省|市|县|区|旗|盟)$/,
      ''
    );
    if (next === value) break;
    value = next;
  }
  return value;
}

/**
 * Well known foreign cities + Chinese cities with irregular romanisation +
 * easily confused Chinese cities. Keys are `normalizeName()` values.
 */
const OVERRIDES = {
  // ---- Chinese cities (irregular romanisation or ambiguous pinyin) ----
  harbin: '哈尔滨',
  haerbin: '哈尔滨',
  hohhot: '呼和浩特',
  huhehaote: '呼和浩特',
  urumqi: '乌鲁木齐',
  wulumuqi: '乌鲁木齐',
  lhasa: '拉萨',
  lasa: '拉萨',
  shigatse: '日喀则',
  kashgar: '喀什',
  kashi: '喀什',
  hotan: '和田',
  korla: '库尔勒',
  turpan: '吐鲁番',
  karamay: '克拉玛依',
  ordos: '鄂尔多斯',
  eerguna: '额尔古纳',
  manzhouli: '满洲里',
  hulunbuir: '呼伦贝尔',
  xilinhot: '锡林浩特',
  yinchuan: '银川',
  xining: '西宁',
  golmud: '格尔木',
  qiqihar: '齐齐哈尔',
  jiamusi: '佳木斯',
  mudanjiang: '牡丹江',
  dandong: '丹东',
  qinhuangdao: '秦皇岛',
  suzhou: '苏州',
  suzhoushi: '苏州',
  fuzhou: '福州',
  taizhou: '台州',
  quanzhou: '泉州',
  zhangzhou: '漳州',
  hangzhou: '杭州',
  wenzhou: '温州',
  xuzhou: '徐州',
  changzhou: '常州',
  yangzhou: '扬州',
  zhenjiang: '镇江',
  huzhou: '湖州',
  jinhua: '金华',
  lishui: '丽水',
  chizhou: '池州',
  bazhou: '霸州',
  xinzhou: '忻州',
  jinzhou: '锦州',
  suizhou: '随州',
  dezhou: '德州',
  binzhou: '滨州',
  cangzhou: '沧州',
  dazhou: '达州',
  luzhou: '泸州',
  yibin: '宜宾',
  zigong: '自贡',
  panzhihua: '攀枝花',
  xichang: '西昌',
  dali: '大理',
  lijiang: '丽江',
  shangri: '香格里拉',
  shangrila: '香格里拉',
  guilin: '桂林',
  yangshuo: '阳朔',
  sanya: '三亚',
  haikou: '海口',
  zhuhai: '珠海',
  dongguan: '东莞',
  foshan: '佛山',
  zhongshan: '中山',
  huizhou: '惠州',
  shantou: '汕头',
  chaozhou: '潮州',
  jieyang: '揭阳',
  meizhou: '梅州',
  shaoguan: '韶关',
  qingyuan: '清远',
  zhaoqing: '肇庆',
  yunfu: '云浮',
  yangjiang: '阳江',
  maoming: '茂名',
  zhanjiang: '湛江',
  beihai: '北海',
  wuzhou: '梧州',
  liuzhou: '柳州',
  nanning: '南宁',
  guigang: '贵港',
  yulin: '玉林',
  baise: '百色',
  hechi: '河池',
  chongzuo: '崇左',
  qinzhou: '钦州',
  fangchenggang: '防城港',
  macau: '澳门',
  macao: '澳门',
  hongkong: '香港',
  taipei: '台北',
  taichung: '台中',
  kaohsiung: '高雄',
  tainan: '台南',
  hsinchu: '新竹',
  keelung: '基隆',
  hualien: '花莲',
  taitung: '台东',
  penghu: '澎湖',

  // ---- Asia ----
  tokyo: '东京',
  osaka: '大阪',
  kyoto: '京都',
  nagoya: '名古屋',
  sapporo: '札幌',
  fukuoka: '福冈',
  kobe: '神户',
  yokohama: '横滨',
  nara: '奈良',
  okinawa: '冲绳',
  naha: '那霸',
  hiroshima: '广岛',
  sendai: '仙台',
  kanazawa: '金泽',
  matsuyama: '松山',
  kagoshima: '鹿儿岛',
  kumamoto: '熊本',
  seoul: '首尔',
  busan: '釜山',
  incheon: '仁川',
  daegu: '大邱',
  daejeon: '大田',
  gwangju: '光州',
  jeju: '济州',
  suwon: '水原',
  ulsan: '蔚山',
  pyongyang: '平壤',
  singapore: '新加坡',
  bangkok: '曼谷',
  chiangmai: '清迈',
  phuket: '普吉',
  pattaya: '芭提雅',
  hanoi: '河内',
  hochiminhcity: '胡志明市',
  saigon: '西贡',
  danang: '岘港',
  hue: '顺化',
  hoian: '会安',
  nhatrang: '芽庄',
  phnompenh: '金边',
  siemreap: '暹粒',
  vientiane: '万象',
  luangprabang: '琅勃拉邦',
  yangon: '仰光',
  mandalay: '曼德勒',
  naypyidaw: '内比都',
  kualalumpur: '吉隆坡',
  penang: '槟城',
  johorbahru: '新山',
  malacca: '马六甲',
  melaka: '马六甲',
  kotakinabalu: '亚庇',
  kuching: '古晋',
  jakarta: '雅加达',
  surabaya: '泗水',
  bandung: '万隆',
  denpasar: '登巴萨',
  bali: '巴厘岛',
  ubud: '乌布',
  medan: '棉兰',
  yogyakarta: '日惹',
  manila: '马尼拉',
  quezoncity: '奎松市',
  cebu: '宿务',
  cebucity: '宿务',
  davao: '达沃',
  boracay: '长滩岛',
  brunei: '文莱',
  bandarseribegawan: '斯里巴加湾市',
  delhi: '德里',
  newdelhi: '新德里',
  mumbai: '孟买',
  bangalore: '班加罗尔',
  bengaluru: '班加罗尔',
  chennai: '金奈',
  kolkata: '加尔各答',
  hyderabad: '海得拉巴',
  jaipur: '斋浦尔',
  agra: '阿格拉',
  varanasi: '瓦拉纳西',
  goa: '果阿',
  kathmandu: '加德满都',
  pokhara: '博卡拉',
  colombo: '科伦坡',
  dhaka: '达卡',
  islamabad: '伊斯兰堡',
  karachi: '卡拉奇',
  lahore: '拉合尔',
  kabul: '喀布尔',
  tashkent: '塔什干',
  samarkand: '撒马尔罕',
  almaty: '阿拉木图',
  astana: '阿斯塔纳',
  bishkek: '比什凯克',
  dushanbe: '杜尚别',
  tehran: '德黑兰',
  istanbul: '伊斯坦布尔',
  ankara: '安卡拉',
  izmir: '伊兹密尔',
  antalya: '安塔利亚',
  cappadocia: '卡帕多西亚',
  dubai: '迪拜',
  abudhabi: '阿布扎比',
  sharjah: '沙迦',
  doha: '多哈',
  riyadh: '利雅得',
  jeddah: '吉达',
  mecca: '麦加',
  medina: '麦地那',
  kuwaitcity: '科威特城',
  manama: '麦纳麦',
  muscat: '马斯喀特',
  amman: '安曼',
  beirut: '贝鲁特',
  damascus: '大马士革',
  jerusalem: '耶路撒冷',
  telaviv: '特拉维夫',
  baghdad: '巴格达',
  baku: '巴库',
  yerevan: '埃里温',
  tbilisi: '第比利斯',

  // ---- Europe ----
  paris: '巴黎',
  london: '伦敦',
  rome: '罗马',
  milan: '米兰',
  venice: '威尼斯',
  florence: '佛罗伦萨',
  naples: '那不勒斯',
  turin: '都灵',
  bologna: '博洛尼亚',
  pisa: '比萨',
  verona: '维罗纳',
  madrid: '马德里',
  barcelona: '巴塞罗那',
  valencia: '瓦伦西亚',
  seville: '塞维利亚',
  granada: '格拉纳达',
  malaga: '马拉加',
  bilbao: '毕尔巴鄂',
  lisbon: '里斯本',
  porto: '波尔图',
  berlin: '柏林',
  munich: '慕尼黑',
  frankfurt: '法兰克福',
  hamburg: '汉堡',
  cologne: '科隆',
  stuttgart: '斯图加特',
  dusseldorf: '杜塞尔多夫',
  heidelberg: '海德堡',
  nuremberg: '纽伦堡',
  dresden: '德累斯顿',
  amsterdam: '阿姆斯特丹',
  rotterdam: '鹿特丹',
  thehague: '海牙',
  utrecht: '乌得勒支',
  brussels: '布鲁塞尔',
  antwerp: '安特卫普',
  bruges: '布鲁日',
  luxembourg: '卢森堡',
  zurich: '苏黎世',
  geneva: '日内瓦',
  bern: '伯尔尼',
  basel: '巴塞尔',
  lausanne: '洛桑',
  interlaken: '因特拉肯',
  lucerne: '卢塞恩',
  vienna: '维也纳',
  salzburg: '萨尔茨堡',
  innsbruck: '因斯布鲁克',
  prague: '布拉格',
  brno: '布尔诺',
  budapest: '布达佩斯',
  warsaw: '华沙',
  krakow: '克拉科夫',
  gdansk: '格但斯克',
  vienna2: '维也纳',
  bratislava: '布拉迪斯拉发',
  ljubljana: '卢布尔雅那',
  zagreb: '萨格勒布',
  dubrovnik: '杜布罗夫尼克',
  split: '斯普利特',
  belgrade: '贝尔格莱德',
  sarajevo: '萨拉热窝',
  skopje: '斯科普里',
  tirana: '地拉那',
  athens: '雅典',
  santorini: '圣托里尼',
  thessaloniki: '塞萨洛尼基',
  sofia: '索非亚',
  bucharest: '布加勒斯特',
  chisinau: '基希讷乌',
  kyiv: '基辅',
  kiev: '基辅',
  lviv: '利沃夫',
  odesa: '敖德萨',
  minsk: '明斯克',
  moscow: '莫斯科',
  saintpetersburg: '圣彼得堡',
  stpetersburg: '圣彼得堡',
  kazan: '喀山',
  novosibirsk: '新西伯利亚',
  vladivostok: '符拉迪沃斯托克',
  irkutsk: '伊尔库茨克',
  sochi: '索契',
  copenhagen: '哥本哈根',
  aarhus: '奥胡斯',
  stockholm: '斯德哥尔摩',
  gothenburg: '哥德堡',
  malmo: '马尔默',
  oslo: '奥斯陆',
  bergen: '卑尔根',
  tromso: '特罗姆瑟',
  helsinki: '赫尔辛基',
  rovaniemi: '罗瓦涅米',
  tallinn: '塔林',
  riga: '里加',
  vilnius: '维尔纽斯',
  reykjavik: '雷克雅未克',
  dublin: '都柏林',
  cork: '科克',
  belfast: '贝尔法斯特',
  edinburgh: '爱丁堡',
  glasgow: '格拉斯哥',
  manchester: '曼彻斯特',
  liverpool: '利物浦',
  birmingham: '伯明翰',
  oxford: '牛津',
  cambridge: '剑桥',
  bath: '巴斯',
  york: '约克',
  cardiff: '卡迪夫',
  valletta: '瓦莱塔',
  nicosia: '尼科西亚',
  monaco: '摩纳哥',
  nice: '尼斯',
  marseille: '马赛',
  lyon: '里昂',
  toulouse: '图卢兹',
  bordeaux: '波尔多',
  strasbourg: '斯特拉斯堡',
  montpellier: '蒙彼利埃',
  cannes: '戛纳',
  avignon: '阿维尼翁',

  // ---- North America ----
  newyork: '纽约',
  newyorkcity: '纽约',
  losangeles: '洛杉矶',
  sanfrancisco: '旧金山',
  sandiego: '圣迭戈',
  santabarbara: '圣巴巴拉',
  seattle: '西雅图',
  portland: '波特兰',
  chicago: '芝加哥',
  boston: '波士顿',
  washington: '华盛顿',
  washingtondc: '华盛顿',
  philadelphia: '费城',
  miami: '迈阿密',
  orlando: '奥兰多',
  lasvegas: '拉斯维加斯',
  denver: '丹佛',
  houston: '休斯敦',
  dallas: '达拉斯',
  austin: '奥斯汀',
  atlanta: '亚特兰大',
  detroit: '底特律',
  minneapolis: '明尼阿波利斯',
  phoenix: '凤凰城',
  saltlakecity: '盐湖城',
  honolulu: '檀香山',
  anchorage: '安克雷奇',
  neworleans: '新奥尔良',
  toronto: '多伦多',
  vancouver: '温哥华',
  montreal: '蒙特利尔',
  ottawa: '渥太华',
  calgary: '卡尔加里',
  edmonton: '埃德蒙顿',
  quebeccity: '魁北克城',
  winnipeg: '温尼伯',
  halifax: '哈利法克斯',
  victoria: '维多利亚',
  banff: '班夫',
  mexicocity: '墨西哥城',
  cancun: '坎昆',
  guadalajara: '瓜达拉哈拉',
  monterrey: '蒙特雷',
  tijuana: '蒂华纳',
  havana: '哈瓦那',
  varadero: '巴拉德罗',
  panamacity: '巴拿马城',
  sanjose: '圣何塞',
  guatemalacity: '危地马拉城',
  kingston: '金斯敦',
  puertoplata: '普拉塔港',
  puntacana: '蓬塔卡纳',

  // ---- South America ----
  riodejaneiro: '里约热内卢',
  saopaulo: '圣保罗',
  brasilia: '巴西利亚',
  buenosaires: '布宜诺斯艾利斯',
  santiago: '圣地亚哥',
  valparaiso: '瓦尔帕莱索',
  lima: '利马',
  cusco: '库斯科',
  cuzco: '库斯科',
  bogota: '波哥大',
  medellin: '麦德林',
  cartagena: '卡塔赫纳',
  quito: '基多',
  guayaquil: '瓜亚基尔',
  lapaz: '拉巴斯',
  uyuni: '乌尤尼',
  montevideo: '蒙得维的亚',
  asuncion: '亚松森',
  caracas: '加拉加斯',
  georgetown: '乔治敦',
  paramaribo: '帕拉马里博',
  cayenne: '卡宴',
  ushuaia: '乌斯怀亚',
  elcalafate: '埃尔卡拉法特',

  // ---- Africa ----
  cairo: '开罗',
  alexandria: '亚历山大',
  luxor: '卢克索',
  aswan: '阿斯旺',
  sharmelsheikh: '沙姆沙伊赫',
  hurghada: '赫尔格达',
  casablanca: '卡萨布兰卡',
  marrakech: '马拉喀什',
  marrakesh: '马拉喀什',
  rabat: '拉巴特',
  fez: '非斯',
  tangier: '丹吉尔',
  cheffchaouen: '舍夫沙万',
  chefchaouen: '舍夫沙万',
  tunis: '突尼斯',
  algiers: '阿尔及尔',
  tripoli: '的黎波里',
  khartoum: '喀土穆',
  addisababa: '亚的斯亚贝巴',
  nairobi: '内罗毕',
  mombasa: '蒙巴萨',
  kampala: '坎帕拉',
  kigali: '基加利',
  darussalaam: '达累斯萨拉姆',
  daressalaam: '达累斯萨拉姆',
  zanzibar: '桑给巴尔',
  arusha: '阿鲁沙',
  lagos: '拉各斯',
  abuja: '阿布贾',
  accra: '阿克拉',
  dakar: '达喀尔',
  capetown: '开普敦',
  johannesburg: '约翰内斯堡',
  pretoria: '比勒陀利亚',
  durban: '德班',
  windhoek: '温得和克',
  gaborone: '哈博罗内',
  harare: '哈拉雷',
  lusaka: '卢萨卡',
  maputo: '马普托',
  antananarivo: '塔那那利佛',
  mauritius: '毛里求斯',
  portlouis: '路易港',
  seychelles: '塞舌尔',
  victoriafalls: '维多利亚瀑布',

  // ---- Oceania ----
  sydney: '悉尼',
  melbourne: '墨尔本',
  brisbane: '布里斯班',
  perth: '珀斯',
  adelaide: '阿德莱德',
  canberra: '堪培拉',
  hobart: '霍巴特',
  darwin: '达尔文',
  cairns: '凯恩斯',
  goldcoast: '黄金海岸',
  auckland: '奥克兰',
  wellington: '惠灵顿',
  christchurch: '基督城',
  queenstown: '皇后镇',
  rotorua: '罗托鲁瓦',
  suva: '苏瓦',
  noumea: '努美阿',
  papeete: '帕皮提',
  guam: '关岛',
  hagatna: '阿加尼亚',
  saipan: '塞班',

  // ---- Chinese places that share a romanisation with a bigger city ----
  // The final name is decided by COORD_OVERRIDES below when coordinates are
  // available; these entries are the fallback (and fix missing translations).
  dadonghai: '大东海',
  bayannur: '巴彦淖尔',
  aksu: '阿克苏',
  aral: '阿拉尔',
  hulanergi: '富拉尔基',
  hailar: '海拉尔',
  hangu: '汉沽',
  tanggu: '塘沽',
  wusong: '吴淞',
  shashi: '沙市',
  shengli: '胜利',
  daliang: '大良',
  shiqi: '石岐',
  humen: '虎门',
  wanxian: '万州',
  xinpu: '新浦',
  zhenzhou: '真州',
  xindi: '新堤',
  jingling: '竟陵',
  guli: '古里',
  shulinzhao: '树林召',
  yelin: '椰林',
  zhaobaoshan: '招宝山',
  shenjiamen: '沈家门',
  gulaobei: '古老背',
  guankou: '关口',
  danxi: '丹西',
  xinanjiang: '新安江',
  lanjiang: '兰江',
  taihecun: '太和',
  fendou: '奋斗',
  'zhangjiakoushixuanhuaqu': '宣化区',
  linxia: '临夏',
  changshucity: '常熟',
  zhuchengcity: '诸城',
  wenshancity: '文山',
  zhabei: '闸北',
  dongling: '东陵',
  ulanhot: '乌兰浩特',
  anbu: '庵埠',
  qapqal: '察布查尔',
  zhicheng: '枝城',
  lianghu: '梁湖',
  altay: '阿勒泰',
  jieshi: '碣石',
  shiqiao: '市桥',
  puqi: '蒲圻',
  majie: '马街',
  hepo: '河婆',
  jiazi: '甲子',
  danshui: '淡水',
  xiazhen: '夏镇',
  shahecheng: '沙河城',
  lecheng: '乐城',
  jiupu: '旧堡',
  minzhu: '民主',
  xiulin: '绣林',
  lianhe: '联合',
  dasha: '大沙',
  tianfu: '天福',
  maba: '马坝',
  encheng: '恩城',
  qingnian: '青年',
  mizhou: '密州',
};

/**
 * Ambiguous romanisations resolved by the actual coordinates of the place.
 * The first rule whose bounds match wins. Only used for Chinese places.
 */
const COORD_OVERRIDES = {
  lanxi: [
    { maxLat: 40, zh: '兰溪' },
    { minLat: 40, zh: '兰西' },
  ],
  fuyang: [
    { maxLat: 31.5, zh: '富阳' },
    { minLat: 31.5, zh: '阜阳' },
  ],
  puyang: [
    { maxLat: 33, zh: '浦阳' },
    { minLat: 33, zh: '濮阳' },
  ],
  songyang: [
    { maxLat: 31, zh: '松阳' },
    { minLat: 31, zh: '嵩阳' },
  ],
  ziyang: [
    { minLng: 110, zh: '紫阳' },
    { maxLng: 110, zh: '资阳' },
  ],
  wuyuan: [
    { minLng: 120, zh: '武原' },
    { minLng: 116, maxLng: 120, zh: '婺源' },
    { maxLng: 116, zh: '五原' },
  ],
  jishui: [
    { minLat: 32, zh: '汲水' },
    { maxLat: 32, zh: '吉水' },
  ],
  yuhu: [
    { minLng: 110, zh: '雨湖' },
    { maxLng: 110, zh: '玉湖' },
  ],
  taizhou: [
    { minLat: 31, zh: '泰州' },
    { maxLat: 31, zh: '台州' },
  ],
  suzhou: [
    { minLat: 32.5, zh: '宿州' },
    { maxLat: 32.5, zh: '苏州' },
  ],
  fuzhou: [
    { maxLng: 118, zh: '抚州' },
    { minLng: 118, zh: '福州' },
  ],
  jinzhou: [
    { minLat: 40.5, zh: '锦州' },
    { minLng: 120, maxLat: 40.5, zh: '金州' },
    { maxLng: 120, zh: '晋州' },
  ],
  yulin: [
    { minLat: 30, zh: '榆林' },
    { maxLat: 30, zh: '玉林' },
  ],
  yichun: [
    { minLat: 40, zh: '伊春' },
    { maxLat: 40, zh: '宜春' },
  ],
  jixi: [
    { minLat: 40, zh: '鸡西' },
    { maxLat: 40, zh: '绩溪' },
  ],
  baicheng: [
    { minLat: 44, zh: '白城' },
    { maxLat: 44, zh: '拜城' },
  ],
  kaiyuan: [
    { maxLat: 25, zh: '开远' },
    { minLat: 25, zh: '开原' },
  ],
  gaoping: [
    { maxLat: 31, minLng: 105, zh: '高坪' },
    { minLat: 31, zh: '高平' },
  ],
  licheng: [
    { maxLat: 24, minLng: 113.3, zh: '荔城' },
    { minLat: 24, zh: '黎城' },
  ],
  jining: [
    { minLat: 40, zh: '集宁' },
    { maxLat: 40, zh: '济宁' },
  ],
  linyi: [
    { minLat: 36.5, zh: '临邑' },
    { maxLat: 36.5, zh: '临沂' },
  ],
};

let pinyinIndex = null;

function buildPinyinIndex() {
  const index = new Map();
  const add = (name, rank) => {
    if (!name || /(市辖区|直辖县级行政区划|自治区直辖)/.test(name)) return;
    const zh = stripAdminSuffix(name);
    if (!zh || zh.length < 2 || zh.length > 12) return;
    const py = normalizeName(pinyin(zh, { toneType: 'none', type: 'array' }).join(''));
    if (!py) return;
    const current = index.get(py);
    if (!current || rank > current.rank) index.set(py, { zh, rank });
  };

  for (const province of chinaDivision.provinces || []) add(province.name, 2);
  for (const city of chinaDivision.cities || []) add(city.name, 4);
  for (const area of chinaDivision.areas || []) {
    // County-level cities (兰溪市, 义乌市, ...) beat counties/districts with the
    // same pinyin, which fixes a whole class of "Lanxi → 兰西" style mistakes.
    add(area.name, /市$/.test(area.name) ? 3 : 1);
  }
  return index;
}

function getPinyinIndex() {
  if (!pinyinIndex) pinyinIndex = buildPinyinIndex();
  return pinyinIndex;
}

/**
 * Best effort Chinese name for a city.
 * @param {string} name English (GeoNames) name.
 * @param {string} countryCode ISO 3166-1 alpha-2 code.
 * @param {number} [lat] Latitude used to disambiguate homophonous places.
 * @param {number} [lng] Longitude used to disambiguate homophonous places.
 * @returns {string} Chinese name or '' when unknown.
 */
function zhName(name, countryCode, lat, lng) {
  if (!name) return '';

  const raw = String(name);
  const keys = [];
  const pushKey = (value) => {
    const key = normalizeName(value);
    if (key && !keys.includes(key)) keys.push(key);
  };
  pushKey(raw);
  pushKey(raw.replace(/\s+City$/i, ''));
  pushKey(raw.replace(/chengguanzhen$/i, ''));

  const hasCoords = Number.isFinite(lat) && Number.isFinite(lng);
  if (countryCode === 'CN' && hasCoords) {
    for (const key of keys) {
      const rules = COORD_OVERRIDES[key];
      if (!rules) continue;
      for (const rule of rules) {
        if (rule.minLat != null && lat < rule.minLat) continue;
        if (rule.maxLat != null && lat >= rule.maxLat) continue;
        if (rule.minLng != null && lng < rule.minLng) continue;
        if (rule.maxLng != null && lng >= rule.maxLng) continue;
        return rule.zh;
      }
    }
  }

  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(OVERRIDES, key)) return OVERRIDES[key];
  }

  if (countryCode !== 'CN') return '';
  const index = getPinyinIndex();
  for (const key of keys) {
    const direct = index.get(key);
    if (direct) return direct.zh;
    // GeoNames often appends the administrative type: "Jiang'an Qu", "Gulou Qu".
    for (const suffix of ['qu', 'shi', 'zhen']) {
      if (key.endsWith(suffix) && key.length > suffix.length + 2) {
        const trimmed = index.get(key.slice(0, -suffix.length));
        if (trimmed) return trimmed.zh;
      }
    }
  }
  return '';
}

/**
 * Visible label of a city according to the configured mode.
 * @param {{name:string,nameZh?:string,countryCode?:string}} city
 * @param {string} [mode]
 */
function cityLabel(city, mode = DEFAULT_NAME_MODE) {
  if (!city) return '';
  if (mode === 'all-en') return city.name || '';
  if (mode === 'all-zh') return city.nameZh || city.name || '';
  const domestic = ['CN', 'HK', 'MO', 'TW'].includes(city.countryCode);
  return domestic ? city.nameZh || city.name || '' : city.name || '';
}

function normalizeMode(mode) {
  return NAME_MODES.includes(mode) ? mode : DEFAULT_NAME_MODE;
}

module.exports = {
  NAME_MODES,
  DEFAULT_NAME_MODE,
  zhName,
  cityLabel,
  normalizeMode,
  normalizeName,
  OVERRIDES,
};
