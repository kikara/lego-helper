import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  categoryLabel,
  colorLabel,
  filterInventoryItems,
  getBuildableParts,
  normalizeSearchText,
  summarizeInventory,
  summarizeSelection,
  validateInventory
} from '../src/inventory-core.js';
import {
  footprintForRotation,
  getPartGeometry,
  partHeight,
  rotationDegrees,
  shapeLabel
} from '../src/part-geometry.js';
import {
  checkPlacement,
  describePart,
  brickColorHex,
  brickColorName,
  getStepParts,
  validateModel
} from '../src/geometry.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const inventory = JSON.parse(readFileSync(path.join(root, 'public', 'data', 'inventory.json'), 'utf8'));
const clone = (value) => JSON.parse(JSON.stringify(value));
const findLot = (partNumber, colorName) =>
  inventory.parts.find((item) => item.partNumber === partNumber && item.color.name === colorName);

test('инвентарь 45300: структура, итоги и источник корректны', () => {
  const report = validateInventory(inventory);
  assert.equal(report.ok, true, report.errors.join('\n'));
  assert.equal(inventory.set.number, '45300-1');
  assert.equal(inventory.set.name, 'LEGO Education WeDo 2.0 Core Set');
  assert.equal(inventory.set.year, 2016);
  assert.equal(inventory.source.name, 'Rebrickable');
  assert.equal(inventory.source.snapshot, '2026-12-19');
  assert.ok(inventory.source.setUrl.includes('45300-1'));
  assert.ok(Array.isArray(inventory.source.crossChecked) && inventory.source.crossChecked.length >= 2);
  assert.deepEqual(
    inventory.source.crossChecked.map((item) => item.name),
    ['BrickLink', 'Brickset']
  );

  const summary = summarizeInventory(inventory);
  assert.deepEqual(summary, {
    uniqueLots: 108,
    regularQuantity: 284,
    buildingQuantity: 280,
    storageQuantity: 3,
    stickerQuantity: 1,
    spareQuantity: 6,
    totalQuantity: 290,
    electronicModules: 4,
    electronicQuantity: 4,
    categories: 30,
    colors: 19
  });
  // Никаких внешних ссылок на картинки или другие данные внутри позиций.
  for (const item of inventory.parts) {
    assert.ok(!('img_url' in item) && !('imgUrl' in item), `${item.id}: внешние изображения не храним`);
  }
});

test('инвентарь 45300: электроника — 4 модуля, все белые, по 1 шт.', () => {
  const electronics = inventory.parts.filter((item) => item.electronic);
  assert.equal(electronics.length, 4);
  assert.deepEqual(
    electronics.map((item) => item.partNumber).sort(),
    ['19071', '20841', '20844', '21980']
  );
  for (const item of electronics) {
    assert.equal(item.category, 'Electronics');
    assert.equal(item.kind, 'part');
    assert.equal(item.color.name, 'White');
    assert.equal(item.color.hex, '#FFFFFF');
    assert.equal(item.quantity, 1);
    assert.equal(item.spareQuantity, 0);
  }
  assert.equal(findLot('19071', 'White')?.name, 'Hub, We-Do');
  assert.equal(findLot('21980', 'White')?.name, 'Motor, Medium, We-Do 2.0');
  assert.equal(findLot('20841', 'White')?.name, 'Sensor, Tilt, We-Do 2.0 2 x 4 x 1');
  assert.equal(findLot('20844', 'White')?.name, 'Sensor, Motion, We-Do 2.0 2 x 4 x 1');
});

