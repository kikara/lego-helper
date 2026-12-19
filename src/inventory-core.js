/**
 * LEGO Helper — инвентарь набора 45300 (LEGO Education WeDo 2.0).
 * Чистые функции без DOM: используются страницей инвентаря, CLI-валидатором и тестами.
 */

import {
  footprintForRotation,
  getPartGeometry,
  partSearchTerms,
  rotationDegrees,
  shapeLabel
} from './part-geometry.js';

export const INVENTORY_KINDS = ['part', 'storage', 'sticker'];

export const CATEGORY_LABELS_RU = {
  'Bars, Ladders and Fences': 'Перила, лестницы и ограждения',
  Bricks: 'Кирпичи',
  'Bricks Curved': 'Изогнутые кирпичи',
  'Bricks Round and Cones': 'Круглые кирпичи и конусы',
  'Bricks Sloped': 'Скошенные кирпичи',
  'Bricks Special': 'Специальные кирпичи',
  Electronics: 'Электроника',
  'Gear Parts': 'Хранение и оснащение',
  'Hinges, Arms and Turntables': 'Шарниры, рычаги и поворотные платформы',
  'Minifig Accessories': 'Аксессуары минифигурок',
  'Plants & Trees': 'Растения и деревья',
  Plates: 'Пластины',
  'Plates Round Curved and Dishes': 'Круглые и изогнутые пластины',
  'Plates Special': 'Специальные пластины',
  'Plates Wedged': 'Клиновидные пластины',
  Stickers: 'Наклейки',
  'String, Bands and Reels': 'Верёвки, резинки и катушки',
  'Technic Axles': 'Технические оси',
  'Technic Beams': 'Технические балки',
  'Technic Bricks': 'Технические кирпичи',
  'Technic Bushes': 'Технические втулки',
  'Technic Connectors': 'Технические соединители',
  'Technic Gears': 'Технические шестерни',
  'Technic Pins': 'Технические штифты',
  'Technic Special': 'Специальные технические детали',
  Tiles: 'Плитки',
  'Tiles Round and Curved': 'Круглые и изогнутые плитки',
  'Tiles Special': 'Специальные плитки',
  Tools: 'Инструменты',
  'Wheels and Tyres': 'Колёса и шины'
};

export const COLOR_LABELS_RU = {
  Black: 'Чёрный',
  Blue: 'Синий',
  'Bright Green': 'Ярко-зелёный',
  'Bright Light Orange': 'Светло-оранжевый',
  'Dark Bluish Gray': 'Тёмно-серо-голубой',
  'Light Bluish Gray': 'Светло-серо-голубой',
  Lime: 'Лаймовый',
  'Medium Azure': 'Лазурный',
  Orange: 'Оранжевый',
  Red: 'Красный',
  Tan: 'Бежевый',
  'Trans-Clear': 'Прозрачный',
  'Trans-Green': 'Прозрачно-зелёный',
  'Trans-Light Blue': 'Прозрачно-голубой',
  'Trans-Red': 'Прозрачно-красный',
  'Trans-Yellow': 'Прозрачно-жёлтый',
  White: 'Белый',
  Yellow: 'Жёлтый',
  '[No Color/Any Color]': 'Без цвета (наклейка)'
};

export const KIND_LABELS_RU = {
  part: 'Деталь',
  storage: 'Хранение',
  sticker: 'Наклейки'
};

export function categoryLabel(category) {
  return CATEGORY_LABELS_RU[category] || category || '';
}

export function colorLabel(colorName) {
  return COLOR_LABELS_RU[colorName] || colorName || '';
}

export function kindLabel(kind) {
  return KIND_LABELS_RU[kind] || kind || '';
}

export function summarizeInventory(inventory) {
  const parts = Array.isArray(inventory?.parts) ? inventory.parts : [];
  const summary = {
    uniqueLots: parts.length,
    regularQuantity: 0,
    buildingQuantity: 0,
    storageQuantity: 0,
    stickerQuantity: 0,
    spareQuantity: 0,
    totalQuantity: 0,
    electronicModules: 0,
    electronicQuantity: 0,
    categories: 0,
    colors: 0
  };
  const categories = new Set();
  const colors = new Set();
  for (const item of parts) {
    if (!item || typeof item !== 'object') continue;
    const quantity = Number.isInteger(item.quantity) && item.quantity > 0 ? item.quantity : 0;
    const spare = Number.isInteger(item.spareQuantity) && item.spareQuantity > 0 ? item.spareQuantity : 0;
    summary.regularQuantity += quantity;
    summary.spareQuantity += spare;
    if (item.kind === 'part') summary.buildingQuantity += quantity;
    else if (item.kind === 'storage') summary.storageQuantity += quantity;
    else if (item.kind === 'sticker') summary.stickerQuantity += quantity;
    if (item.electronic) {
      summary.electronicModules += 1;
      summary.electronicQuantity += quantity;
    }
    if (item.category) categories.add(item.category);
    if (item.color?.id !== undefined && item.color?.id !== null) colors.add(String(item.color.id));
  }
  summary.totalQuantity = summary.regularQuantity + summary.spareQuantity;
  summary.categories = categories.size;
  summary.colors = colors.size;
  return summary;
}

