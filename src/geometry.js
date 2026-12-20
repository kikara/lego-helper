/**
 * LEGO Helper — общая геометрия и правила физической корректности.
 * Модуль не зависит от браузера и Three.js: его используют приложение,
 * мастер по фото, сервер и тесты.
 *
 * Система координат: x — слева направо, z — от заднего края к переднему,
 * y — уровень (0 — основа, 1 — первый ряд кирпичиков над основой).
 */

import inventoryData from '../public/data/inventory.json' with { type: 'json' };
import { colorLabel } from './inventory-core.js';
import { footprintForRotation, getPartGeometry, rotationDegrees } from './part-geometry.js';

const INVENTORY_LOTS = new Map((inventoryData.parts || []).map((item) => [item.id, item]));

export const PALETTE = {
  red: { name: 'Красный', hex: '#E8503A' },
  orange: { name: 'Оранжевый', hex: '#FF8B3D' },
  yellow: { name: 'Жёлтый', hex: '#FFC83D' },
  lime: { name: 'Салатовый', hex: '#9BCB3C' },
  green: { name: 'Зелёный', hex: '#2FA35F' },
  teal: { name: 'Бирюзовый', hex: '#1CA7A2' },
  sky: { name: 'Голубой', hex: '#58BDF5' },
  blue: { name: 'Синий', hex: '#3F78E0' },
  navy: { name: 'Тёмно-синий', hex: '#263D6B' },
  purple: { name: 'Фиолетовый', hex: '#7A5AD8' },
  pink: { name: 'Розовый', hex: '#FF73A8' },
  white: { name: 'Белый', hex: '#FBF6E8' },
  gray: { name: 'Серый', hex: '#8E9BB0' },
  dark: { name: 'Графитовый', hex: '#2E2C3A' },
  brown: { name: 'Коричневый', hex: '#8A5A3B' },
  cream: { name: 'Кремовый', hex: '#F2DDBA' }
};

export const THEMES = {
  sunset: { name: 'Тёплый закат' },
  meadow: { name: 'Зелёный луг' },
  ocean: { name: 'Морской бриз' }
};

export const DIFFICULTIES = {
  easy: { name: 'Для новичков', stars: 1 },
  medium: { name: 'Для умельцев', stars: 2 },
  hard: { name: 'Для мастеров', stars: 3 }
};

export const MAX_GRID = 48;
export const MIN_GRID = 4;

/** Слой 0 — тонкая пластина-основа, остальные кирпичики имеют высоту 1. */
export const BASE_LEVEL = 0;
export const FIRST_BRICK_LEVEL = 1;

export function isInventoryPart(brick) {
  return Boolean(brick && typeof brick === 'object' && brick.partId !== undefined && brick.partId !== null);
}

/** HEX-цвет детали: для деталей 45300 — из инвентаря, для старых — из PALETTE. */
export function brickColorHex(brick) {
  if (isInventoryPart(brick)) return brick.colorHex || '#FF8B3D';
  return PALETTE[brick?.color]?.hex || '#FF8B3D';
}

export function brickColorName(brick) {
  if (isInventoryPart(brick)) {
    const name = brick.colorName || '';
    return colorLabel(name) || name || '';
  }
  return PALETTE[brick?.color]?.name || String(brick?.color ?? '');
}

export function getInventoryLot(partId) {
  return INVENTORY_LOTS.get(partId) || null;
}

export function normalizeBrick(raw) {
  const normalized = {
    kind: raw.kind === 'base' ? 'base' : 'brick',
    color: raw.color,
    x: raw.x,
    z: raw.z,
    y: raw.y,
    w: raw.w,
    d: raw.d
  };
  if (raw.kind !== 'base' && raw.partId !== undefined) {
    // Физическая посадка в 3D задаётся отдельно от клеток редактора.
    if (raw.pose) normalized.pose = raw.pose;
    normalized.partId = raw.partId;
    normalized.partNumber = raw.partNumber;
    normalized.name = raw.name;
    normalized.colorId = raw.colorId !== undefined && raw.colorId !== null ? String(raw.colorId) : raw.colorId;
    normalized.colorName = raw.colorName;
    normalized.colorHex = raw.colorHex;
    normalized.transparent = raw.transparent;
    normalized.rot = Number.isInteger(raw.rot) ? ((raw.rot % 4) + 4) % 4 : 0;
  }
  return normalized;
}