test('инвентарь 45300: ключевые детали, цвета и запасные количества совпадают с источником', () => {
  const expected = [
    ['3001', 'Bright Light Orange', 4, 0],
    ['3001', 'Medium Azure', 2, 0],
    ['3003', 'Black', 4, 0],
    ['3003', 'Medium Azure', 2, 0],
    ['3004', 'Medium Azure', 6, 0],
    ['3010', 'Medium Azure', 2, 0],
    ['3700', 'Lime', 4, 0],
    ['3701', 'Lime', 4, 0],
    ['3702', 'Lime', 2, 0],
    ['3703', 'Lime', 2, 0],
    ['3895', 'Lime', 2, 0],
    ['32524', 'Bright Green', 2, 0],
    ['3648b', 'Dark Bluish Gray', 2, 0],
    ['6541', 'Black', 0, 0] // контроль отсутствия лишней позиции ниже
  ];
  for (const [partNumber, colorName, quantity, spare] of expected) {
    const lot = findLot(partNumber, colorName);
    if (quantity === 0) {
      assert.equal(lot, undefined, `${partNumber} ${colorName} не должно быть в наборе`);
      continue;
    }
    assert.ok(lot, `${partNumber} ${colorName} должна быть в наборе`);
    assert.equal(lot.quantity, quantity, `${partNumber} ${colorName}: количество`);
    assert.equal(lot.spareQuantity, spare, `${partNumber} ${colorName}: запас`);
  }

  const spares = inventory.parts.filter((item) => item.spareQuantity > 0);
  assert.equal(spares.length, 6);
  assert.equal(spares.reduce((sum, item) => sum + item.spareQuantity, 0), 6);
  for (const item of spares) assert.equal(item.spareQuantity, 1);
  assert.deepEqual(
    spares
      .map((item) => `${item.partNumber} ${item.color.name}`)
      .sort(),
    [
      '2780 Black',
      '298c02 White',
      '32123b Yellow',
      '3713 Light Bluish Gray',
      '6141 Black',
      '98138pr0008 White'
    ]
  );

  // Хранение и наклейки входят в основной комплект, но не в 280 деталей.
  const storage = inventory.parts.filter((item) => item.kind === 'storage');
  assert.equal(storage.length, 3);
  assert.equal(
    storage.reduce((sum, item) => sum + item.quantity, 0),
    3
  );
  const stickers = inventory.parts.filter((item) => item.kind === 'sticker');
  assert.equal(stickers.length, 1);
  assert.equal(stickers[0].partNumber, '45300');
  assert.equal(stickers[0].color.hex, null);
  assert.equal(colorLabel(stickers[0].color.name), 'Без цвета (наклейка)');
});

test('инвентарь 45300: поиск и фильтры по номеру, названию, категории, цвету и типу', () => {
  const all = inventory.parts;
  assert.equal(filterInventoryItems(all, {}).length, 108);
  assert.equal(filterInventoryItems(all, { search: '19071' }).length, 1);
  assert.equal(filterInventoryItems(all, { search: '19071' })[0].name, 'Hub, We-Do');

  const brick24 = filterInventoryItems(all, { search: '3001' });
  assert.equal(brick24.length, 2);
  assert.deepEqual(
    brick24.map((item) => item.color.name).sort(),
    ['Bright Light Orange', 'Medium Azure']
  );

  const electronics = filterInventoryItems(all, { category: 'Electronics' });
  assert.equal(electronics.length, 4);
  assert.ok(electronics.every((item) => item.electronic));
  assert.equal(categoryLabel('Electronics'), 'Электроника');
  assert.equal(filterInventoryItems(all, { search: 'электроника' }).length, 4);

  const white = filterInventoryItems(all, { color: '15' });
  assert.ok(white.length > 0 && white.every((item) => item.color.id === '15'));
  assert.equal(colorLabel('White'), 'Белый');
  assert.equal(filterInventoryItems(all, { search: 'белый' }).length, white.length);

  const whiteElectronics = filterInventoryItems(all, { color: '15', kind: 'electronic' });
  assert.equal(whiteElectronics.length, 4);
  assert.equal(filterInventoryItems(all, { kind: 'sticker' }).length, 1);
  assert.equal(filterInventoryItems(all, { kind: 'storage' }).length, 3);
  assert.equal(filterInventoryItems(all, { kind: 'part' }).length, 104);
  assert.equal(filterInventoryItems(all, { search: 'нет такой детали' }).length, 0);

  const selected = filterInventoryItems(all, { category: 'Technic Gears' });
  assert.ok(selected.length > 0);
  const summary = summarizeSelection(selected);
  assert.equal(summary.items, selected.length);
  assert.equal(
    summary.quantity,
    selected.reduce((sum, item) => sum + item.quantity, 0)
  );
  assert.equal(
    summary.spareQuantity,
    selected.reduce((sum, item) => sum + item.spareQuantity, 0)
  );
});