const SUMMARY_FIELDS = [
  'uniqueLots',
  'regularQuantity',
  'buildingQuantity',
  'storageQuantity',
  'stickerQuantity',
  'spareQuantity',
  'totalQuantity',
  'electronicModules',
  'electronicQuantity',
  'categories',
  'colors'
];

export function validateInventory(inventory) {
  const errors = [];
  const push = (message) => errors.push(message);

  if (!inventory || typeof inventory !== 'object' || Array.isArray(inventory)) {
    return { ok: false, errors: ['Корень инвентаря должен быть JSON-объектом.'], summary: null };
  }
  if (inventory.schemaVersion !== 1) push('schemaVersion должен быть равен 1.');

  const set = inventory.set;
  if (!set || typeof set !== 'object' || Array.isArray(set)) {
    push('set: обязательный объект с данными набора.');
  } else {
    if (typeof set.number !== 'string' || !/^\d{4,6}(-\d+)?$/.test(set.number)) {
      push('set.number: номер набора, например «45300-1».');
    }
    if (typeof set.name !== 'string' || !set.name.trim()) push('set.name: название набора обязательно.');
    if (!Number.isInteger(set.year) || set.year < 1949 || set.year > 2100) push('set.year: год выпуска (целое число).');
    if (typeof set.age !== 'string' || !set.age.trim()) push('set.age: возрастная маркировка обязательна.');
    if (typeof set.theme !== 'string' || !set.theme.trim()) push('set.theme: серия набора обязательна.');
  }

  const source = inventory.source;
  if (!source || typeof source !== 'object' || Array.isArray(source)) {
    push('source: обязательный объект с источником данных.');
  } else {
    if (typeof source.name !== 'string' || !source.name.trim()) push('source.name: укажите источник инвентаря.');
    if (typeof source.setUrl !== 'string' || !/^https?:\/\//.test(source.setUrl)) {
      push('source.setUrl: ссылка на карточку набора должна начинаться с http(s)://.');
    }
    if (typeof source.snapshot !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(source.snapshot)) {
      push('source.snapshot: дата снимка в формате YYYY-MM-DD.');
    }
  }

  if (!Array.isArray(inventory.parts) || inventory.parts.length === 0) {
    push('parts: нужен непустой массив позиций инвентаря.');
    return { ok: false, errors, summary: null };
  }

  const seenIds = new Set();
  const seenLots = new Set();
  inventory.parts.forEach((item, index) => {
    const label = item?.partNumber ? `Позиция ${index + 1} (${item.partNumber})` : `Позиция ${index + 1}`;
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      push(`${label}: позиция должна быть объектом.`);
      return;
    }
    if (typeof item.id !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(item.id)) {
      push(`${label}: id — строчные латинские буквы, цифры и дефис.`);
    } else if (seenIds.has(item.id)) {
      push(`${label}: id «${item.id}» повторяется.`);
    } else {
      seenIds.add(item.id);
    }
    if (typeof item.partNumber !== 'string' || !item.partNumber.trim()) push(`${label}: partNumber обязателен.`);
    if (typeof item.name !== 'string' || !item.name.trim()) push(`${label}: name обязателен.`);
    if (typeof item.category !== 'string' || !item.category.trim()) push(`${label}: category обязательна.`);
    if (!INVENTORY_KINDS.includes(item.kind)) {
      push(`${label}: kind — одно из значений ${INVENTORY_KINDS.join(', ')}.`);
    } else if (item.kind === 'part' && typeof item.partNumber === 'string' && item.partNumber.trim() && !getPartGeometry(item.partNumber)) {
      push(`${label}: для детали ${item.partNumber} не задана геометрия в part-geometry.js.`);
    }
    if (!item.color || typeof item.color !== 'object' || Array.isArray(item.color)) {
      push(`${label}: color должен быть объектом { id, name, hex, transparent }.`);
    } else {
      if (item.color.id === undefined || item.color.id === null || String(item.color.id).trim() === '') {
        push(`${label}: color.id обязателен.`);
      }
      if (typeof item.color.name !== 'string' || !item.color.name.trim()) push(`${label}: color.name обязателен.`);
      if (item.color.hex !== null && (typeof item.color.hex !== 'string' || !/^#[0-9a-f]{6}$/i.test(item.color.hex))) {
        push(`${label}: color.hex — HEX-цвет или null для позиции без цвета.`);
      }
      if (typeof item.color.transparent !== 'boolean') push(`${label}: color.transparent должен быть boolean.`);
    }
    if (!Number.isInteger(item.quantity) || item.quantity < 1) push(`${label}: quantity — целое число ≥ 1.`);
    if (!Number.isInteger(item.spareQuantity) || item.spareQuantity < 0) {
      push(`${label}: spareQuantity — целое число ≥ 0.`);
    }
    if (typeof item.electronic !== 'boolean') push(`${label}: electronic должен быть boolean.`);
    if (item.electronic && item.category !== 'Electronics') {
      push(`${label}: electronic=true допустим только для категории Electronics.`);
    }
    if (item.category === 'Electronics' && item.electronic !== true) {
      push(`${label}: у категории Electronics должно быть electronic=true.`);
    }
    const lotKey = `${item.partNumber}\u0000${item.color?.id}`;
    if (seenLots.has(lotKey)) push(`${label}: пара «номер детали + цвет» повторяется — объедините количество.`);
    seenLots.add(lotKey);
  });

  const summary = summarizeInventory(inventory);
  if (set && typeof set === 'object') {
    for (const field of SUMMARY_FIELDS) {
      if (set[field] !== summary[field]) {
        push(`set.${field}: ожидается ${summary[field]} по массиву parts, указано ${set[field]}.`);
      }
    }
  }

  return { ok: errors.length === 0, errors, summary };
}

