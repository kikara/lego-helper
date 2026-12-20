import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BASE_LEVEL,
  PALETTE,
  THEMES,
  checkPlacement,
  countPieces,
  describePart,
  formatPieceWord,
  formatStepWord,
  getStepParts,
  normalizeBrick,
  stepConnectionSummary,
  validateModel
} from '../src/geometry.js';
import { BASE_HEIGHT, BRICK_HEIGHT, STUD_HEIGHT, placementFor } from '../src/bricks3d.js';
import { validateLibrary } from '../scripts/validate-models.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const library = JSON.parse(readFileSync(path.join(root, 'public', 'data', 'models.json'), 'utf8'));
const clone = (value) => JSON.parse(JSON.stringify(value));
const getModel = (id) => library.models.find((model) => model.id === id);

function miniModel() {
  return {
    schemaVersion: 1,
    id: 'mini-test',
    name: 'Мини-модель',
    subtitle: 'Проверка',
    description: 'Небольшая модель для тестов геометрии.',
    theme: 'meadow',
    difficulty: 'easy',
    age: '4+',
    grid: { width: 6, depth: 6 },
    steps: [
      {
        title: 'Основа и первый кирпичик',
        add: [
          { kind: 'base', color: 'green', x: 0, z: 0, y: 0, w: 6, d: 6 },
          { color: 'red', x: 2, z: 2, y: 1, w: 2, d: 2 }
        ]
      },
      {
        title: 'Второй этаж',
        add: [{ color: 'yellow', x: 2, z: 2, y: 2, w: 1, d: 1 }]
      }
    ]
  };
}

function brickCells(brick) {
  const cells = [];
  for (let dx = 0; dx < brick.w; dx += 1) {
    for (let dz = 0; dz < brick.d; dz += 1) cells.push({ x: brick.x + dx, z: brick.z + dz });
  }
  return cells;
}

/** Физический объём тела детали (без штырьков) в абсолютных координатах сетки. */
function bodyBox(brick) {
  const bottom = brick.kind === 'base' ? 0 : BASE_HEIGHT + (brick.y - 1) * BRICK_HEIGHT;
  const top = bottom + (brick.kind === 'base' ? BASE_HEIGHT : BRICK_HEIGHT);
  return { x0: brick.x, x1: brick.x + brick.w, y0: bottom, y1: top, z0: brick.z, z1: brick.z + brick.d };
}

/**
 * Независимая физическая проверка (не использует validateModel):
 *  - тела деталей не пересекаются по объёму;
 *  - каждая деталь стоит на детали предыдущего уровня с перекрытием штырьков;
 *  - все соединения подтверждены реальными координатами.
 */
