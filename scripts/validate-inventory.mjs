#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { summarizeInventory, validateInventory } from '../src/inventory-core.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const inventoryPath = path.join(root, 'public', 'data', 'inventory.json');

export async function loadInventory(file = inventoryPath) {
  const raw = await readFile(file, 'utf8');
  return JSON.parse(raw);
}

export function validateInventoryLibrary(inventory) {
  return validateInventory(inventory);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  try {
    const inventory = await loadInventory();
    const report = validateInventory(inventory);
    if (!report.ok) {
      console.error('❌ Проверка инвентаря не пройдена:');
      for (const error of report.errors) console.error(`  - ${error}`);
      process.exit(1);
    }
    const summary = summarizeInventory(inventory);
    console.log(
      `✅ Инвентарь ${inventory.set.number} (${inventory.set.name}) корректен: ` +
        `${summary.uniqueLots} поз., ${summary.buildingQuantity} деталей, ` +
        `${summary.storageQuantity} предмета хранения, ${summary.stickerQuantity} лист наклеек, ` +
        `${summary.spareQuantity} запасных, всего ${summary.totalQuantity} шт.; ` +
        `${summary.electronicModules} электронных модуля (${summary.electronicQuantity} шт.); ` +
        `${summary.categories} категорий, ${summary.colors} цветов.`
    );
  } catch (error) {
    console.error('❌ Не удалось проверить инвентарь:', error.message);
    process.exit(1);
  }
}