test('валидатор инвентаря ловит несоответствия итогов, дубли, количества и электронику', () => {
  const wrongTotals = clone(inventory);
  wrongTotals.set.buildingQuantity = 281;
  const wrongTotalsResult = validateInventory(wrongTotals);
  assert.equal(wrongTotalsResult.ok, false);
  assert.ok(wrongTotalsResult.errors.some((error) => error.includes('set.buildingQuantity')));

  const duplicateId = clone(inventory);
  duplicateId.parts[1].id = duplicateId.parts[0].id;
  const duplicateIdResult = validateInventory(duplicateId);
  assert.equal(duplicateIdResult.ok, false);
  assert.ok(duplicateIdResult.errors.some((error) => error.includes('повторяется')));

  const duplicateLot = clone(inventory);
  duplicateLot.parts.push(clone(duplicateLot.parts[0]));
  const duplicateLotResult = validateInventory(duplicateLot);
  assert.equal(duplicateLotResult.ok, false);
  assert.ok(duplicateLotResult.errors.some((error) => error.includes('пара «номер детали + цвет»')));

  const badQuantity = clone(inventory);
  badQuantity.parts[0].quantity = 0;
  const badQuantityResult = validateInventory(badQuantity);
  assert.equal(badQuantityResult.ok, false);
  assert.ok(badQuantityResult.errors.some((error) => error.includes('quantity')));

  const badElectronic = clone(inventory);
  const hub = badElectronic.parts.find((item) => item.partNumber === '19071');
  hub.electronic = false;
  const badElectronicResult = validateInventory(badElectronic);
  assert.equal(badElectronicResult.ok, false);
  assert.ok(badElectronicResult.errors.some((error) => error.includes('electronic=true')));

  const badColor = clone(inventory);
  badColor.parts[0].color.hex = 'red';
  const badColorResult = validateInventory(badColor);
  assert.equal(badColorResult.ok, false);
  assert.ok(badColorResult.errors.some((error) => error.includes('color.hex')));

  const badKind = clone(inventory);
  badKind.parts[0].kind = 'brick';
  const badKindResult = validateInventory(badKind);
  assert.equal(badKindResult.ok, false);
  assert.ok(badKindResult.errors.some((error) => error.includes('kind')));
});


function inventoryBrick(item, x, z, rot = 0, y = 1) {
  const def = getPartGeometry(item.partNumber);
  const footprint = footprintForRotation(def, rot);
  return {
    partId: item.id,
    partNumber: item.partNumber,
    name: item.name,
    colorId: String(item.color.id),
    colorName: item.color.name,
    colorHex: item.color.hex,
    transparent: item.color.transparent,
    rot,
    x,
    z,
    y,
    w: footprint.w,
    d: footprint.d
  };
}

function inventoryModel() {
  const buildable = getBuildableParts(inventory);
  const byId = (id) => buildable.find((item) => item.id === id);
  const base = { kind: 'base', color: 'green', x: 0, z: 0, y: 0, w: 16, d: 16 };
  return {
    schemaVersion: 1,
    id: 'wedo-inventory-test',
    name: 'Тестовая модель 45300',
    subtitle: 'Инвентарь в сборке',
    description: 'Проверка деталей набора 45300, поворотов и электроники.',
    theme: 'meadow',
    difficulty: 'medium',
    age: '7+',
    grid: { width: 16, depth: 16 },
    steps: [
      {
        title: 'Основа и детали набора',
        add: [
          base,
          inventoryBrick(byId('4282-black'), 0, 0, 0, 1),
          inventoryBrick(byId('3001-bright-light-orange'), 2, 2, 0, 1),
          inventoryBrick(byId('3001-bright-light-orange'), 4, 2, 1, 1),
          inventoryBrick(byId('20844-white'), 9, 8, 0, 1),
          inventoryBrick(byId('19071-white'), 10, 0, 0, 1),
          inventoryBrick(byId('32270-black'), 5, 6, 0, 1),
          inventoryBrick(byId('55982-white'), 7, 8, 0, 1)
        ]
      },
      {
        title: 'Деталь поверх хаба',
        add: [inventoryBrick(byId('4032a-bright-green'), 10, 0, 0, 2)]
      }
    ]
  };
}