function physicalAudit(model) {
  const placed = [];
  const issues = [];
  const stepStuds = [];
  const topFacesByLevel = new Map();

  model.steps.forEach((step, stepIndex) => {
    let studsThisStep = 0;
    step.add.forEach((raw, brickIndex) => {
      const brick = normalizeBrick(raw);
      const box = bodyBox(brick);
      const label = `шаг ${stepIndex + 1}, деталь ${brickIndex + 1}`;

      if (brick.kind === 'base') {
        if (
          brick.y !== 0 ||
          brick.x !== 0 ||
          brick.z !== 0 ||
          brick.w !== model.grid.width ||
          brick.d !== model.grid.depth
        ) {
          issues.push(`${label}: основа не совпадает с сеткой`);
        }
      } else {
        if (brick.y < 1) issues.push(`${label}: кирпичик ниже первого уровня`);
        if (brick.x < 0 || brick.z < 0 || brick.x + brick.w > model.grid.width || brick.z + brick.d > model.grid.depth) {
          issues.push(`${label}: выход за границы сетки`);
        }
        for (const other of placed) {
          const ox = Math.min(box.x1, other.box.x1) - Math.max(box.x0, other.box.x0);
          const oy = Math.min(box.y1, other.box.y1) - Math.max(box.y0, other.box.y0);
          const oz = Math.min(box.z1, other.box.z1) - Math.max(box.z0, other.box.z0);
          if (ox > 1e-6 && oy > 1e-6 && oz > 1e-6) {
            issues.push(`${label}: объёмное пересечение с деталью шага ${other.stepIndex + 1}`);
          }
        }
        const tops = topFacesByLevel.get(brick.y) || new Set();
        const overlapCells = brickCells(brick).filter((cell) => tops.has(`${cell.x},${cell.z}`)).length;
        if (overlapCells === 0) issues.push(`${label}: нет перекрытия штырьков`);

        const supports = placed.filter(
          (other) =>
            Math.abs(other.box.y1 - box.y0) < 1e-6 &&
            Math.min(box.x1, other.box.x1) - Math.max(box.x0, other.box.x0) >= 1 - 1e-9 &&
            Math.min(box.z1, other.box.z1) - Math.max(box.z0, other.box.z0) >= 1 - 1e-9
        );
        if (supports.length === 0) issues.push(`${label}: нет физической опоры снизу`);
        if (supports.length > 0 && overlapCells === 0) issues.push(`${label}: опора не совпадает со штырьками`);
        studsThisStep += overlapCells;
      }

      if (!topFacesByLevel.has(brick.y + 1)) topFacesByLevel.set(brick.y + 1, new Set());
      const tops = topFacesByLevel.get(brick.y + 1);
      for (const cell of brickCells(brick)) tops.add(`${cell.x},${cell.z}`);
      placed.push({ brick, box, stepIndex });
    });
    stepStuds.push(studsThisStep);
  });
  return { issues, stepStuds };
}