/**
 * Проверяет идентичность детали набора 45300: позиция должна существовать
 * в проверенном инвентаре, быть обычной деталью (не хранением/наклейкой),
 * а номер, название, цвет и габарит с поворотом — совпадать с инвентарём.
 * Возвращает список понятных ошибок без префикса «Шаг ...».
 */
function inventoryPartErrors(raw, brick) {
  const errors = [];
  if (raw.pose !== undefined) {
    const { x, y, z, h, w = 1, d = 1, turn } = raw.pose || {};
    if (![x, y, z, h, w, d].every(Number.isFinite) || Math.min(h, w, d) <= 0 ||
        ![0, 1, 2, 3].includes(turn)) errors.push('Некорректная посадка детали в 3D.');
  }
  const partId = raw.partId;
  if (typeof partId !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(partId)) {
    errors.push('partId детали 45300 — строчные латинские буквы, цифры и дефис.');
    return errors;
  }
  const lot = INVENTORY_LOTS.get(partId);
  if (!lot) {
    errors.push(`неизвестная позиция инвентаря 45300 «${partId}».`);
    return errors;
  }
  if (lot.kind !== 'part') {
    errors.push(`позиция «${lot.partNumber}» (${lot.name}) относится к хранению или наклейкам и не используется в сборке.`);
  }
  if (raw.partNumber !== lot.partNumber) {
    errors.push(`partNumber детали «${partId}» должен быть «${lot.partNumber}».`);
  }
  if (raw.name !== lot.name) {
    errors.push(`name детали «${partId}» должно быть «${lot.name}».`);
  }
  if (String(raw.colorId) !== String(lot.color.id)) {
    errors.push(`colorId детали «${partId}» должен быть «${lot.color.id}».`);
  }
  if (raw.colorName !== lot.color.name) {
    errors.push(`colorName детали «${partId}» должно быть «${lot.color.name}».`);
  }
  if (lot.color.hex) {
    if (typeof raw.colorHex !== 'string' || raw.colorHex.toLowerCase() !== lot.color.hex.toLowerCase()) {
      errors.push(`colorHex детали «${partId}» должен быть «${lot.color.hex}».`);
    }
  }
  if (raw.transparent !== lot.color.transparent) {
    errors.push(`transparent детали «${partId}» должен быть ${lot.color.transparent ? 'true' : 'false'}.`);
  }
  if (raw.rot !== undefined && (!Number.isInteger(raw.rot) || raw.rot < 0 || raw.rot > 3)) {
    errors.push('rot детали 45300 — целое число от 0 до 3 (поворот на 0/90/180/270°).');
  }
  const def = getPartGeometry(lot.partNumber);
  if (!def) {
    errors.push(`для детали ${lot.partNumber} не задана геометрия в part-geometry.js.`);
  } else {
    if (raw.pose) {
      const { w, d, h, radius, innerRadius } = raw.pose;
      if (['belt', 'wheel', 'tire', 'pulley', 'bush', 'connector'].includes(def.shape) &&
          (!Number.isFinite(w) || !Number.isFinite(d))) errors.push('Укажи ширину и глубину детали в 3D.');
      if (def.shape === 'tire' && !(Number.isFinite(innerRadius) && innerRadius > 0 && innerRadius < h / 2))
        errors.push('Некорректный внутренний радиус шины.');
      if (def.shape === 'belt' && !(Number.isFinite(radius) && radius > 0 && radius * 2 < Math.min(h, d)))
        errors.push('Некорректный радиус изгиба ремня.');
    }
    const rot = Number.isInteger(raw.rot) ? raw.rot : 0;
    const expected = footprintForRotation(def, rot);
    if (brick.w !== expected.w || brick.d !== expected.d) {
      errors.push(`деталь ${lot.partNumber} при повороте ${rotationDegrees(rot)}° должна занимать ${expected.w}×${expected.d} клеток, указано ${brick.w}×${brick.d}.`);
    }
  }
  return errors;
}