/** Нормализует поисковый запрос: регистр, пробелы и русские буквы ё → е. */
export function normalizeSearchText(value) {
  return String(value ?? '')
    .toLocaleLowerCase('ru')
    .replace(/ё/g, 'е')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalize(value) {
  return normalizeSearchText(value);
}

export function filterInventoryItems(parts, filters = {}) {
  const searchTerms = normalize(filters.search).split(' ').filter(Boolean);
  const category = filters.category || '';
  const colorId = filters.color !== undefined && filters.color !== null ? String(filters.color) : '';
  const kind = filters.kind || '';
  return (Array.isArray(parts) ? parts : []).filter((item) => {
    if (category && item.category !== category) return false;
    if (colorId && String(item.color?.id) !== colorId) return false;
    if (kind === 'electronic') {
      if (!item.electronic) return false;
    } else if (kind && item.kind !== kind) {
      return false;
    }
    if (searchTerms.length > 0) {
      const haystack = normalize(
        [
          item.partNumber,
          item.name,
          item.displayName,
          item.category,
          categoryLabel(item.category),
          item.color?.name,
          colorLabel(item.color?.name),
          ...(Array.isArray(item.searchTerms) ? item.searchTerms : [])
        ].join(' ')
      );
      if (!searchTerms.every((term) => haystack.includes(term))) return false;
    }
    return true;
  });
}

/**
 * Детали набора, которые можно строить в мастере: только kind === 'part'
 * (включая электронику), без хранения и листа наклеек. Каждая позиция
 * дополняется геометрией, русской подписью формы и поисковыми словами.
 */
export function getBuildableParts(inventory) {
  const parts = Array.isArray(inventory?.parts) ? inventory.parts : [];
  return parts
    .filter((item) => item && item.kind === 'part')
    .map((item) => {
      const geometry = getPartGeometry(item.partNumber);
      if (!geometry) {
        throw new Error(`Для детали ${item.partNumber} не задана геометрия в part-geometry.js.`);
      }
      const spareQuantity = Number.isInteger(item.spareQuantity) ? item.spareQuantity : 0;
      return {
        ...item,
        geometry,
        shapeLabel: shapeLabel(geometry.shape),
        displayName: geometry.labelRu || item.name,
        quantity: item.quantity,
        spareQuantity,
        totalQuantity: item.quantity + spareQuantity,
        searchTerms: partSearchTerms(geometry),
        baseFootprint: { w: geometry.w, d: geometry.d },
        rotationDegrees: rotationDegrees(0),
        footprintFor: (rot = 0) => footprintForRotation(geometry, rot)
      };
    });
}

export function summarizeSelection(parts) {
  let items = 0;
  let quantity = 0;
  let spareQuantity = 0;
  for (const item of parts || []) {
    items += 1;
    quantity += Number.isInteger(item.quantity) ? item.quantity : 0;
    spareQuantity += Number.isInteger(item.spareQuantity) ? item.spareQuantity : 0;
  }
  return { items, quantity, spareQuantity };
}
