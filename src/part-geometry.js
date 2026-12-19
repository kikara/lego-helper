/**
 * LEGO Helper — геометрия деталей набора 45300 (LEGO Education WeDo 2.0).
 *
 * Чистый модуль без DOM и Three.js: используется валидатором моделей,
 * мастером, рендерером, тестами и страницей инвентаря.
 *
 * Габариты заданы в штырьках (1 клетка сетки = 1 штырёк) для базовой
 * ориентации (rot = 0). Поворот хранится в модели числом 0..3 (по 90°).
 * Высота — доля стандартного слоя кирпичика (1 = один слой мастера).
 * Это осознанное приближение: логическая сетка мастера однослойная,
 * поэтому все детали занимают один уровень, а их реальная высота
 * передана объёмной геометрией.
 */

export const PART_GEOMETRY = {
  // --- Кирпичи ---
  '3004': { w: 1, d: 2, shape: 'brick' },
  '3010': { w: 1, d: 4, shape: 'brick' },
  '3003': { w: 2, d: 2, shape: 'brick' },
  '3001': { w: 2, d: 4, shape: 'brick' },

  // --- Изогнутые кирпичи ---
  '50950': { w: 1, d: 3, shape: 'curved', studs: false, height: 0.78 },
  '93273': { w: 1, d: 4, shape: 'double-curved', studs: false, height: 0.7 },
  '42022': { w: 1, d: 6, shape: 'curved', studs: false, height: 0.82 },

  // --- Круглые кирпичи ---
  '3062b': { w: 1, d: 1, shape: 'round-brick' },
  '3941': { w: 2, d: 2, shape: 'round-brick', studs: false, variant: 'axle-hole' },

  // --- Скошенные кирпичи ---
  '85984': { w: 1, d: 2, shape: 'slope', height: 0.68 },
  '4286': { w: 1, d: 3, shape: 'slope', height: 0.9 },
  '3040b': { w: 1, d: 2, shape: 'slope', height: 0.92 },
  '60481': { w: 1, d: 2, shape: 'slope', height: 1, variant: 'steep' },
  '4287c': { w: 1, d: 3, shape: 'inverted-slope', height: 0.9 },
  '3665': { w: 1, d: 2, shape: 'inverted-slope', height: 0.9 },

  // --- Специальные кирпичи ---
  '87087': { w: 1, d: 1, shape: 'brick', variant: 'side-stud' },
  '2458': { w: 1, d: 2, shape: 'brick', variant: 'pin-hole' },

  // --- Электроника WeDo 2.0 ---
  '19071': {
    w: 4,
    d: 6,
    shape: 'electronic-hub',
    height: 1,
    studs: false,
    labelRu: 'Смарт-хаб WeDo 2.0',
    searchTerms: ['хаб', 'смарт-хаб', 'контроллер', 'электроника', 'модуль', 'hub']
  },
  '21980': {
    w: 2,
    d: 4,
    shape: 'electronic-motor',
    height: 1,
    studs: false,
    labelRu: 'Средний мотор WeDo 2.0',
    searchTerms: ['мотор', 'двигатель', 'электроника', 'модуль', 'motor']
  },
  '20844': {
    w: 2,
    d: 4,
    shape: 'electronic-sensor',
    variant: 'motion',
    height: 1,
    studs: false,
    labelRu: 'Датчик движения WeDo 2.0',
    searchTerms: ['датчик', 'движения', 'датчик движения', 'электроника', 'модуль', 'sensor']
  },
  '20841': {
    w: 2,
    d: 4,
    shape: 'electronic-sensor',
    variant: 'tilt',
    height: 1,
    studs: false,
    labelRu: 'Датчик наклона WeDo 2.0',
    searchTerms: ['датчик', 'наклона', 'датчик наклона', 'электроника', 'модуль', 'sensor']
  },

  // --- Перила, лестницы и ограждения ---
  '298c02': { w: 1, d: 2, shape: 'lever', height: 0.45, studs: false },

  // --- Поворотные платформы ---
  '61485': { w: 4, d: 4, shape: 'turntable', height: 0.72, studs: false },

  // --- Аксессуары ---
  '18746': { w: 1, d: 4, shape: 'snowboard', height: 0.28, studs: false },

  // --- Растения ---
  '98262': { w: 2, d: 2, shape: 'flower', height: 0.85, studs: false },
  '4727': { w: 2, d: 2, shape: 'leaves', height: 0.32, studs: false },
  '15279': { w: 1, d: 1, shape: 'grass', height: 1, studs: false },

  // --- Пластины ---
  '60479': { w: 1, d: 12, shape: 'plate' },
  '3023': { w: 1, d: 2, shape: 'plate' },
  '3710': { w: 1, d: 4, shape: 'plate' },
  '3666': { w: 1, d: 6, shape: 'plate' },
  '4282': { w: 2, d: 16, shape: 'plate' },

  // --- Круглые и изогнутые пластины ---
  '6141': { w: 1, d: 1, shape: 'round-plate' },
  '4032a': { w: 2, d: 2, shape: 'round-plate', studs: false, variant: 'axle-hole' },
  '2654': { w: 2, d: 2, shape: 'round-plate', variant: 'rounded-bottom' },
  '60474': { w: 4, d: 4, shape: 'round-plate', studs: false, variant: 'pin-hole' },

  // --- Специальные пластины ---
  '44728': { w: 2, d: 2, shape: 'bracket' },
  '3176': { w: 3, d: 2, shape: 'plate', variant: 'rounded-end' },
  '64799': { w: 4, d: 4, shape: 'plate-frame' },
  '18674': { w: 2, d: 2, shape: 'round-plate', variant: 'jumper' },
  '3709': { w: 2, d: 4, shape: 'technic-plate', studs: false, holes: 3 },
  '32001': { w: 2, d: 6, shape: 'technic-plate', studs: false, holes: 5 },
  '3738': { w: 2, d: 8, shape: 'technic-plate', studs: false, holes: 7 },
  '32059': { w: 4, d: 6, shape: 'wedge-plate' },

  // --- Верёвки, резинки и катушки ---
  '60169': { w: 2, d: 4, shape: 'chain', height: 0.24, studs: false },
  '23241': { w: 2, d: 2, shape: 'string', height: 0.42, studs: false },
  '32012': { w: 3, d: 2, shape: 'reel', height: 0.85, studs: false },
  '85546': { w: 4, d: 4, shape: 'belt', height: 0.3, studs: false },
  '85544': { w: 3, d: 3, shape: 'belt', height: 0.27, studs: false },

  // --- Технические оси ---
  '3737': { w: 1, d: 10, shape: 'axle', height: 0.42, studs: false },
  '32062': { w: 1, d: 2, shape: 'axle', height: 0.42, studs: false },
  '4519': { w: 1, d: 3, shape: 'axle', height: 0.42, studs: false },
  '87083': { w: 1, d: 4, shape: 'axle', height: 0.42, studs: false, variant: 'stop' },
  '3706': { w: 1, d: 6, shape: 'axle', height: 0.42, studs: false },
  '44294': { w: 1, d: 7, shape: 'axle', height: 0.42, studs: false },

  // --- Технические балки ---
  '32524': { w: 1, d: 7, shape: 'technic-beam', height: 0.86, studs: false, holes: 7 },
  '32526': { w: 3, d: 5, shape: 'l-beam', height: 0.86, studs: false, holes: 5 },

  // --- Технические кирпичи ---
  '3895': { w: 1, d: 12, shape: 'technic-brick', holes: 11 },
  '3703': { w: 1, d: 16, shape: 'technic-brick', holes: 15 },
  '3700': { w: 1, d: 2, shape: 'technic-brick', holes: 1 },
  '32064a': { w: 1, d: 2, shape: 'technic-brick', holes: 1, variant: 'axle-hole' },
  '3701': { w: 1, d: 4, shape: 'technic-brick', holes: 3 },
  '3702': { w: 1, d: 8, shape: 'technic-brick', holes: 7 },

  // --- Технические втулки ---
  '3713': { w: 1, d: 1, shape: 'bush', height: 0.6, studs: false },
  '32123b': { w: 1, d: 1, shape: 'bush', height: 0.4, studs: false },

  // --- Технические соединители ---
  '32013': { w: 1, d: 1, shape: 'connector', height: 0.6, studs: false, variant: 'angled-1' },
  '32016': { w: 1, d: 1, shape: 'connector', height: 0.6, studs: false, variant: 'angled-3' },
  '32192': { w: 1, d: 1, shape: 'connector', height: 0.6, studs: false, variant: 'angled-4' },
  '45590': { w: 1, d: 2, shape: 'connector', height: 0.55, studs: false, variant: 'flexible' },
  '59443': { w: 1, d: 1, shape: 'connector', height: 0.6, studs: false, variant: 'smooth' },
  '32530': { w: 1, d: 2, shape: 'connector-plate', height: 0.76, studs: false },
  '62462': { w: 1, d: 1, shape: 'connector', height: 0.72, studs: false, variant: 'round-slotted' },

  // --- Технические шестерни ---
  '32270': { w: 2, d: 2, shape: 'gear', height: 0.44, studs: false, teeth: 12, variant: 'double-bevel' },
  '32198': { w: 3, d: 3, shape: 'gear', height: 0.4, studs: false, teeth: 20, variant: 'bevel' },
  '18575': { w: 3, d: 3, shape: 'gear', height: 0.44, studs: false, teeth: 20, variant: 'double-bevel' },
  '3648b': { w: 3, d: 3, shape: 'gear', height: 0.48, studs: false, teeth: 24 },
  '10928': { w: 2, d: 2, shape: 'gear', height: 0.44, studs: false, teeth: 8 },
  '3743': { w: 1, d: 4, shape: 'gear-rack', height: 0.44, studs: false },
  '4716': { w: 1, d: 2, shape: 'worm-gear', height: 0.62, studs: false },

  // --- Технические штифты ---
  '18651': { w: 1, d: 3, shape: 'pin', height: 0.38, studs: false, variant: 'axle-pin' },
  '3749': { w: 1, d: 2, shape: 'pin', height: 0.36, studs: false, variant: 'axle-pin' },
  '2780': { w: 1, d: 2, shape: 'pin', height: 0.34, studs: false, variant: 'pin' },

  // --- Технические специальные детали ---
  '32474': { w: 1, d: 1, shape: 'ball-joint', height: 0.82, studs: false },
  '17114': { w: 2, d: 2, shape: 'ball-brick', height: 0.88, studs: false, variant: 'double-balls' },
  '57909b': { w: 2, d: 2, shape: 'ball-brick', height: 0.9, studs: false, variant: 'single-ball' },
  '92013': { w: 2, d: 2, shape: 'ball-socket', height: 0.78, studs: false },
  '6588': { w: 2, d: 4, shape: 'gearbox', height: 1, studs: false },

  // --- Плитки ---
  '3069b': { w: 1, d: 2, shape: 'tile' },
  '4162': { w: 1, d: 8, shape: 'tile' },

  // --- Круглые и изогнутые плитки ---
  '98138pr0008': { w: 1, d: 1, shape: 'round-tile', variant: 'eye' },
  '14769pr1003': { w: 2, d: 2, shape: 'round-tile', variant: 'eye' },
  '15535': { w: 2, d: 2, shape: 'round-tile', variant: 'hole' },

  // --- Инструменты ---
  '96874': { w: 1, d: 2, shape: 'separator', height: 0.42, studs: false },

  // --- Колёса и шины ---
  '4185': { w: 2, d: 2, shape: 'pulley', studs: false, variant: 'pulley' },
  '2815': { w: 2, d: 2, shape: 'tire', studs: false },
  '92402': { w: 2, d: 4, shape: 'tire', studs: false },
  '56891': { w: 2, d: 5, shape: 'tire', studs: false },
  '55982': { w: 2, d: 2, shape: 'wheel', studs: false }
};