test('палитра 45300: все 104 позиции для сборки имеют геометрию, габариты и узнаваемые типы', () => {
  const buildable = getBuildableParts(inventory);
  assert.equal(buildable.length, 104);
  assert.equal(new Set(buildable.map((item) => item.id)).size, 104);
  assert.ok(buildable.every((item) => item.kind === 'part'));
  assert.equal(buildable.filter((item) => item.electronic).length, 4);
  assert.equal(buildable.reduce((sum, item) => sum + item.quantity, 0), 280);
  assert.equal(buildable.filter((item) => item.kind === 'storage' || item.kind === 'sticker').length, 0);
  assert.equal(new Set(buildable.map((item) => item.partNumber)).size, 98);

  for (const item of buildable) {
    const def = getPartGeometry(item.partNumber);
    assert.ok(def, `${item.id}: геометрия задана`);
    assert.ok(Number.isInteger(def.w) && def.w >= 1 && def.w <= 16, `${item.id}: ширина в клетках`);
    assert.ok(Number.isInteger(def.d) && def.d >= 1 && def.d <= 16, `${item.id}: глубина в клетках`);
    assert.ok(partHeight(def) > 0 && partHeight(def) <= 1, `${item.id}: высота слоя`);
    assert.notEqual(shapeLabel(def.shape), 'Деталь', `${item.id}: русская подпись формы`);
    for (const rot of [0, 1, 2, 3]) {
      const footprint = footprintForRotation(def, rot);
      assert.ok(footprint.w <= 16 && footprint.d <= 16, `${item.id}: поворот ${rotationDegrees(rot)}° помещается в сетку 16`);
    }
    assert.equal(footprintForRotation(def, 1).w, def.d);
    assert.equal(footprintForRotation(def, 1).d, def.w);
    assert.equal(rotationDegrees(3), 270);
    assert.ok(item.displayName && item.shapeLabel && item.searchTerms.length > 0);
  }

  const byNumber = (partNumber) => getPartGeometry(partNumber);
  assert.deepEqual({ w: byNumber('3001').w, d: byNumber('3001').d }, { w: 2, d: 4 });
  assert.deepEqual({ w: byNumber('3003').w, d: byNumber('3003').d }, { w: 2, d: 2 });
  assert.deepEqual({ w: byNumber('3004').w, d: byNumber('3004').d }, { w: 1, d: 2 });
  assert.deepEqual({ w: byNumber('3023').w, d: byNumber('3023').d }, { w: 1, d: 2 });
  assert.deepEqual({ w: byNumber('4282').w, d: byNumber('4282').d }, { w: 2, d: 16 });
  assert.deepEqual({ w: byNumber('3703').w, d: byNumber('3703').d }, { w: 1, d: 16 });
  assert.deepEqual({ w: byNumber('60479').w, d: byNumber('60479').d }, { w: 1, d: 12 });
  assert.deepEqual({ w: byNumber('20841').w, d: byNumber('20841').d }, { w: 2, d: 4 });
  assert.deepEqual({ w: byNumber('20844').w, d: byNumber('20844').d }, { w: 2, d: 4 });
  assert.deepEqual({ w: byNumber('19071').w, d: byNumber('19071').d }, { w: 4, d: 6 });
  assert.deepEqual({ w: byNumber('21980').w, d: byNumber('21980').d }, { w: 2, d: 4 });
  assert.equal(byNumber('3001').shape, 'brick');
  assert.equal(byNumber('3023').shape, 'plate');
  assert.equal(byNumber('3069b').shape, 'tile');
  assert.equal(byNumber('85984').shape, 'slope');
  assert.equal(byNumber('42022').shape, 'curved');
  assert.equal(byNumber('3062b').shape, 'round-brick');
  assert.equal(byNumber('32270').shape, 'gear');
  assert.equal(byNumber('55982').shape, 'wheel');
  assert.equal(byNumber('92402').shape, 'tire');
  assert.equal(byNumber('4185').shape, 'pulley');
  assert.equal(byNumber('19071').shape, 'electronic-hub');
  assert.equal(byNumber('21980').shape, 'electronic-motor');
  assert.equal(byNumber('20844').shape, 'electronic-sensor');
});