test('картотека: не меньше трёх моделей, уникальные id и корректный JSON', () => {
  const report = validateLibrary(library);
  assert.equal(report.ok, true, report.errors.join('\n'));
  assert.ok(library.models.length >= 3, 'в картотеке должно быть минимум 3 модели');
  const ids = library.models.map((model) => model.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(ids, ['fox', 'robot', 'boat', 'racing']);
  assert.equal(report.errors.length, 0);
});

for (const expected of [
  { id: 'fox', name: 'Лисичка-путешественница', steps: 7, pieces: 35, studs: 97, theme: 'sunset' },
  { id: 'robot', name: 'Робот-садовник', steps: 8, pieces: 31, studs: 66, theme: 'meadow' },
  { id: 'boat', name: 'Кораблик мечты', steps: 7, pieces: 24, studs: 85, theme: 'ocean' }
]) {
  test(`модель ${expected.id}: все шаги имеют реальные соединения и физически корректны`, () => {
    const model = getModel(expected.id);
    assert.ok(model, `модель ${expected.id} должна быть в JSON`);
    assert.equal(model.name, expected.name);
    assert.equal(model.theme, expected.theme);

    const result = validateModel(model);
    assert.equal(result.ok, true, result.errors.join('\n'));
    const geometry = result.geometry;
    assert.equal(model.steps.length, expected.steps);
    assert.equal(countPieces(model), expected.pieces);
    assert.equal(geometry.totalPieces, expected.pieces);

    let totalStuds = 0;
    model.steps.forEach((step, stepIndex) => {
      const summary = stepConnectionSummary(geometry, stepIndex);
      assert.ok(summary.studs > 0, `шаг ${stepIndex + 1} должен содержать реальное соединение`);
      assert.ok(summary.bricks > 0, `шаг ${stepIndex + 1} должен добавлять хотя бы один соединённый кирпичик`);
      totalStuds += summary.studs;

      const stepGeometry = geometry.steps[stepIndex];
      for (const detail of stepGeometry.bricks) {
        if (detail.brick.kind === 'base') continue;
        assert.ok(detail.supportCells.length > 0, `шаг ${stepIndex + 1}: деталь без опоры`);
        for (const cell of detail.supportCells) {
          assert.ok(Number.isInteger(cell.x) && Number.isInteger(cell.z));
        }
      }

      const groups = getStepParts(step);
      assert.equal(
        groups.reduce((sum, group) => sum + group.count, 0),
        step.add.length
      );
      for (const group of groups) {
        assert.ok(group.count >= 1);
        assert.ok(PALETTE[group.color]);
        assert.ok(describePart(group).includes('Кирпич') || describePart(group).includes('Основа'));
      }
    });
    assert.equal(totalStuds, expected.studs);

    // Первый шаг — основа и хотя бы один кирпичик с настоящим соединением.
    const first = model.steps[0];
    assert.equal(first.add[0].kind, 'base');
    assert.ok(first.add.length >= 2, 'первый шаг не может состоять из одной основы');
    assert.ok(stepConnectionSummary(geometry, 0).studs > 0);
    const firstConnected = geometry.steps[0].bricks.find((detail) => detail.brick.kind !== 'base');
    assert.ok(firstConnected.supportCells.length > 0);
    for (const cell of firstConnected.supportCells) {
      assert.ok(cell.x >= 0 && cell.x < model.grid.width && cell.z >= 0 && cell.z < model.grid.depth);
    }

    // Независимый физический аудит: объёмы не пересекаются, опоры стоят строго снизу.
    const audit = physicalAudit(model);
    assert.deepEqual(audit.issues, []);
    assert.equal(audit.stepStuds.reduce((sum, value) => sum + value, 0), expected.studs);
  });
}

test('модель racing: урок 24, шесть шагов, детали набора 45300 и ассеты', () => {
  const model = getModel('racing');
  assert.ok(model, 'модель racing должна быть в JSON');
  assert.equal(model.name, 'Гоночная машина');
  assert.equal(model.grid.baseplate, false);
  const result = validateModel(model);
  assert.equal(result.ok, true, result.errors.join('\n'));
  assert.deepEqual(
    model.steps.map((step) => step.add.length),
    [5, 9, 12, 8, 6, 13]
  );
  assert.equal(model.steps.length, 6);
  assert.equal(countPieces(model), 53);
  assert.ok(model.steps.every((step) => step.add.every((brick) => typeof brick.partId === 'string')));
  assert.ok(existsSync(path.join(root, 'public', model.cover)), `обложка ${model.cover} должна существовать`);
  let totalStuds = 0;
  model.steps.forEach((step, stepIndex) => {
    assert.ok(step.photo, `шаг ${stepIndex + 1}: фото из инструкции`);
    assert.ok(existsSync(path.join(root, 'public', step.photo)), `фото ${step.photo} должно существовать`);
    const summary = stepConnectionSummary(result.geometry, stepIndex);
    assert.ok(summary.studs > 0, `шаг ${stepIndex + 1} должен содержать реальное соединение`);
    totalStuds += summary.studs;
    for (const detail of result.geometry.steps[stepIndex].bricks) {
      if (detail.brick.y >= 2) {
        assert.ok(detail.supportCells.length > 0, `шаг ${stepIndex + 1}: деталь без опоры`);
      }
    }
  });
  assert.equal(totalStuds, 148);
});

test('физические размеры: основа 0.4, кирпичик 1.2, уровни стыкуются без зазоров и пересечений', () => {
  assert.equal(BASE_HEIGHT, 0.4);
  assert.equal(BRICK_HEIGHT, 1.2);
  const base = placementFor({ kind: 'base', x: 0, z: 0, y: 0, w: 8, d: 8 }, { width: 8, depth: 8 });
  const first = placementFor({ x: 2, z: 2, y: 1, w: 2, d: 4 }, { width: 8, depth: 8 });
  const second = placementFor({ x: 2, z: 2, y: 2, w: 2, d: 2 }, { width: 8, depth: 8 });
  assert.equal(base.bottom, 0);
  assert.equal(base.top, BASE_HEIGHT);
  assert.equal(first.bottom, BASE_HEIGHT);
  assert.equal(first.top, BASE_HEIGHT + BRICK_HEIGHT);
  assert.equal(second.bottom, first.top);
  assert.equal(second.top, first.top + BRICK_HEIGHT);
  assert.ok(Math.abs(second.cy - second.bottom - BRICK_HEIGHT / 2) < 1e-9);
  assert.ok(STUD_HEIGHT > 0.2 && STUD_HEIGHT < 0.25);
  assert.ok(Math.abs(base.cy - 0.2) < 1e-9);
  assert.ok(Math.abs(first.cy - (BASE_HEIGHT + BRICK_HEIGHT / 2)) < 1e-9);

  // Верхние штырьки одной детали входят в тело следующей детали, как у настоящего LEGO.
  assert.ok(first.top + STUD_HEIGHT > second.bottom);
  assert.ok(first.top + STUD_HEIGHT < second.top);

  // Габариты всех деталей в пределах сетки и без объёмных пересечений.
  for (const model of library.models) {
    const { geometry } = validateModel(model);
    const boxes = geometry.placements.map((item) => bodyBox(normalizeBrick(item.brick)));
    for (const box of boxes) {
      assert.ok(box.x0 >= 0 && box.z0 >= 0);
      assert.ok(box.x1 <= model.grid.width && box.z1 <= model.grid.depth);
      assert.ok(box.y0 >= 0);
    }
    for (let i = 0; i < boxes.length; i += 1) {
      for (let j = i + 1; j < boxes.length; j += 1) {
        const a = boxes[i];
        const b = boxes[j];
        const ox = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
        const oy = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
        const oz = Math.min(a.z1, b.z1) - Math.max(a.z0, b.z0);
        assert.ok(!(ox > 1e-6 && oy > 1e-6 && oz > 1e-6), `пересечение деталей ${i} и ${j} в модели ${model.id}`);
      }
    }
  }
});

test('getStepParts: визуальный список группирует одинаковые детали и считает количество', () => {
  const fox = getModel('fox');
  const parts = getStepParts(fox.steps[0]);
  assert.equal(parts.length, 2);
  assert.deepEqual(parts[0], { key: 'base:8x8:green', kind: 'base', w: 8, d: 8, color: 'green', count: 1 });
  assert.deepEqual(parts[1], { key: 'brick:2x4:orange', kind: 'brick', w: 2, d: 4, color: 'orange', count: 2 });
  assert.equal(describePart(parts[0]), 'Основа 8×8');
  assert.equal(describePart(parts[1]), 'Кирпич 2×4');

  const robotParts = getStepParts(getModel('robot').steps[6]);
  const byKey = Object.fromEntries(robotParts.map((part) => [part.key, part.count]));
  assert.equal(byKey['brick:2x2:blue'], 2);
  assert.equal(byKey['brick:1x1:dark'], 2);
  assert.equal(byKey['brick:2x1:pink'], 1);
  assert.equal(byKey['brick:2x2:pink'], 1);
  assert.equal(robotParts.reduce((sum, part) => sum + part.count, 0), 6);
});

test('русские словоформы для шагов и деталей', () => {
  assert.equal(formatStepWord(1), 'шаг');
  assert.equal(formatStepWord(2), 'шага');
  assert.equal(formatStepWord(7), 'шагов');
  assert.equal(formatStepWord(22), 'шага');
  assert.equal(formatPieceWord(1), 'деталь');
  assert.equal(formatPieceWord(3), 'детали');
  assert.equal(formatPieceWord(11), 'деталей');
  assert.equal(formatPieceWord(35), 'деталей');
});

test('checkPlacement: подсказывает, почему деталь нельзя поставить', () => {
  const model = miniModel();
  const ok = checkPlacement(model, 0, { color: 'blue', x: 4, z: 4, y: 1, w: 2, d: 2 });
  assert.equal(ok.ok, true);
  assert.equal(ok.supportCells.length, 4);

  const overlap = checkPlacement(model, 0, { color: 'blue', x: 2, z: 2, y: 1, w: 2, d: 2 });
  assert.equal(overlap.ok, false);
  assert.equal(overlap.code, 'overlap');

  const floating = checkPlacement(model, 0, { color: 'blue', x: 4, z: 4, y: 2, w: 1, d: 1 });
  assert.equal(floating.ok, false);
  assert.equal(floating.code, 'no-support');

  const outside = checkPlacement(model, 0, { color: 'blue', x: 5, z: 5, y: 1, w: 2, d: 2 });
  assert.equal(outside.ok, false);
  assert.equal(outside.code, 'out-of-bounds');

  const badColor = checkPlacement(model, 0, { color: 'neon', x: 4, z: 4, y: 1, w: 1, d: 1 });
  assert.equal(badColor.ok, false);
  assert.equal(badColor.code, 'bad-color');

  const baseAgain = checkPlacement(model, 0, { kind: 'base', color: 'green', x: 0, z: 0, y: 0, w: 6, d: 6 });
  assert.equal(baseAgain.ok, false);
  assert.equal(baseAgain.code, 'base-not-first');

  const baseLater = checkPlacement(model, 1, { kind: 'base', color: 'green', x: 0, z: 0, y: 0, w: 6, d: 6 });
  assert.equal(baseLater.ok, false);
  assert.equal(baseLater.code, 'base-not-first-step');

  const baseInStepOne = checkPlacement(model, 0, { kind: 'base', color: 'green', x: 0, z: 0, y: 0, w: 6, d: 6 });
  assert.equal(baseInStepOne.ok, false);
  assert.equal(BASE_LEVEL, 0);
});

test('checkPlacement: боковое примыкание без штырьков не считается опорой', () => {
  const model = {
    schemaVersion: 1,
    id: 'side-test',
    name: 'Боковой тест',
    subtitle: 'Тест',
    description: 'Проверка бокового примыкания.',
    theme: 'ocean',
    difficulty: 'easy',
    age: '4+',
    grid: { width: 6, depth: 6 },
    steps: [
      {
        title: 'Основа и кирпичик',
        add: [
          { kind: 'base', color: 'sky', x: 0, z: 0, y: 0, w: 6, d: 6 },
          { color: 'red', x: 1, z: 1, y: 1, w: 2, d: 2 }
        ]
      },
      { title: 'Бок о бок', add: [] }
    ]
  };
  // На втором уровне синий кирпичик стоит на красном (клетка 2,1).
  const onRed = checkPlacement(model, 1, { color: 'blue', x: 2, z: 1, y: 2, w: 1, d: 1 });
  assert.equal(onRed.ok, true);
  assert.equal(onRed.supportCells.length, 1);
  model.steps[1].add.push(onRed.normalized);

  // Клетка (3, 1) на том же уровне примыкает к синему сбоку,
  // но снизу под ней только основа (уровень 0), а не кирпичик уровня 1.
  const side = checkPlacement(model, 1, { color: 'yellow', x: 3, z: 1, y: 2, w: 1, d: 1 });
  assert.equal(side.ok, false);
  assert.equal(side.code, 'no-support');
});

test('валидатор отклоняет плавающие детали, пересечения, неверную основу и цвета', () => {
  const base = miniModel();

  const floating = clone(base);
  floating.steps.push({ title: 'Плавающий кирпич', add: [{ color: 'blue', x: 5, z: 5, y: 4, w: 1, d: 1 }] });
  const floatingResult = validateModel(floating);
  assert.equal(floatingResult.ok, false);
  assert.ok(floatingResult.errors.some((error) => error.includes('нет реального соединения')));

  const overlap = clone(base);
  overlap.steps[0].add.push({ color: 'blue', x: 2, z: 2, y: 1, w: 1, d: 1 });
  const overlapResult = validateModel(overlap);
  assert.equal(overlapResult.ok, false);
  assert.ok(overlapResult.errors.some((error) => error.includes('пересекается')));

  const baseOnly = clone(base);
  baseOnly.steps = [{ title: 'Только основа', add: [{ kind: 'base', color: 'green', x: 0, z: 0, y: 0, w: 6, d: 6 }] }];
  const baseOnlyResult = validateModel(baseOnly);
  assert.equal(baseOnlyResult.ok, false);
  assert.ok(baseOnlyResult.errors.some((error) => error.includes('одной основы недостаточно')));

  const baseAfterBrick = clone(base);
  baseAfterBrick.steps[0].add = [baseAfterBrick.steps[0].add[1], baseAfterBrick.steps[0].add[0]];
  const orderResult = validateModel(baseAfterBrick);
  assert.equal(orderResult.ok, false);
  assert.ok(orderResult.errors.some((error) => error.includes('первой деталью шага 1')));

  const noBase = clone(base);
  noBase.steps[0].add = noBase.steps[0].add.slice(1);
  const noBaseResult = validateModel(noBase);
  assert.equal(noBaseResult.ok, false);
  assert.ok(noBaseResult.errors.some((error) => error.includes('В модели нет основы')));

  const badColor = clone(base);
  badColor.steps[0].add[1].color = 'neon';
  const colorResult = validateModel(badColor);
  assert.equal(colorResult.ok, false);
  assert.ok(colorResult.errors.some((error) => error.includes('неизвестный цвет')));

  const badMeta = clone(base);
  badMeta.theme = 'space';
  badMeta.difficulty = 'impossible';
  const metaResult = validateModel(badMeta);
  assert.equal(metaResult.ok, false);
  assert.ok(metaResult.errors.some((error) => error.includes('theme')));
  assert.ok(metaResult.errors.some((error) => error.includes('difficulty')));

  const wrongBase = clone(base);
  wrongBase.steps[0].add[0].w = 5;
  const wrongBaseResult = validateModel(wrongBase);
  assert.equal(wrongBaseResult.ok, false);
  assert.ok(wrongBaseResult.errors.some((error) => error.includes('основа должна совпадать')));

  const outside = clone(base);
  outside.steps[0].add[1].x = 5;
  const outsideResult = validateModel(outside);
  assert.equal(outsideResult.ok, false);
  assert.ok(outsideResult.errors.some((error) => error.includes('выходит за пределы')));

  const zeroLevel = clone(base);
  zeroLevel.steps[1].add[0].y = 0;
  const zeroResult = validateModel(zeroLevel);
  assert.equal(zeroResult.ok, false);
  assert.ok(zeroResult.errors.some((error) => error.includes('минимальный уровень — 1')));

  // Деталь нельзя поддерживать деталью, которая появляется позже в том же шаге.
  const futureSupport = clone(base);
  futureSupport.steps[1].add = [
    { color: 'blue', x: 2, z: 2, y: 3, w: 1, d: 1 },
    { color: 'blue', x: 2, z: 2, y: 2, w: 1, d: 1 }
  ];
  const futureResult = validateModel(futureSupport);
  assert.equal(futureResult.ok, false);
  assert.ok(futureResult.errors.some((error) => error.includes('Шаг 2, деталь 1') && error.includes('нет реального соединения')));

  const noConnectionStep = clone(base);
  noConnectionStep.steps[1].add = [{ color: 'blue', x: 4, z: 4, y: 2, w: 1, d: 1 }];
  const noConnectionResult = validateModel(noConnectionStep);
  assert.equal(noConnectionResult.ok, false);
  assert.ok(noConnectionResult.errors.some((error) => error.includes('Шаг 2') && error.includes('нет реального соединения')));
});

test('JSON картотеки расширяем: новая модель добавляется как данные и проходит проверку', () => {
  const extended = clone(library);
  const newModel = miniModel();
  newModel.steps[0].hint = 'Поставь основу и красный кирпичик.';
  newModel.steps[1].hint = 'Надстрой жёлтый кирпичик сверху.';
  extended.models.push(newModel);
  const report = validateLibrary(extended);
  assert.equal(report.ok, true, report.errors.join('\n'));
  assert.equal(extended.models.length, library.models.length + 1);
  assert.ok(THEMES[newModel.theme]);
  for (const step of newModel.steps) {
    for (const brick of step.add) assert.ok(PALETTE[brick.color]);
  }
});

test('пример модели из документации (docs/example-model.json) проходит полную проверку', () => {
  const example = JSON.parse(readFileSync(path.join(root, 'docs', 'example-model.json'), 'utf8'));
  const result = validateModel(example);
  assert.equal(result.ok, true, result.errors.join('\n'));
  assert.equal(example.steps.length, 6);
  assert.equal(countPieces(example), 7);
  for (let index = 0; index < example.steps.length; index += 1) {
    assert.ok(stepConnectionSummary(result.geometry, index).studs > 0, `шаг ${index + 1} примера должен иметь соединение`);
  }
  const extended = clone(library);
  extended.models.push(example);
  assert.equal(validateLibrary(extended).ok, true);
});

test('без пластины: две опоры на столе, перемычка и расширенное поле', () => {
  const model = miniModel();
  model.grid = { width: 32, depth: 12, baseplate: false };
  const leg = { x: 20, z: 2, w: 2, d: 2, y: 1, color: 'green' };
  model.steps = [{ title: 'Ножки', add: [leg, { ...leg, x: 24 }] }];
  assert.equal(validateModel(model).ok, true);
  assert.equal(checkPlacement(model, 0, leg).code, 'overlap');
  assert.equal(checkPlacement(model, 0, { ...leg, x: 30 }).ok, true);
  const bridge = { ...leg, w: 6, y: 2 };
  assert.equal(checkPlacement(model, 0, bridge).supportCells.length, 8);
  assert.equal(placementFor(leg, model.grid).bottom, 0);
  model.steps.push({ title: 'Перемычка', add: [bridge] });
  assert.equal(validateModel(model).ok, true);
  bridge.x = 0;
  assert.equal(validateModel(model).ok, false);
  assert.equal(checkPlacement(model, 0, { ...bridge, x: 8 }).code, 'no-support');
});


test('racing: рамка под балками, скосы симметричны, колёса на осях', () => {
  const model = getModel('racing');
  const { placements } = validateModel(model).geometry;
  const parts = (number) => placements.filter(({ brick }) => brick.partNumber === number)
    .map(({ brick }) => placementFor(brick, model.grid));
  const [frame] = parts('64799');
  const [left, right] = parts('3665');
  for (const beam of parts('3703')) {
    assert.equal(frame.top, beam.bottom);
    assert.equal(frame.cz - frame.d / 2, beam.cz - beam.d / 2);
    assert.equal(left.top, beam.top);
  }
  assert.equal(left.cx, -right.cx);
  assert.equal(left.cz, right.cz);
  assert.equal(left.cz + left.d / 2, frame.cz + frame.d / 2 + 1);
  assert.equal(left.bottom, frame.top);
  const centers = (number) => parts(number).map(({ cx, cy, cz }) => [cx, cy, cz]);
  assert.deepEqual(centers('56891'), centers('55982'));
  assert.deepEqual(centers('2815'), centers('4185').slice(-2));
  const [axle] = parts('3706');
  const rearBeams = parts('3895');
  assert.equal(rearBeams.length, 2);
  for (const beam of rearBeams) {
    assert.equal(beam.d, 12);
    assert.equal(beam.cz + beam.d / 2 - axle.cz, 7);
    assert.equal(beam.cy, axle.cy);
  }
  for (const wheel of parts('56891')) {
    assert.equal(wheel.cy, axle.cy);
    assert.equal(wheel.cz, axle.cz);
  }
});