export const SHAPE_LABELS_RU = {
  brick: 'Кирпич',
  plate: 'Пластина',
  tile: 'Плитка',
  'round-brick': 'Круглый кирпич',
  'round-plate': 'Круглая пластина',
  'round-tile': 'Круглая плитка',
  slope: 'Скошенный кирпич',
  'inverted-slope': 'Перевёрнутый скошенный кирпич',
  curved: 'Изогнутый кирпич',
  'double-curved': 'Двусторонний изогнутый кирпич',
  'technic-brick': 'Технический кирпич',
  'technic-plate': 'Техническая пластина',
  'technic-beam': 'Техническая балка',
  'l-beam': 'Г-образная техническая балка',
  axle: 'Техническая ось',
  pin: 'Технический штифт',
  bush: 'Техническая втулка',
  connector: 'Технический соединитель',
  'connector-plate': 'Соединительная пластина',
  gear: 'Техническая шестерня',
  'gear-rack': 'Зубчатая рейка',
  'worm-gear': 'Червячная шестерня',
  'ball-joint': 'Шаровой шарнир',
  'ball-brick': 'Кирпич с шаром',
  'ball-socket': 'Шаровое гнездо',
  gearbox: 'Редуктор',
  bracket: 'Кронштейн',
  'plate-frame': 'Пластина с отверстием',
  'wedge-plate': 'Клиновидная пластина',
  'electronic-hub': 'Смарт-хаб',
  'electronic-motor': 'Мотор',
  'electronic-sensor': 'Датчик',
  wheel: 'Колесо',
  tire: 'Шина',
  pulley: 'Шкив',
  belt: 'Ремень',
  string: 'Верёвка',
  chain: 'Цепь',
  reel: 'Катушка',
  flower: 'Цветок',
  leaves: 'Листья',
  grass: 'Трава',
  snowboard: 'Сноуборд',
  turntable: 'Поворотная платформа',
  lever: 'Рычаг',
  separator: 'Разделитель деталей'
};