test('палитра 45300: поиск нормализует е/ё и находит русские названия и электронику', () => {
  const buildable = getBuildableParts(inventory);
  assert.equal(normalizeSearchText('  ЧЁРНЫЙ   Ёжик '), 'черный ежик');
  const ids = (items) => items.map((item) => item.id).sort();
  assert.ok(filterInventoryItems(inventory.parts, { search: 'черный' }).length > 0);
  assert.deepEqual(
    ids(filterInventoryItems(inventory.parts, { search: 'черный' })),
    ids(filterInventoryItems(inventory.parts, { search: 'чёрный' }))
  );
  assert.deepEqual(
    ids(filterInventoryItems(inventory.parts, { search: 'желтый' })),
    ids(filterInventoryItems(inventory.parts, { search: 'жёлтый' }))
  );
  assert.deepEqual(ids(filterInventoryItems(buildable, { search: 'веревка' })), ['23241-black']);
  assert.deepEqual(ids(filterInventoryItems(buildable, { search: 'верёвка' })), ['23241-black']);
  assert.deepEqual(ids(filterInventoryItems(buildable, { search: 'мотор' })), ['21980-white']);
  assert.deepEqual(ids(filterInventoryItems(buildable, { search: 'датчик движения' })), ['20844-white']);
  assert.deepEqual(ids(filterInventoryItems(buildable, { search: 'датчик наклона' })), ['20841-white']);
  assert.deepEqual(ids(filterInventoryItems(buildable, { search: 'хаб' })), ['19071-white']);
  assert.equal(filterInventoryItems(buildable, { search: 'хранение' }).length, 0);
  assert.equal(filterInventoryItems(buildable, { search: 'sticker' }).length, 0);
  assert.equal(filterInventoryItems(buildable, { search: 'sticker sheet' }).length, 0);
  assert.equal(filterInventoryItems(buildable, { category: 'Electronics' }).length, 4);
});

test('модель с деталями 45300: валидация, поворот, идентичность и round trip JSON', () => {
  const model = inventoryModel();
  const result = validateModel(model);
  assert.equal(result.ok, true, result.errors.join('\n'));
  assert.equal(result.geometry.placements.length, 9);

  const firstStepParts = getStepParts(model.steps[0]);
  const totalCount = firstStepParts.reduce((sum, part) => sum + part.count, 0);
  assert.equal(totalCount, model.steps[0].add.length);
  const brick24 = firstStepParts.filter((part) => part.partNumber === '3001');
  assert.equal(brick24.length, 2);
  assert.deepEqual(
    brick24.map((part) => `${part.rot}:${part.w}x${part.d}`).sort(),
    ['0:2x4', '1:4x2']
  );
  const hub = firstStepParts.find((part) => part.partNumber === '19071');
  assert.equal(describePart(hub), 'Смарт-хаб WeDo 2.0');
  assert.equal(brickColorHex(hub), '#FFFFFF');
  assert.equal(brickColorName(hub), 'Белый');

  // JSON round trip сохраняет идентичность, цвет, количество и поворот.
  const roundTripped = JSON.parse(JSON.stringify(model));
  const roundResult = validateModel(roundTripped);
  assert.equal(roundResult.ok, true, roundResult.errors.join('\n'));
  const exportedBrick = roundTripped.steps[0].add.find((brick) => brick.partId === '3001-bright-light-orange' && brick.rot === 1);
  assert.deepEqual(
    {
      partId: exportedBrick.partId,
      partNumber: exportedBrick.partNumber,
      name: exportedBrick.name,
      colorId: exportedBrick.colorId,
      colorName: exportedBrick.colorName,
      colorHex: exportedBrick.colorHex,
      transparent: exportedBrick.transparent,
      rot: exportedBrick.rot,
      w: exportedBrick.w,
      d: exportedBrick.d
    },
    {
      partId: '3001-bright-light-orange',
      partNumber: '3001',
      name: 'Brick 2 x 4',
      colorId: '191',
      colorName: 'Bright Light Orange',
      colorHex: '#F8BB3D',
      transparent: false,
      rot: 1,
      w: 4,
      d: 2
    }
  );
  const hubBrick = roundTripped.steps[0].add.find((brick) => brick.partId === '19071-white');
  assert.equal(hubBrick.name, 'Hub, We-Do');
  assert.equal(hubBrick.colorHex, '#FFFFFF');

  // Проверка установки в мастер: повёрнутая деталь и ошибка нехватки места.
  const byId = (id) => getBuildableParts(inventory).find((item) => item.id === id);
  const candidate = inventoryBrick(byId('3001-medium-azure'), 2, 2, 1, 2);
  assert.equal(candidate.w, 4);
  assert.equal(candidate.d, 2);
  assert.equal(checkPlacement(model, 1, candidate).ok, true);
  const noSupport = inventoryBrick(byId('3001-medium-azure'), 12, 12, 0, 2);
  assert.equal(checkPlacement(model, 1, noSupport).ok, false);
  assert.equal(checkPlacement(model, 1, noSupport).code, 'no-support');
});