export function brickCells(brick) {
  const cells = [];
  for (let dx = 0; dx < brick.w; dx += 1) {
    for (let dz = 0; dz < brick.d; dz += 1) {
      cells.push({ x: brick.x + dx, z: brick.z + dz });
    }
  }
  return cells;
}

function cellKey(x, z) {
  return `${x},${z}`;
}

function isInt(value) {
  return Number.isInteger(value);
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

/**
 * Проверяет, можно ли поставить деталь в текущий шаг черновика.
 * Используется мастером по фото для мгновенной подсказки, а также в тестах.
 */
export function checkPlacement(model, stepIndex, rawBrick) {
  const grid = model?.grid || {};
  const width = grid.width;
  const depth = grid.depth;
  const steps = model?.steps || [];
  const brick = normalizeBrick(rawBrick);

  if (!Number.isInteger(stepIndex) || stepIndex < 0 || stepIndex >= steps.length) {
    return { ok: false, code: 'bad-step', message: 'Такого шага нет.' };
  }
  if (brick.kind === 'base') {
    if (grid.baseplate === false) return { ok: false, code: 'no-baseplate', message: 'Выбран режим без основы.' };
    if (isInventoryPart(rawBrick)) {
      return { ok: false, code: 'bad-part', message: 'Основа не может быть деталью набора 45300.' };
    }
    if (!isNonEmptyString(brick.color) || !PALETTE[brick.color]) {
      return { ok: false, code: 'bad-color', message: 'Неизвестный цвет детали.' };
    }
  } else if (isInventoryPart(rawBrick)) {
    const partErrors = inventoryPartErrors(rawBrick, brick);
    if (partErrors.length > 0) {
      return { ok: false, code: 'bad-part', message: partErrors[0] };
    }
  } else if (!isNonEmptyString(brick.color) || !PALETTE[brick.color]) {
    return { ok: false, code: 'bad-color', message: 'Неизвестный цвет детали.' };
  }
  if (![brick.x, brick.z, brick.y, brick.w, brick.d].every(isInt)) {
    return { ok: false, code: 'bad-coords', message: 'Координаты и размеры должны быть целыми числами.' };
  }
  if (brick.w < 1 || brick.d < 1) {
    return { ok: false, code: 'bad-size', message: 'Размер детали должен быть не меньше 1×1.' };
  }

  const beforeSteps = steps.slice(0, stepIndex);
  const currentAdd = steps[stepIndex]?.add || [];
  const existingBefore = beforeSteps.flatMap((step) => step.add || []);
  const existingCurrent = currentAdd;

  if (brick.kind === 'base') {
    if (stepIndex !== 0) {
      return { ok: false, code: 'base-not-first-step', message: 'Основа ставится только в самый первый шаг.' };
    }
    if (existingCurrent.length > 0 || existingBefore.length > 0) {
      return { ok: false, code: 'base-not-first', message: 'Основа должна быть самой первой деталью шага 1.' };
    }
    if (brick.y !== 0 || brick.x !== 0 || brick.z !== 0) {
      return { ok: false, code: 'base-origin', message: 'Основа всегда стоит в левом дальнем углу на уровне 0.' };
    }
    if (brick.w !== width || brick.d !== depth) {
      return { ok: false, code: 'base-size', message: `Основа должна быть ${width}×${depth}.` };
    }
    return { ok: true, supportCells: [], normalized: brick };
  }

  if (brick.y < 1) {
    return { ok: false, code: 'too-low', message: 'Кирпичик ставится на уровень 1 или выше — прямо на основу или другой кирпичик.' };
  }
  if (brick.x < 0 || brick.z < 0 || brick.x + brick.w > width || brick.z + brick.d > depth) {
    return { ok: false, code: 'out-of-bounds', message: grid.baseplate === false ? 'Расширь поле или сдвинь деталь ближе к центру.' : 'Деталь не помещается на основу — сдвинь её ближе к центру.' };
  }

  const cells = brickCells(brick);

  // Пересечение с любыми уже описанными деталями (включая будущие шаги).
  const allBricks = steps.flatMap((step, sIdx) =>
    (step.add || []).map((other, bIdx) => ({ ...normalizeBrick(other), sIdx, bIdx }))
  );
  for (const other of allBricks) {
    if (other.y !== brick.y) continue;
    const occupied = new Set(brickCells(other).map((cell) => cellKey(cell.x, cell.z)));
    if (cells.some((cell) => occupied.has(cellKey(cell.x, cell.z)))) {
      const where = other.sIdx === stepIndex ? 'в этом шаге' : `в шаге ${other.sIdx + 1}`;
      return { ok: false, code: 'overlap', message: `Здесь уже стоит деталь ${where}. Выбери свободное место.` };
    }
  }

  // Опора: верхние грани деталей, поставленных раньше (прошлые шаги и этот шаг).
  const supportTops = new Set();
  for (const other of [...existingBefore, ...existingCurrent]) {
    const placed = normalizeBrick(other);
    if (placed.y + 1 !== brick.y) continue;
    for (const cell of brickCells(placed)) supportTops.add(cellKey(cell.x, cell.z));
  }
  const supportCells = cells.filter((cell) => supportTops.has(cellKey(cell.x, cell.z)));
  if (supportCells.length === 0 && !(grid.baseplate === false && brick.y === 1)) {
    return {
      ok: false,
      code: 'no-support',
      message: 'Нет опоры снизу. Поставь деталь прямо над основой или другим кирпичиком — штырьки должны совпасть.'
    };
  }

  return { ok: true, supportCells, normalized: brick };
}

/**
 * Полная проверка модели. Возвращает список понятных ошибок и вычисленную геометрию.
 */
export function validateModel(model) {
  const errors = [];
  const push = (message) => errors.push(message);

  if (!model || typeof model !== 'object' || Array.isArray(model)) {
    return { ok: false, errors: ['Модель должна быть JSON-объектом.'], geometry: null };
  }

  if (model.schemaVersion !== 1) push('schemaVersion должен быть равен 1.');
  if (typeof model.id !== 'string' || !/^[a-z0-9][a-z0-9-]{1,40}$/.test(model.id)) {
    push('id: строчные латинские буквы, цифры и дефис, от 2 до 41 символа (например, «fox-2»).');
  } else if (model.id.endsWith('-')) {
    push('id не должен заканчиваться дефисом.');
  }
  if (!isNonEmptyString(model.name) || model.name.trim().length > 60) push('name: название модели от 1 до 60 символов.');
  if (!isNonEmptyString(model.subtitle) || model.subtitle.trim().length > 70) push('subtitle: короткий подзаголовок обязателен.');
  if (!isNonEmptyString(model.description) || model.description.trim().length > 260) push('description: описание модели обязательно (до 260 символов).');
  if (!THEMES[model.theme]) push(`theme: выбери одну из тем — ${Object.keys(THEMES).join(', ')}.`);
  if (!DIFFICULTIES[model.difficulty]) push(`difficulty: одно из значений — ${Object.keys(DIFFICULTIES).join(', ')}.`);
  if (!isNonEmptyString(model.age) || model.age.length > 10) push('age: возрастная метка обязательна (например, «5+»).');
  if (model.finishMessage !== undefined && (typeof model.finishMessage !== 'string' || model.finishMessage.length > 220)) {
    push('finishMessage: необязательная строка до 220 символов.');
  }
  if (model.cover !== undefined) {
    if (typeof model.cover !== 'string' || !/^(\.\/|\/)?[a-z0-9_./-]+$/i.test(model.cover) || model.cover.includes('..')) {
      push('cover: необязательный локальный путь к картинке (например, «covers/fox.png»).');
    }
  }

  const grid = model.grid;
  const free = grid?.baseplate === false;
  const gridOk =
    grid &&
    isInt(grid.width) &&
    isInt(grid.depth) &&
    grid.width >= MIN_GRID &&
    grid.width <= MAX_GRID &&
    grid.depth >= MIN_GRID &&
    grid.depth <= MAX_GRID;
  if (!gridOk) {
    push(`grid: width и depth — целые числа от ${MIN_GRID} до ${MAX_GRID}.`);
  }

  if (!Array.isArray(model.steps) || model.steps.length === 0) {
    push('steps: нужен хотя бы один шаг.');
    return { ok: false, errors, geometry: null };
  }
  if (model.steps.length > 24) push('steps: в одной модели не больше 24 шагов.');

  let baseSeen = false;
  let baseInFirstStep = false;
  let totalPieces = 0;
  const occupiedByLevel = new Map();
  const topFaces = new Map();
  const placed = [];
  const stepGeometries = [];

  const addTopFace = (level, x, z, pieceId) => {
    if (!topFaces.has(level)) topFaces.set(level, new Map());
    topFaces.get(level).set(cellKey(x, z), pieceId);
  };

  model.steps.forEach((step, stepIndex) => {
    const prefix = `Шаг ${stepIndex + 1}`;
    if (!step || typeof step !== 'object') {
      push(`${prefix}: шаг должен быть объектом.`);
      stepGeometries.push({ connections: [], bricks: [] });
      return;
    }
    if (!isNonEmptyString(step.title) || step.title.length > 90) push(`${prefix}: title обязателен (до 90 символов).`);
    if (step.hint !== undefined && (typeof step.hint !== 'string' || step.hint.length > 240)) {
      push(`${prefix}: hint — необязательная строка до 240 символов.`);
    }
    if (step.photo !== undefined) {
      const photoOk =
        typeof step.photo === 'string' &&
        (/^data:image\/(png|jpe?g|webp);base64,[a-z0-9+/=]+$/i.test(step.photo) ||
          /^(\.\/|\/)?[a-z0-9_./-]+\.(png|jpe?g|webp)$/i.test(step.photo));
      if (!photoOk || step.photo.includes('..')) push(`${prefix}: photo — локальный путь к png/jpg/webp или data:image;base64.`);
    }
    if (!Array.isArray(step.add) || step.add.length === 0) {
      push(`${prefix}: add должен содержать хотя бы одну деталь.`);
      stepGeometries.push({ connections: [], bricks: [] });
      return;
    }
    if (step.add.length > 24) push(`${prefix}: не больше 24 деталей за один шаг.`);

    let stepConnections = 0;
    const stepConnectionDetails = [];
    const stepBrickDetails = [];

    step.add.forEach((raw, brickIndex) => {
      const where = `${prefix}, деталь ${brickIndex + 1}`;
      if (!raw || typeof raw !== 'object') {
        push(`${where}: деталь должна быть объектом.`);
        return;
      }
      const brick = normalizeBrick(raw);
      const inventoryPart = isInventoryPart(raw);
      const kindOk = raw.kind === undefined || raw.kind === 'brick' || raw.kind === 'base';
      if (!kindOk) push(`${where}: kind может быть только «brick» или «base».`);
      const fieldsOk = [brick.x, brick.z, brick.y, brick.w, brick.d].every(isInt);
      if (!fieldsOk) {
        push(`${where}: x, z, y, w, d должны быть целыми числами.`);
        return;
      }
      if (brick.kind === 'base') {
        if (inventoryPart) {
          push(`${where}: основа не может быть деталью набора 45300.`);
        } else if (!brick.color || !PALETTE[brick.color]) {
          push(`${where}: неизвестный цвет «${brick.color}». Доступны: ${Object.keys(PALETTE).join(', ')}.`);
        }
      } else if (inventoryPart) {
        for (const error of inventoryPartErrors(raw, brick)) push(`${where}: ${error}`);
      } else if (!brick.color || !PALETTE[brick.color]) {
        push(`${where}: неизвестный цвет «${brick.color}». Доступны: ${Object.keys(PALETTE).join(', ')}.`);
      }
      if (brick.w < 1 || brick.d < 1) {
        push(`${where}: размер детали должен быть не меньше 1×1.`);
        return;
      }

      if (brick.kind === 'base') {
        if (free) push(`${where}: в режиме без основы пластина base недопустима.`);
        if (baseSeen) push(`${where}: в модели может быть только одна основа.`);
        baseSeen = true;
        if (stepIndex !== 0) push(`${where}: основа должна быть в шаге 1.`);
        if (stepIndex === 0 && brickIndex === 0) baseInFirstStep = true;
        if (stepIndex === 0 && brickIndex !== 0) push(`${where}: основа должна быть первой деталью шага 1.`);
        if (brick.y !== 0) push(`${where}: y основы должен быть равен 0.`);
        if (gridOk && (brick.x !== 0 || brick.z !== 0 || brick.w !== grid.width || brick.d !== grid.depth)) {
          push(`${where}: основа должна совпадать со всей сеткой ${grid.width}×${grid.depth} и начинаться в (0, 0).`);
        }
        if (step.add.length === 1) {
          push('Шаг 1: одной основы недостаточно — добавь хотя бы один кирпичик, который соединится с ней.');
        }
      } else {
        if (brick.y < 1) push(`${where}: кирпичик не может стоять на уровне ${brick.y}; минимальный уровень — 1.`);
        if (brick.y > 20) push(`${where}: слишком высокий уровень (максимум 20).`);
        if (!inventoryPart && (brick.w > 8 || brick.d > 8)) {
          push(`${where}: сторона кирпичика не может быть больше 8 штырьков.`);
        }
        if (gridOk && (brick.x < 0 || brick.z < 0 || brick.x + brick.w > grid.width || brick.z + brick.d > grid.depth)) {
          push(`${where}: деталь выходит за пределы сетки ${grid.width}×${grid.depth}.`);
        }
      }

      const cells = brickCells(brick);

      // Пересечения на одном уровне.
      if (!occupiedByLevel.has(brick.y)) occupiedByLevel.set(brick.y, new Map());
      const levelMap = occupiedByLevel.get(brick.y);
      for (const cell of cells) {
        const key = cellKey(cell.x, cell.z);
        if (levelMap.has(key)) {
          push(`${where}: пересекается с другой деталью в клетке (${cell.x}, ${cell.z}) на уровне ${brick.y}.`);
          break;
        }
      }
      for (const cell of cells) levelMap.set(cellKey(cell.x, cell.z), placed.length);

      // Реальное соединение: перекрытие штырьков с верхними гранями деталей уровня ниже.
      const supportCells = [];
      if (brick.y >= 1) {
        const below = topFaces.get(brick.y);
        if (below) {
          for (const cell of cells) {
            const key = cellKey(cell.x, cell.z);
            if (below.has(key)) supportCells.push({ x: cell.x, z: cell.z, supportId: below.get(key) });
          }
        }
      }
      if (brick.kind === 'brick' && supportCells.length === 0 && !(free && brick.y === 1)) {
        push(`${where}: нет реального соединения — под деталью нет штырьков-опор на уровне ${brick.y}.`);
      }
      if (brick.kind === 'brick' && supportCells.length > 0) stepConnections += 1;

      const pieceId = placed.length;
      for (const cell of cells) addTopFace(brick.y + 1, cell.x, cell.z, pieceId);

      placed.push({ brick, stepIndex, brickIndex, pieceId });
      stepBrickDetails.push({ brick, stepIndex, brickIndex, pieceId, supportCells });
      stepConnectionDetails.push({
        brickIndex,
        pieceId,
        count: supportCells.length,
        cells: supportCells.map(({ x, z }) => ({ x, z })),
        kind: brick.kind
      });
      totalPieces += 1;
    });

    if (!free && !stepConnectionDetails.some((detail) => detail.kind === 'brick' && detail.count > 0)) {
      push(`${prefix}: на этом шаге нет ни одного реального соединения штырьков.`);
    }
    // Для первого шага соединение обязательно должно быть между деталями этого шага.
    if (!free && stepIndex === 0 && stepConnectionDetails.filter((detail) => detail.kind === 'brick' && detail.count > 0).length === 0) {
      push('Шаг 1: первый кирпичик должен прикрепиться к основе — покажи реальное соединение.');
    }
    stepGeometries.push({ connections: stepConnectionDetails, bricks: stepBrickDetails, addedCount: step.add.length });
  });

  if (!free && !baseSeen) push('В модели нет основы (kind: «base») — она нужна для первого шага.');
  if (!baseInFirstStep && baseSeen) push('Основа должна быть первой деталью в add шага 1.');

  if (errors.length > 0) {
    return { ok: false, errors, geometry: null };
  }

  const bounds = { minX: 0, maxX: grid.width, minZ: 0, maxZ: grid.depth, minY: 0, maxY: 0 };
  for (const item of placed) {
    bounds.maxY = Math.max(bounds.maxY, item.brick.y + (item.brick.kind === 'base' ? 0.4 : 1));
  }

  const geometry = {
    placements: placed,
    steps: stepGeometries,
    totalPieces,
    bounds,
    grid: { width: grid.width, depth: grid.depth }
  };

  return { ok: true, errors: [], geometry };
}

/** Считает реальные штырьковые соединения для шага (для уже проверенной модели). */
export function stepConnectionSummary(geometry, stepIndex) {
  const step = geometry.steps[stepIndex];
  if (!step) return { studs: 0, bricks: 0, details: [] };
  let studs = 0;
  let bricks = 0;
  for (const detail of step.connections) {
    if (detail.kind === 'brick' && detail.count > 0) {
      studs += detail.count;
      bricks += 1;
    }
  }
  return { studs, bricks, details: step.connections };
}

/** Группирует детали шага для визуального списка: вид, размер, цвет, количество. */
export function getStepParts(step) {
  const groups = new Map();
  for (const raw of step.add || []) {
    const brick = normalizeBrick(raw);
    if (brick.partId) {
      const key = `part:${brick.partId}:${brick.rot}`;
      if (!groups.has(key)) {
        const def = getPartGeometry(brick.partNumber);
        groups.set(key, {
          key,
          kind: brick.kind,
          w: brick.w,
          d: brick.d,
          partId: brick.partId,
          partNumber: brick.partNumber,
          name: brick.name,
          colorId: brick.colorId,
          colorName: brick.colorName,
          colorHex: brick.colorHex,
          transparent: brick.transparent,
          rot: brick.rot,
          shape: def?.shape || 'brick',
          count: 0
        });
      }
      groups.get(key).count += 1;
      continue;
    }
    const key = `${brick.kind}:${brick.w}x${brick.d}:${brick.color}`;
    if (!groups.has(key)) {
      groups.set(key, {
        key,
        kind: brick.kind,
        w: brick.w,
        d: brick.d,
        color: brick.color,
        count: 0
      });
    }
    groups.get(key).count += 1;
  }
  return [...groups.values()].sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'base' ? -1 : 1;
    const area = b.w * b.d - a.w * a.d;
    if (area !== 0) return area;
    return String(a.color || a.partId || '').localeCompare(String(b.color || b.partId || ''));
  });
}

export function describePart(part) {
  if (part.kind === 'base') return `Основа ${part.w}×${part.d}`;
  if (part.partId || part.partNumber) {
    const def = getPartGeometry(part.partNumber);
    return def?.labelRu || part.name || `Деталь ${part.partNumber || ''}`.trim();
  }
  return `Кирпич ${part.w}×${part.d}`;
}

export function countPieces(model) {
  return (model.steps || []).reduce((sum, step) => sum + (step.add?.length || 0), 0);
}

export function formatPieceWord(count) {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return 'деталь';
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'детали';
  return 'деталей';
}

export function formatStepWord(count) {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return 'шаг';
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'шага';
  return 'шагов';
}

/**
 * Краткая сводка по всей модели для карточек и мастера.
 */
export function getModelSummary(model) {
  let studs = 0;
  let errors = [];
  const result = validateModel(model);
  if (result.ok) {
    for (const step of result.geometry.steps) {
      studs += stepConnectionSummary(result.geometry, result.geometry.steps.indexOf(step)).studs;
    }
  } else {
    errors = result.errors;
  }
  return {
    pieces: countPieces(model),
    steps: model.steps?.length || 0,
    studs,
    ok: result.ok,
    errors,
    geometry: result.geometry
  };
}