const SHAPE_HEIGHT = {
  brick: 1,
  plate: 0.45,
  tile: 0.36,
  'round-brick': 1,
  'round-plate': 0.45,
  'round-tile': 0.36,
  slope: 0.9,
  'inverted-slope': 0.9,
  curved: 0.8,
  'double-curved': 0.7,
  'technic-brick': 1,
  'technic-plate': 0.45,
  'technic-beam': 0.86,
  'l-beam': 0.86,
  axle: 0.42,
  pin: 0.36,
  bush: 0.55,
  connector: 0.62,
  'connector-plate': 0.76,
  gear: 0.44,
  'gear-rack': 0.44,
  'worm-gear': 0.62,
  'ball-joint': 0.82,
  'ball-brick': 0.9,
  'ball-socket': 0.78,
  gearbox: 1,
  bracket: 1,
  'plate-frame': 0.45,
  'wedge-plate': 0.45,
  'electronic-hub': 1,
  'electronic-motor': 1,
  'electronic-sensor': 1,
  wheel: 1,
  tire: 1,
  pulley: 1,
  belt: 0.3,
  string: 0.42,
  chain: 0.24,
  reel: 0.85,
  flower: 0.85,
  leaves: 0.32,
  grass: 1,
  snowboard: 0.28,
  turntable: 0.72,
  lever: 0.45,
  separator: 0.42
};