test('валидатор отклоняет хранение, наклейки, неизвестные детали и неверную идентичность 45300', () => {
  const model = inventoryModel();
  const storageLot = inventory.parts.find((item) => item.kind === 'storage');
  const stickerLot = inventory.parts.find((item) => item.kind === 'sticker');
  const makePartBrick = (lot, template = model.steps[0].add[2]) => ({
    ...template,
    partId: lot.id,
    partNumber: lot.partNumber,
    name: lot.name,
    colorId: String(lot.color.id),
    colorName: lot.color.name,
    colorHex: lot.color.hex || '#FFFFFF',
    transparent: lot.color.transparent
  });

  for (const lot of [storageLot, stickerLot]) {
    const bad = clone(model);
    bad.steps[0].add[2] = makePartBrick(lot, bad.steps[0].add[2]);
    const result = validateModel(bad);
    assert.equal(result.ok, false);
    assert.ok(result.errors.some((error) => error.includes('хранению или наклейкам')), result.errors.join('; '));
    assert.equal(checkPlacement(model, 0, makePartBrick(lot, model.steps[0].add[2])).ok, false);
  }

  const unknown = clone(model);
  unknown.steps[0].add[2].partId = 'no-such-part';
  const unknownResult = validateModel(unknown);
  assert.equal(unknownResult.ok, false);
  assert.ok(unknownResult.errors.some((error) => error.includes('неизвестная позиция инвентаря')));

  const badHex = clone(model);
  badHex.steps[0].add[2].colorHex = '#000000';
  const badHexResult = validateModel(badHex);
  assert.equal(badHexResult.ok, false);
  assert.ok(badHexResult.errors.some((error) => error.includes('colorHex')));

  const badNumber = clone(model);
  badNumber.steps[0].add[2].partNumber = '9999';
  const badNumberResult = validateModel(badNumber);
  assert.equal(badNumberResult.ok, false);
  assert.ok(badNumberResult.errors.some((error) => error.includes('partNumber')));

  const badFootprint = clone(model);
  badFootprint.steps[0].add[3].rot = 0;
  const badFootprintResult = validateModel(badFootprint);
  assert.equal(badFootprintResult.ok, false);
  assert.ok(badFootprintResult.errors.some((error) => error.includes('должна занимать')));

  const badRot = clone(model);
  badRot.steps[0].add[2].rot = 4;
  const badRotResult = validateModel(badRot);
  assert.equal(badRotResult.ok, false);
  assert.ok(badRotResult.errors.some((error) => error.includes('rot')));
});
