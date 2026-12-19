#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateModel, countPieces, stepConnectionSummary, formatStepWord, formatPieceWord } from '../src/geometry.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const libraryPath = path.join(root, 'public', 'data', 'models.json');

function plural(count, one, few, many) {
  const mod10 = Math.abs(count) % 10;
  const mod100 = Math.abs(count) % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

export async function loadLibrary(file = libraryPath) {
  const raw = await readFile(file, 'utf8');
  return JSON.parse(raw);
}

export function validateLibrary(library) {
  const allErrors = [];
  if (!library || typeof library !== 'object') {
    return { ok: false, errors: ['Корневой элемент JSON должен быть объектом.'], models: [] };
  }
  if (library.schemaVersion !== 1) allErrors.push('Корень: schemaVersion должен быть равен 1.');
  if (!Array.isArray(library.models)) {
    return { ok: false, errors: [...allErrors, 'Корень: models должен быть массивом моделей.'], models: [] };
  }
  if (library.models.length === 0) allErrors.push('Корень: нужна хотя бы одна модель.');
  const seen = new Set();
  const models = [];
  library.models.forEach((model, index) => {
    const label = model?.name || model?.id || `модель №${index + 1}`;
    const result = validateModel(model);
    if (seen.has(model?.id)) allErrors.push(`[${label}] id «${model.id}» повторяется.`);
    seen.add(model?.id);
    for (const error of result.errors) allErrors.push(`[${label}] ${error}`);
    models.push({ model, result });
  });
  return { ok: allErrors.length === 0, errors: allErrors, models };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  try {
    const library = await loadLibrary();
    const report = validateLibrary(library);
    if (!report.ok) {
      console.error('❌ Проверка картотеки не пройдена:');
      for (const error of report.errors) console.error(`  - ${error}`);
      process.exit(1);
    }
    const modelCount = report.models.length;
    console.log(`✅ Картотека корректна: ${modelCount} ${plural(modelCount, 'модель', 'модели', 'моделей')}`);
    for (const { model, result } of report.models) {
      const geometry = result.geometry;
      const totalSteps = model.steps.length;
      const pieces = countPieces(model);
      let totalStuds = 0;
      const perStep = model.steps.map((step, index) => {
        const summary = stepConnectionSummary(geometry, index);
        totalStuds += summary.studs;
        return `шаг ${index + 1}: ${summary.studs}`;
      });
      const heightLevels = Math.round(geometry.bounds.maxY);
      console.log(
        `  • ${model.name} (${model.id}): ${totalSteps} ${formatStepWord(totalSteps)}, ${pieces} ${formatPieceWord(pieces)}, ` +
          `${totalStuds} ${plural(totalStuds, 'штырьковое соединение', 'штырьковых соединения', 'штырьковых соединений')} (${perStep.join(', ')}); ` +
          `уровней: ${heightLevels}.`
      );
      const firstStep = geometry.steps[0];
      const firstConnection = firstStep.connections.find((detail) => detail.count > 0);
      const firstCount = firstConnection?.count ?? 0;
      console.log(
        `    шаг 1: ${firstStep.addedCount} ${plural(firstStep.addedCount, 'деталь', 'детали', 'деталей')}, реальное соединение — ${firstCount} ${plural(firstCount, 'штырёк', 'штырька', 'штырьков')}.`
      );
    }
  } catch (error) {
    console.error('❌ Не удалось проверить картотеку:', error.message);
    process.exit(1);
  }
}