export const WHEEL_SHAPES = new Set(['wheel', 'tire', 'pulley']);

export function getPartGeometry(partNumber) {
  if (partNumber === undefined || partNumber === null) return null;
  return PART_GEOMETRY[String(partNumber)] || null;
}

export function shapeHeight(shape) {
  return SHAPE_HEIGHT[shape] ?? 1;
}

export function partHeight(def) {
  if (!def) return 1;
  return Number.isFinite(def.height) ? def.height : shapeHeight(def.shape);
}

/** Габарит следа детали с учётом поворота на 90° (rot = 0..3). */
export function footprintForRotation(def, rot = 0) {
  if (!def) return null;
  const turn = ((Number.isInteger(rot) ? rot : 0) % 4 + 4) % 4;
  return turn % 2 === 0 ? { w: def.w, d: def.d } : { w: def.d, d: def.w };
}

export function rotationDegrees(rot = 0) {
  const turn = ((Number.isInteger(rot) ? rot : 0) % 4 + 4) % 4;
  return turn * 90;
}

export function shapeLabel(shape) {
  return SHAPE_LABELS_RU[shape] || 'Деталь';
}

export function partSearchTerms(def) {
  if (!def) return [];
  const terms = [shapeLabel(def.shape), def.labelRu || '', ...(def.searchTerms || [])];
  return terms.filter(Boolean);
}
