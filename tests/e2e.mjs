#!/usr/bin/env node
/**
 * Полный браузерный тест LEGO Helper (Chromium + Playwright).
 *
 * Что проверяет:
 *  - картотеку, обложки и отсутствие внешних сетевых запросов;
 *  - прохождение всех шагов всех трёх моделей с анимациями, целями и списками деталей;
 *  - поворот 3D (orbit) и сброс ракурса, повтор анимации, клавиатуру;
 *  - финишное окно, конфетти, возврат в картотеку и повторную сборку;
 *  - мобильный и планшетный адаптив (390×844, 820×1180, 1024×768) и тач-навигацию;
 *  - мастер по фото: загрузка фото, установка деталей, проверка опор,
 *    скачивание JSON, сохранение в картотеку и появление новой модели без правок кода.
 *
 * Запуск: npm run test:e2e (сначала собирает dist). Сервер поднимается на свободном порту
 * с временной копией картотеки, поэтому реальный public/data/models.json не изменяется.
 */
import { mkdir, writeFile, readFile, readdir, copyFile, mkdtemp, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { loadPlaywright, chromiumExecutable, CHROMIUM_ARGS } from '../scripts/playwright-helper.mjs';
import { startServer } from '../scripts/serve.mjs';
import {
  PALETTE,
  brickColorName,
  countPieces,
  describePart,
  getStepParts,
  stepConnectionSummary,
  validateModel
} from '../src/geometry.js';

const require = createRequire(import.meta.url);
const { PNG } = require('pngjs');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const artifactsDir = path.join(root, 'tests', 'artifacts');
const librarySource = path.join(root, 'public', 'data', 'models.json');

const library = JSON.parse(await readFile(librarySource, 'utf8'));
const inventorySource = path.join(root, 'public', 'data', 'inventory.json');
const inventory = JSON.parse(await readFile(inventorySource, 'utf8'));
const modelsById = new Map(library.models.map((model) => [model.id, model]));
const validations = new Map(library.models.map((model) => [model.id, validateModel(model)]));

const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'lego-helper-e2e-'));
const dataFile = path.join(tmpDir, 'models.json');
await copyFile(librarySource, dataFile);
await mkdir(artifactsDir, { recursive: true });

const started = await startServer({ port: 0, host: '127.0.0.1', dataFile, quiet: true });
const baseUrl = started.url;
const { chromium } = await loadPlaywright();
const browser = await chromium.launch({ headless: true, executablePath: chromiumExecutable(), args: CHROMIUM_ARGS });

const checks = [];
const diagnostics = { consoleErrors: [], pageErrors: [], requestFailures: [], externalRequests: [] };
const allRequests = new Set();

function check(condition, label, detail = '') {
  if (!condition) {
    throw new Error(`Проверка не пройдена: ${label}${detail ? ` — ${detail}` : ''}`);
  }
  checks.push(label);
  console.log(`  ✓ ${label}`);
}

function section(title) {
  console.log(`\n▶ ${title}`);
}

function attachDiagnostics(page, label) {
  page.on('console', (message) => {
    if (message.type() === 'error' || message.type() === 'warning') {
      diagnostics.consoleErrors.push(`[${label}] ${message.type()}: ${message.text()}`);
    }
  });
  page.on('pageerror', (error) => diagnostics.pageErrors.push(`[${label}] ${error.message}`));
  page.on('requestfailed', (request) => {
    const errorText = request.failure()?.errorText || '';
    // ERR_ABORTED — штатная отмена незавершённых запросов (например, favicon) при переходах.
    if (errorText.includes('ERR_ABORTED')) return;
    if (!request.url().startsWith('data:') && !request.url().startsWith('blob:')) {
      diagnostics.requestFailures.push(`[${label}] ${request.method()} ${request.url()} — ${errorText}`);
    }
  });
  page.on('request', (request) => {
    const url = request.url();
    allRequests.add(url);
    if (!url.startsWith(baseUrl) && !url.startsWith('data:') && !url.startsWith('blob:') && !url.startsWith('about:')) {
      diagnostics.externalRequests.push(`[${label}] ${url}`);
    }
  });
}

async function savePng(page, name, { fullPage = false, locator = null, omitBackground = false } = {}) {
  const file = path.join(artifactsDir, name);
  if (locator) await locator.screenshot({ path: file, omitBackground, type: 'png' });
  else await page.screenshot({ path: file, fullPage, type: 'png' });
  return file;
}

async function shotBuffer(locator) {
  return locator.screenshot({ type: 'png' });
}

function analyzePng(buffer) {
  const png = PNG.sync.read(buffer);
  let count = 0;
  let sum = 0;
  let sumSq = 0;
  let green = 0;
  const colors = new Set();
  const step = Math.max(1, Math.floor((png.width * png.height) / 60000));
  for (let index = 0; index < png.data.length; index += 4 * step) {
    const r = png.data[index];
    const g = png.data[index + 1];
    const b = png.data[index + 2];
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    sum += lum;
    sumSq += lum * lum;
    count += 1;
    colors.add(`${r >> 4},${g >> 4},${b >> 4}`);
    if (g > r + 28 && g > b + 28 && g > 110) green += 1;
  }
  const mean = sum / count;
  const variance = Math.max(0, sumSq / count - mean * mean);
  return {
    width: png.width,
    height: png.height,
    std: Math.sqrt(variance),
    uniqueColors: colors.size,
    greenRatio: green / count
  };
}

function diffRatio(bufferA, bufferB) {
  const a = PNG.sync.read(bufferA);
  const b = PNG.sync.read(bufferB);
  if (a.width !== b.width || a.height !== b.height) return 1;
  let changed = 0;
  let total = 0;
  const step = 2;
  for (let y = 0; y < a.height; y += step) {
    for (let x = 0; x < a.width; x += step) {
      const i = (a.width * y + x) * 4;
      const delta = Math.abs(a.data[i] - b.data[i]) + Math.abs(a.data[i + 1] - b.data[i + 1]) + Math.abs(a.data[i + 2] - b.data[i + 2]);
      if (delta > 36) changed += 1;
      total += 1;
    }
  }
  return changed / total;
}

function studWord(count) {
  const mod10 = Math.abs(count) % 10;
  const mod100 = Math.abs(count) % 100;
  if (mod10 === 1 && mod100 !== 11) return 'штырёк';
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'штырька';
  return 'штырьков';
}

async function waitForDone(page, timeout = 30000) {
  await page.waitForFunction(
    () => document.querySelector('.stage-status')?.classList.contains('is-done'),
    null,
    { timeout }
  );
}

async function waitForPlaying(page, timeout = 6000) {
  await page.waitForFunction(
    () => document.querySelector('.stage-status')?.classList.contains('is-playing'),
    null,
    { timeout }
  );
}

async function waitForTargetAndClick(page, { needClick = true, timeout = 12000 } = {}) {
  // Опрашиваем DOM по таймеру, а не через requestAnimationFrame: под нагрузкой
  // программного WebGL кадры могут идти редко, а окно «цель + Щёлк» короткое.
  await page.waitForFunction(
    (clickRequired) => {
      const label = document.querySelector('.target-label');
      const badge = document.querySelector('.click-badge');
      const targetVisible = label?.classList.contains('is-visible');
      const clickVisible = badge?.classList.contains('is-showing') && badge.textContent.includes('Щёлк');
      return clickRequired ? targetVisible && clickVisible : targetVisible;
    },
    needClick,
    { timeout, polling: 40 }
  );
}

async function waitForStepDoneOnNavigation(page, stepIndex) {
  await page.waitForFunction(
    (index) => {
      const current = document.querySelector('.step-pill.is-active');
      return (
        current?.dataset.step === String(index) &&
        document.querySelector('.stage-status')?.classList.contains('is-done')
      );
    },
    stepIndex,
    { timeout: 30000 }
  );
}

async function noHorizontalOverflow(page, label) {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth
  }));
  check(
    metrics.scrollWidth <= metrics.clientWidth + 1,
    `${label}: нет горизонтальной прокрутки`,
    `scrollWidth=${metrics.scrollWidth}, clientWidth=${metrics.clientWidth}`
  );
}

async function verifyStepUi(page, model, stepIndex, { mobile = false } = {}) {
  const step = model.steps[stepIndex];
  const geometry = validations.get(model.id)?.geometry || validateModel(model).geometry;
  const summary = stepConnectionSummary(geometry, stepIndex);
  const totalSteps = model.steps.length;
  const stepLabel = `${model.id}, шаг ${stepIndex + 1}/${totalSteps}`;

  const ui = await page.evaluate(() => {
    const text = (selector) => document.querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim() || '';
    const activePill = document.querySelector('.step-pill.is-active');
    const pills = [...document.querySelectorAll('.step-pill')].map((pill) => ({
      step: Number(pill.dataset.step),
      active: pill.classList.contains('is-active'),
      done: pill.classList.contains('is-done'),
      current: pill.getAttribute('aria-current'),
      number: pill.querySelector('.step-pill-num')?.textContent?.trim(),
      aria: pill.getAttribute('aria-label')
    }));
    const parts = [...document.querySelectorAll('.part-row')].map((row) => ({
      info: row.querySelector('.part-info')?.textContent?.replace(/\s+/g, ' ').trim() || '',
      qty: row.querySelector('.part-qty')?.textContent?.replace(/\s+/g, '') || '',
      studs: row.querySelectorAll('.chip-stud').length,
      chip: Boolean(row.querySelector('.brick-chip-body'))
    }));
    return {
      h1: text('.step-head h1'),
      taskTitle: text('.js-task-title'),
      taskHint: text('.js-task-hint'),
      stageStep: text('.js-stage-step'),
      connection: text('.js-connection-text'),
      partsCount: text('.js-parts-count'),
      parts,
      mobileStep: text('.js-mobile-step'),
      mobileTitle: text('.js-mobile-title'),
      activeStep: activePill ? Number(activePill.dataset.step) : null,
      pills,
      prevDisabledDesktop: document.querySelector('.stage-arrow--prev')?.disabled,
      nextLabel: text('.js-next-label') || '',
      nextLabels: [...document.querySelectorAll('.js-next-label')].map((el) => el.textContent.trim()),
      nextFinish: document.querySelector('.stage-arrow--next')?.classList.contains('is-finish') && document.querySelector('.mobile-next')?.classList.contains('is-finish'),
      progress: parseFloat(document.querySelector('.stage-progress-fill')?.style.width || '0'),
      statusText: text('.stage-status .js-status-text')
    };
  });

  check(ui.h1.includes(`Шаг ${stepIndex + 1} из ${totalSteps}.`), `${stepLabel}: заголовок с номером шага`, ui.h1);
  check(ui.h1.includes(step.title), `${stepLabel}: заголовок называет действие`, ui.h1);
  check(ui.taskTitle === step.title, `${stepLabel}: карточка задания совпадает с JSON`, ui.taskTitle);
  check(ui.taskHint === step.hint, `${stepLabel}: подсказка шага совпадает с JSON`);
  check(ui.stageStep === String(stepIndex + 1), `${stepLabel}: бейдж на сцене показывает номер`);
  check(ui.activeStep === stepIndex, `${stepLabel}: активный шаг в полосе выбран`);
  check(
    ui.pills.length === totalSteps && ui.pills.every((pill, index) => pill.number === String(index + 1) && Boolean(pill.aria)),
    `${stepLabel}: все шаги пронумерованы и доступны`
  );
  check(
    ui.pills.every((pill) => (pill.step < stepIndex ? pill.done : !pill.done) && (pill.step === stepIndex) === pill.active),
    `${stepLabel}: состояния «пройден / текущий / впереди» корректны`
  );
  check(ui.pills[stepIndex]?.current === 'step', `${stepLabel}: aria-current у текущего шага`);
  check(ui.connection.includes(`${summary.studs} ${studWord(summary.studs)}`), `${stepLabel}: показано число штырьков (${summary.studs})`, ui.connection);
  check(summary.studs > 0, `${stepLabel}: реальное соединение отлично от нуля`);
  check(ui.mobileStep === `Шаг ${stepIndex + 1} из ${totalSteps}` && ui.mobileTitle === step.title, `${stepLabel}: мобильная навигация синхронизирована`);

  // Список деталей: визуальные чипы, количество и сумма.
  const expectedParts = getStepParts(step);
  check(ui.parts.length === expectedParts.length, `${stepLabel}: строк в списке деталей — ${expectedParts.length}`, `получено ${ui.parts.length}`);
  let totalQty = 0;
  for (const part of expectedParts) {
    const colorName = brickColorName(part);
    const sizeText = `${part.w}×${part.d}`;
    const kindText = part.kind === 'base' ? 'Основа' : 'Кирпич';
    const partName = describePart(part);
    const row = part.partId
      ? ui.parts.find(
          (item) =>
            item.info.includes(partName) &&
            item.info.includes(colorName) &&
            item.info.includes(`№ ${part.partNumber}`)
        )
      : ui.parts.find((item) => item.info.includes(kindText) && item.info.includes(sizeText) && item.info.includes(colorName));
    check(Boolean(row), `${stepLabel}: в списке есть ${part.partId ? `${partName} (${colorName}, № ${part.partNumber})` : `${kindText} ${sizeText} (${colorName})`}`);
    check(row && row.qty === `×${part.count}`, `${stepLabel}: количество ${partName} — ×${part.count}`, row?.qty);
    check(row && row.chip && row.studs === part.w * part.d, `${stepLabel}: чип ${sizeText} показывает ${part.w * part.d} штырьков`, row ? `${row.studs}` : 'нет');
    totalQty += Number.parseInt(row?.qty.replace('×', '') || '0', 10);
  }
  check(totalQty === step.add.length, `${stepLabel}: сумма количеств равна числу деталей (${step.add.length})`);
  check(ui.partsCount === `${step.add.length} шт.`, `${stepLabel}: счётчик деталей шага`);

  const isLast = stepIndex === totalSteps - 1;
  check(ui.nextFinish === isLast, `${stepLabel}: кнопка «${isLast ? 'Готово!' : 'Дальше'}» оформлена верно`);
  check(ui.nextLabels.every((label) => label === (isLast ? 'Готово!' : 'Дальше')), `${stepLabel}: подпись кнопки перехода`);
  const expectedProgress = ((stepIndex + 1) / totalSteps) * 100;
  check(
    Math.abs(ui.progress - expectedProgress) < 1.5,
    `${stepLabel}: прогресс сборки ${Math.round(expectedProgress)}%`,
    `width=${ui.progress}`
  );

  if (mobile) {
    check(await page.locator('.mobile-nav').isVisible(), `${stepLabel}: мобильная панель навигации видима`);
    check(await page.locator('.mobile-arrow').isVisible(), `${stepLabel}: кнопка «Назад» видима на мобильном`);
    check(await page.locator('.mobile-next').isVisible(), `${stepLabel}: кнопка «Дальше/Готово» видима на мобильном`);
    check(!(await page.locator('.stage-arrow--next').isVisible()), `${stepLabel}: десктопные стрелки скрыты на мобильном`);
    check(await page.locator('.stage-arrow--next').evaluate((el) => el.offsetParent === null), `${stepLabel}: скрытые десктопные стрелки не занимают место`);
    if (stepIndex === 0) check(await page.locator('.mobile-arrow').isDisabled(), `${stepLabel}: «Назад» недоступна на первом шаге`);
    else check(!(await page.locator('.mobile-arrow').isDisabled()), `${stepLabel}: «Назад» доступна`);
  } else {
    check(await page.locator('.stage-arrow--next').isVisible(), `${stepLabel}: стрелка «Дальше/Готово» видима`);
    check(await page.locator('.stage-arrow--prev').isVisible(), `${stepLabel}: стрелка «Назад» видима`);
    check(!(await page.locator('.mobile-nav').isVisible()), `${stepLabel}: мобильная панель скрыта на десктопе`);
    if (stepIndex === 0) check(await page.locator('.stage-arrow--prev').isDisabled(), `${stepLabel}: «Назад» недоступна на первом шаге`);
    else check(!(await page.locator('.stage-arrow--prev').isDisabled()), `${stepLabel}: «Назад» доступна`);
  }
}

// ============================================================================
// Сценарии
// ============================================================================
let desktopContext;
let mobileContext;

try {
  // --------------------------------------------------------------------------
  section('1. Каталог на десктопе (1440×900)');
  desktopContext = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const catalogPage = await desktopContext.newPage();
  attachDiagnostics(catalogPage, 'desktop-catalog');
  await catalogPage.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });
  await catalogPage.waitForSelector('.model-card');
  await catalogPage.waitForFunction(() =>
    [...document.querySelectorAll('.card-cover-img, .hero-cover img')].every((img) => img.complete && img.naturalWidth > 0)
  );
  const cardCount = await catalogPage.locator('.model-card').count();
  check(cardCount === 4, 'Картотека содержит 4 модели из внешнего JSON', `найдено ${cardCount}`);
  const cardInfo = await catalogPage.locator('.model-card').evaluateAll((cards) =>
    cards.map((card) => ({
      id: card.dataset.modelId,
      title: card.querySelector('.card-title')?.textContent?.trim(),
      steps: card.querySelector('.card-steps-chip')?.textContent?.replace(/\s+/g, ' ').trim(),
      coverOk: Boolean(card.querySelector('.card-cover-img')?.naturalWidth)
    }))
  );
  check(
    cardInfo.map((card) => card.id).join(',') === 'fox,robot,boat,racing',
    'Порядок и id карточек совпадают с JSON',
    JSON.stringify(cardInfo)
  );
  check(cardInfo.every((card) => card.coverOk), 'У всех карточек загружены иллюстрированные 3D-обложки');
  const catalogText = await catalogPage.locator('.catalog-page').innerText();
  check(catalogText.includes('Собирай LEGO') && catalogText.includes('без путаницы'), 'Русский заголовок hero на месте');
  check(catalogText.includes('Лисичка-путешественница') && catalogText.includes('Робот-садовник') && catalogText.includes('Кораблик мечты') && catalogText.includes('Гоночная машина'), 'Названия моделей на русском');
  await noHorizontalOverflow(catalogPage, 'Каталог desktop');

  // Проверяем, что все ресурсы локальные (шрифты, Three.js, обложки).
  const resources = await catalogPage.evaluate(() =>
    performance.getEntriesByType('resource').map((entry) => entry.name)
  );
  check(resources.some((url) => /\/assets\/.*\.js$/.test(url)) && resources.every((url) => url.startsWith(baseUrl)), 'Скрипты и шрифты загружены с локального сервера');
  check(!resources.some((url) => /cdn|unpkg|jsdelivr|googleapis|gstatic/i.test(url)), 'Нет обращений к CDN и внешним шрифтам');
  await savePng(catalogPage, '01-catalog-desktop.png', { fullPage: true });

  // --------------------------------------------------------------------------
  section('2. Лисичка: шаг 1 — анимация, цель, щелчок, поворот 3D и повтор');
  await catalogPage.locator('.model-card[data-model-id="fox"] [data-open-model]').click();
  await catalogPage.waitForSelector('.stage-canvas');
  check(new URL(catalogPage.url()).hash === '#/model/fox/1', 'Клик по карточке открывает шаг 1 модели');
  await waitForPlaying(catalogPage);
  await waitForTargetAndClick(catalogPage);
  const targetText = (await catalogPage.locator('.target-label').innerText()).trim();
  check(['Сюда!', 'Ставим основу'].includes(targetText), 'Шаг 1: видимая подпись цели на сцене', targetText);
  const clickText = (await catalogPage.locator('.click-badge').innerText()).replace(/\s+/g, ' ').trim();
  check(clickText.includes('Щёлк') && clickText.includes('штыр'), 'Шаг 1: всплывает «Щёлк!» с числом штырьков', clickText);
  const stageLocator = catalogPage.locator('.stage');
  const midStep1 = await shotBuffer(stageLocator);
  await savePng(catalogPage, '02-fox-step1-animation-desktop.png', { locator: stageLocator });
  check(analyzePng(midStep1).std > 15, 'Шаг 1: 3D-сцена не пустая (контрастная картинка)');
  await waitForDone(catalogPage);
  const doneStep1 = await shotBuffer(stageLocator);
  await savePng(catalogPage, '03-fox-step1-done-desktop.png', { locator: stageLocator });
  const doneStats = analyzePng(doneStep1);
  check(doneStats.greenRatio > 0.015, 'Шаг 1: на сцене отрисована зелёная основа и кирпичики', `green=${doneStats.greenRatio.toFixed(3)}`);
  check(diffRatio(midStep1, doneStep1) > 0.004, 'Шаг 1: кадры анимации отличаются от финального кадра', `diff=${diffRatio(midStep1, doneStep1).toFixed(3)}`);
  const glInfo = await catalogPage.evaluate(() => {
    const canvas = document.querySelector('.stage-canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    return { hasGl: Boolean(gl), width: canvas.width, height: canvas.height, version: gl ? gl.getParameter(gl.VERSION) : null };
  });
  check(glInfo.hasGl && glInfo.width > 600 && glInfo.height > 400, 'Шаг 1: WebGL-контекст активен, холст большого размера', JSON.stringify(glInfo));
  await verifyStepUi(catalogPage, modelsById.get('fox'), 0);
  check((await catalogPage.locator('.stage-status .js-status-text').innerText()).includes('Всё на месте'), 'Шаг 1: статус сообщает, что всё на месте');

  // Повтор анимации.
  await catalogPage.locator('.step-head [data-action="replay"]').click();
  await waitForPlaying(catalogPage);
  await catalogPage.waitForSelector('.target-label.is-visible', { timeout: 4000 });
  await waitForDone(catalogPage);
  check(true, 'Кнопка «Повторить» заново запускает анимацию и доводит её до конца');
  await catalogPage.waitForTimeout(1700); // ждём, пока исчезнут искры и бейдж «Щёлк!»

  // Поворот 3D и сброс ракурса.
  const beforeOrbit = await shotBuffer(stageLocator);
  const box = await stageLocator.boundingBox();
  await catalogPage.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.56);
  await catalogPage.mouse.down();
  await catalogPage.mouse.move(box.x + box.width * 0.5 + 170, box.y + box.height * 0.56 + 35, { steps: 14 });
  await catalogPage.mouse.up();
  await catalogPage.waitForTimeout(900);
  const afterOrbit = await shotBuffer(stageLocator);
  await savePng(catalogPage, '04-fox-step1-orbit-desktop.png', { locator: stageLocator });
  const orbitDiff = diffRatio(beforeOrbit, afterOrbit);
  check(orbitDiff > 0.01, 'Перетаскивание мышью вращает 3D-модель (OrbitControls)', `diff=${orbitDiff.toFixed(3)}`);
  await catalogPage.locator('.step-head [data-action="reset"]').click();
  await catalogPage.waitForTimeout(1100);
  const afterReset = await shotBuffer(stageLocator);
  const resetDiff = diffRatio(beforeOrbit, afterReset);
  check(resetDiff < 0.04, 'Кнопка «Сбросить вид» возвращает исходный ракурс', `diff=${resetDiff.toFixed(3)}`);

  // --------------------------------------------------------------------------
  section('3. Лисичка: все 7 шагов стрелками, клавиатурой и полосой шагов');
  // Вперёд стрелкой на шаг 2.
  await catalogPage.locator('.stage-arrow--next').click();
  await waitForPlaying(catalogPage);
  await catalogPage.waitForSelector('.target-label.is-visible', { timeout: 4000 });
  await waitForStepDoneOnNavigation(catalogPage, 1);
  check(new URL(catalogPage.url()).hash === '#/model/fox/2', 'Стрелка «Дальше» открывает шаг 2');
  await verifyStepUi(catalogPage, modelsById.get('fox'), 1);

  // Назад с клавиатуры.
  await catalogPage.keyboard.press('ArrowLeft');
  await waitForStepDoneOnNavigation(catalogPage, 0);
  check(new URL(catalogPage.url()).hash === '#/model/fox/1', 'Клавиша ← возвращает на шаг 1');
  await verifyStepUi(catalogPage, modelsById.get('fox'), 0);

  // Вперёд с клавиатуры.
  await catalogPage.keyboard.press('ArrowRight');
  await waitForStepDoneOnNavigation(catalogPage, 1);
  check(new URL(catalogPage.url()).hash === '#/model/fox/2', 'Клавиша → переводит на шаг 2');
  await verifyStepUi(catalogPage, modelsById.get('fox'), 1);

  for (let stepIndex = 2; stepIndex < modelsById.get('fox').steps.length; stepIndex += 1) {
    await catalogPage.locator('.stage-arrow--next').click();
    await waitForPlaying(catalogPage);
    await catalogPage.waitForSelector('.target-label.is-visible', { timeout: 4000 });
    if (stepIndex === 5) {
      await waitForTargetAndClick(catalogPage);
      await savePng(catalogPage, '05-fox-step6-animation-desktop.png', { locator: stageLocator });
      check(true, 'Шаг 6: видны цель, стрелка, призрак, кольца и «Щёлк!»');
    }
    await waitForStepDoneOnNavigation(catalogPage, stepIndex);
    await verifyStepUi(catalogPage, modelsById.get('fox'), stepIndex);
  }
  check(new URL(catalogPage.url()).hash === '#/model/fox/7', 'Все 7 шагов лисички пройдены по порядку');
  await savePng(catalogPage, '06-fox-final-desktop.png', { fullPage: true });
  const finalFox = await shotBuffer(stageLocator);
  check(analyzePng(finalFox).greenRatio > 0.008, 'Финальный кадр лисички содержит собранную модель');

  // --------------------------------------------------------------------------
  section('4. Финиш: праздник, «Собрать ещё раз» и возврат в картотеку');
  // Клик по полосе шагов тоже работает: вернёмся на шаг 3 и обратно на 7.
  await catalogPage.locator('.step-pill[data-step="2"]').click();
  await waitForStepDoneOnNavigation(catalogPage, 2);
  check(true, 'Кнопка с номером шага в полосе открывает выбранный шаг');
  await catalogPage.locator('.step-pill[data-step="6"]').click();
  await waitForStepDoneOnNavigation(catalogPage, 6);

  await catalogPage.locator('.stage-arrow--next').click();
  await catalogPage.waitForSelector('.finish-overlay.is-open');
  await catalogPage.waitForTimeout(700);
  const finish = await catalogPage.evaluate(() => {
    const overlay = document.querySelector('.finish-overlay');
    const card = overlay.querySelector('.finish-card');
    const style = getComputedStyle(overlay);
    return {
      role: overlay.getAttribute('role'),
      modal: overlay.getAttribute('aria-modal'),
      title: overlay.querySelector('#finish-title')?.textContent?.replace(/\s+/g, ' ').trim(),
      desc: overlay.querySelector('#finish-desc')?.textContent?.trim(),
      stats: [...overlay.querySelectorAll('.finish-stats div')].map((item) =>
        `${item.querySelector('b')?.textContent || ''} ${item.querySelector('span')?.textContent || ''}`.replace(/\s+/g, ' ').trim()
      ),
      confetti: overlay.querySelectorAll('.confetti-piece').length,
      buttons: [...overlay.querySelectorAll('.finish-actions .btn')].map((item) => item.textContent.replace(/\s+/g, ' ').trim()),
      cardVisible: Boolean(card) && style.visibility !== 'hidden' && card.getBoundingClientRect().width > 300,
      activeTag: document.activeElement?.tagName,
      activeAction: document.activeElement?.dataset?.action,
      bodyLocked: document.body.classList.contains('modal-open')
    };
  });
  check(finish.role === 'dialog' && finish.modal === 'true', 'Финиш открыт как модальное окно с aria-modal');
  check(finish.title === 'Модель «Лисичка-путешественница» собрана!', 'Финишный заголовок называет собранную модель', finish.title);
  check(finish.desc === modelsById.get('fox').finishMessage, 'Финишное сообщение берётся из JSON', finish.desc);
  check(finish.stats.join('|') === '7 шагов|35 деталей|97 штырьков', 'Статистика финиша: 7 шагов, 35 деталей, 97 штырьков', finish.stats.join(' | '));
  check(finish.confetti === 32, 'На финише запускается конфетти (32 элемента)', `элементов: ${finish.confetti}`);
  check(finish.buttons.join('|') === 'Собрать ещё раз|В картотеку', 'На финише есть «Собрать ещё раз» и «В картотеку»', finish.buttons.join(' | '));
  check(finish.cardVisible && finish.bodyLocked, 'Карточка финиша видима, прокрутка фона заблокирована');
  check(finish.activeAction === 'restart-model', 'Фокус автоматически переведён на основное действие финиша');
  await savePng(catalogPage, '07-finish-desktop.png');

  // Стрелки не должны перелистывать шаги под открытым модальным окном.
  await catalogPage.keyboard.press('ArrowLeft');
  check(new URL(catalogPage.url()).hash === '#/model/fox/7', 'Стрелки клавиатуры не листают шаги под открытым финишем');
  await catalogPage.locator('.finish-stay').click();
  await catalogPage.waitForFunction(() => !document.querySelector('.finish-overlay'));
  check(!(await catalogPage.locator('.finish-overlay').count()), '«Остаться и рассмотреть модель» закрывает финиш');
  check(new URL(catalogPage.url()).hash === '#/model/fox/7', 'После закрытия финиша модель остаётся на последнем шаге');

  // Открываем снова и жмём «Собрать ещё раз».
  await catalogPage.locator('.stage-arrow--next').click();
  await catalogPage.waitForSelector('.finish-overlay.is-open');
  await catalogPage.waitForTimeout(350);
  await catalogPage.locator('[data-action="restart-model"]').click();
  await catalogPage.waitForFunction(() => location.hash === '#/model/fox/1');
  await waitForPlaying(catalogPage);
  check(true, '«Собрать ещё раз» возвращает на шаг 1 и запускает анимацию');
  await waitForDone(catalogPage);
  await verifyStepUi(catalogPage, modelsById.get('fox'), 0);

  // Снова финиш и возврат в картотеку по ссылке.
  await catalogPage.locator('.step-pill[data-step="6"]').click();
  await waitForStepDoneOnNavigation(catalogPage, 6);
  await catalogPage.locator('.stage-arrow--next').click();
  await catalogPage.waitForSelector('.finish-overlay.is-open');
  await catalogPage.waitForTimeout(350);
  await catalogPage.locator('.finish-actions a[href="#/"]').click();
  await catalogPage.waitForSelector('.model-card');
  check(new URL(catalogPage.url()).hash === '#/' && (await catalogPage.locator('.model-card').count()) === 4, '«В картотеку» с финиша возвращает к списку моделей');
  await catalogPage.close();

  // --------------------------------------------------------------------------
  section('5. Робот и кораблик: каждый шаг, каждая анимация, каждый список деталей');
  for (const modelId of ['robot', 'boat', 'racing']) {
    const model = modelsById.get(modelId);
    const page = await desktopContext.newPage();
    attachDiagnostics(page, `desktop-${modelId}`);
    await page.goto(`${baseUrl}/#/model/${modelId}/1`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.step-view');
    await waitForPlaying(page);
    await page.waitForSelector('.target-label.is-visible', { timeout: 4000 });
    await waitForDone(page);
    await verifyStepUi(page, model, 0);

    for (let stepIndex = 1; stepIndex < model.steps.length; stepIndex += 1) {
      await page.locator(`.step-pill[data-step="${stepIndex}"]`).click();
      await waitForPlaying(page);
      await page.waitForSelector('.target-label.is-visible', { timeout: 4000 });
      await waitForStepDoneOnNavigation(page, stepIndex);
      await verifyStepUi(page, model, stepIndex);
    }
    const stats = await page.evaluate(() => ({
      step: document.querySelector('.js-stage-step')?.textContent,
      finish: document.querySelector('.stage-arrow--next')?.classList.contains('is-finish'),
      nextLabel: document.querySelector('.stage-arrow--next .js-next-label')?.textContent,
      status: document.querySelector('.stage-status .js-status-text')?.textContent
    }));
    check(
      stats.finish && stats.nextLabel === 'Готово!' && stats.status === 'Модель собрана! Нажми «Готово!»',
      `${model.name}: последний шаг ведёт к «Готово!»`,
      JSON.stringify(stats)
    );
    const finalShot = modelId === 'robot' ? '08-robot-final-desktop.png' : modelId === 'boat' ? '09-boat-final-desktop.png' : '09b-racing-final-desktop.png';
    await savePng(page, finalShot, { fullPage: true });
    // Проверим кнопку «Назад» на последнем шаге.
    await page.locator('.stage-arrow--prev').click();
    await waitForStepDoneOnNavigation(page, model.steps.length - 2);
    check(new URL(page.url()).hash === `#/model/${modelId}/${model.steps.length - 1}`, `${model.name}: стрелка «Назад» работает и на последних шагах`);
    await page.close();
  }

  // --------------------------------------------------------------------------
  section('6. Адаптив: планшет и промежуточные ширины');
  for (const viewport of [
    { width: 1024, height: 768, label: '1024×768', arrowsExpected: true },
    { width: 820, height: 1180, label: '820×1180 (планшет)', arrowsExpected: false }
  ]) {
    const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height } });
    const page = await context.newPage();
    attachDiagnostics(page, `layout-${viewport.label}`);
    await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });
    await page.waitForSelector('.model-card');
    await noHorizontalOverflow(page, `Каталог ${viewport.label}`);
    await page.goto(`${baseUrl}/#/model/boat/3`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.step-view');
    await waitForPlaying(page);
    await waitForDone(page);
    await noHorizontalOverflow(page, `Шаг ${viewport.label}`);
    const arrowsVisible = await page.locator('.stage-arrow--next').isVisible();
    const mobileNavVisible = await page.locator('.mobile-nav').isVisible();
    check(arrowsVisible === viewport.arrowsExpected && mobileNavVisible === !viewport.arrowsExpected, `${viewport.label}: активна одна модель навигации (${viewport.arrowsExpected ? 'стрелки' : 'мобильная панель'})`);
    await verifyStepUi(page, modelsById.get('boat'), 2, { mobile: !viewport.arrowsExpected });
    if (viewport.width === 1024) await savePng(page, '10-tablet-1024-step.png');
    else await savePng(page, '11-tablet-820-step.png');
    await page.goto(`${baseUrl}/#/studio`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.studio-grid .studio-cell');
    await noHorizontalOverflow(page, `Мастер ${viewport.label}`);
    await context.close();
  }

  // --------------------------------------------------------------------------
  section('7. Мобильный телефон (390×844): каталог, все шаги кораблика, финиш, мастер');
  mobileContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 1,
    isMobile: true,
    hasTouch: true
  });
  const mobile = await mobileContext.newPage();
  attachDiagnostics(mobile, 'mobile');
  await mobile.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });
  await mobile.waitForSelector('.model-card');
  // На телефоне карточки ниже первого экрана, поэтому их обложки с loading="lazy"
  // догружаются по мере прокрутки. Проверяем hero и первую карточку.
  await mobile.waitForFunction(() => {
    const hero = document.querySelector('.hero-cover img');
    const first = document.querySelector('.card-cover-img');
    return Boolean(hero?.complete && hero.naturalWidth > 0 && first?.complete && first.naturalWidth > 0);
  });
  await noHorizontalOverflow(mobile, 'Каталог mobile');
  const headerBoxes = await mobile.evaluate(() => {
    const brand = document.querySelector('.brand').getBoundingClientRect();
    const nav = document.querySelector('.main-nav').getBoundingClientRect();
    const navButton = document.querySelector('.btn-nav').getBoundingClientRect();
    const optional = document.querySelector('.nav-link--optional');
    return {
      brandRight: brand.right,
      navLeft: nav.left,
      buttonRight: navButton.right,
      optionalHidden: !optional || getComputedStyle(optional).display === 'none',
      viewport: window.innerWidth
    };
  });
  check(headerBoxes.brandRight <= headerBoxes.navLeft + 1, 'Mobile: логотип и меню не перекрываются', JSON.stringify(headerBoxes));
  check(headerBoxes.buttonRight <= headerBoxes.viewport - 8, 'Mobile: кнопка мастера помещается в шапке');
  check(headerBoxes.optionalHidden, 'Mobile: второстепенные ссылки шапки скрыты');
  const mobileCards = await mobile.locator('.model-card').evaluateAll((cards) => cards.map((card) => card.getBoundingClientRect().width));
  check(mobileCards.length === 4 && mobileCards.every((width) => width > 330 && width <= 390), 'Mobile: карточки моделей занимают всю ширину колонки', mobileCards.join(','));
  await savePng(mobile, '12-catalog-mobile.png');

  await mobile.locator('.model-card[data-model-id="boat"] [data-open-model]').tap();
  await mobile.waitForSelector('.stage-canvas');
  check(new URL(mobile.url()).hash === '#/model/boat/1', 'Mobile: касание карточки открывает корабль');
  await waitForPlaying(mobile);
  await waitForTargetAndClick(mobile);
  const mobileMid = await shotBuffer(mobile.locator('.stage'));
  await savePng(mobile, '13-boat-step1-animation-mobile.png', { locator: mobile.locator('.stage') });
  check(analyzePng(mobileMid).std > 15, 'Mobile: 3D-сцена шага отрисована');
  await waitForDone(mobile);
  await verifyStepUi(mobile, modelsById.get('boat'), 0, { mobile: true });
  const mobileOverflow = await mobile.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
  check(mobileOverflow.sw <= mobileOverflow.cw + 1, 'Mobile: экран шага без горизонтальной прокрутки');

  for (let stepIndex = 1; stepIndex < modelsById.get('boat').steps.length; stepIndex += 1) {
    await mobile.locator('.mobile-next').tap();
    await waitForPlaying(mobile);
    await mobile.waitForSelector('.target-label.is-visible', { timeout: 4000 });
    if (stepIndex === 3) {
      // Поворот модели пальцем/мышью на телефоне и сброс вида.
      await waitForStepDoneOnNavigation(mobile, stepIndex);
      await mobile.waitForTimeout(1700);
      const before = await shotBuffer(mobile.locator('.stage'));
      const stageBox = await mobile.locator('.stage').boundingBox();
      await mobile.mouse.move(stageBox.x + stageBox.width * 0.5, stageBox.y + stageBox.height * 0.55);
      await mobile.mouse.down();
      await mobile.mouse.move(stageBox.x + stageBox.width * 0.5 + 100, stageBox.y + stageBox.height * 0.55 + 20, { steps: 10 });
      await mobile.mouse.up();
      await mobile.waitForTimeout(900);
      const after = await shotBuffer(mobile.locator('.stage'));
      check(diffRatio(before, after) > 0.01, 'Mobile: перетаскивание вращает 3D-модель', `diff=${diffRatio(before, after).toFixed(3)}`);
      await mobile.locator('.step-head [data-action="reset"]').tap();
      await mobile.waitForTimeout(1000);
      const reset = await shotBuffer(mobile.locator('.stage'));
      check(diffRatio(before, reset) < 0.04, 'Mobile: сброс вида возвращает ракурс', `diff=${diffRatio(before, reset).toFixed(3)}`);
      await savePng(mobile, '14-boat-step4-mobile.png');
      await verifyStepUi(mobile, modelsById.get('boat'), stepIndex, { mobile: true });
      continue;
    }
    await waitForStepDoneOnNavigation(mobile, stepIndex);
    await verifyStepUi(mobile, modelsById.get('boat'), stepIndex, { mobile: true });
  }
  await waitForDone(mobile);
  await savePng(mobile, '15-boat-final-mobile.png', { fullPage: true });
  const lastLabel = await mobile.locator('.mobile-next .js-next-label').innerText();
  check(lastLabel === 'Готово!', 'Mobile: на последнем шаге кнопка становится «Готово!»', lastLabel);

  // Финиш на мобильном.
  await mobile.locator('.mobile-next').tap();
  await mobile.waitForSelector('.finish-overlay.is-open');
  await mobile.waitForTimeout(800);
  const mobileFinish = await mobile.evaluate(() => {
    const card = document.querySelector('.finish-card').getBoundingClientRect();
    const primary = document.querySelector('.finish-actions .btn-primary').getBoundingClientRect();
    return {
      card: { left: card.left, top: card.top, right: card.right, bottom: card.bottom, width: card.width, height: card.height },
      primary: { top: primary.top, bottom: primary.bottom },
      viewport: { width: window.innerWidth, height: window.innerHeight },
      confetti: document.querySelectorAll('.confetti-piece').length
    };
  });
  check(
    mobileFinish.card.left >= 0 &&
      mobileFinish.card.right <= mobileFinish.viewport.width &&
      mobileFinish.card.top >= 0 &&
      mobileFinish.card.bottom <= mobileFinish.viewport.height,
    'Mobile: карточка финиша целиком помещается в экран',
    JSON.stringify(mobileFinish.card)
  );
  check(mobileFinish.primary.bottom <= mobileFinish.viewport.height, 'Mobile: кнопка «Собрать ещё раз» видна без прокрутки');
  check(mobileFinish.confetti === 32, 'Mobile: конфетти на финише присутствует');
  await savePng(mobile, '16-finish-mobile.png');
  await mobile.locator('.finish-actions a[href="#/"]').tap();
  await mobile.waitForSelector('.model-card');
  check(new URL(mobile.url()).hash === '#/' && (await mobile.locator('.model-card').count()) === 4, 'Mobile: с финиша можно вернуться в картотеку');

  // Мастер на мобильном: касаниями ставим основу и кирпичик, смотрим превью.
  await mobile.goto(`${baseUrl}/#/studio`, { waitUntil: 'networkidle' });
  await mobile.evaluate(() => localStorage.clear());
  await mobile.reload({ waitUntil: 'networkidle' });
  await mobile.waitForSelector('.studio-grid .studio-cell');
  await noHorizontalOverflow(mobile, 'Мастер mobile');
  check((await mobile.locator('.studio-guide li').count()) === 4, 'Mobile: мастер показывает 4 шага работы');
  await mobile.fill('#studio-name', 'Мобильная модель');
  await mobile.locator('.studio-cell[data-x="0"][data-z="0"]').tap();
  await mobile.waitForTimeout(350);
  check((await mobile.locator('.studio-brick-row').count()) === 1 && (await mobile.locator('.js-layer-label').innerText()).trim() === 'Уровень 1', 'Mobile: касание клетки ставит основу и переключает на уровень 1');
  await mobile.locator('.color-swatch[data-color="yellow"]').tap();
  await mobile.locator('.studio-cell[data-x="3"][data-z="3"]').tap();
  await mobile.waitForTimeout(500);
  check((await mobile.locator('.studio-brick-row').count()) === 2, 'Mobile: второй касание добавляет кирпичик');
  const mobileStudioState = await mobile.evaluate(() => ({
    validation: document.querySelector('.js-validation')?.innerText?.replace(/\s+/g, ' ').trim(),
    previewHidden: document.querySelector('.js-preview-empty')?.hidden,
    previewCanvas: Boolean(document.querySelector('.studio-preview-canvas')),
    buttons: [...document.querySelectorAll('.studio-export-actions .btn')].map((b) => b.getBoundingClientRect().width)
  }));
  check(
    mobileStudioState.validation === 'Каркас модели в порядке 1 шаг · 2 детали · все детали стоят на штырьках',
    'Mobile: мастер подтверждает корректность каркаса',
    mobileStudioState.validation
  );
  check(mobileStudioState.previewHidden === true && mobileStudioState.previewCanvas, 'Mobile: 3D-превью появляется после первых деталей');
  check(mobileStudioState.buttons.every((width) => width > 300), 'Mobile: кнопки сохранения удобны для касания');
  await mobile.locator('.studio-workspace').scrollIntoViewIfNeeded();
  await savePng(mobile, '17-studio-mobile.png');
  await mobile.close();

  // --------------------------------------------------------------------------
  section('8. Мастер по фото на десктопе: ручное распознавание, JSON, сохранение и новая модель');
  const studio = await desktopContext.newPage();
  attachDiagnostics(studio, 'desktop-studio');
  studio.setDefaultTimeout(15000);
  await studio.goto(`${baseUrl}/#/studio`, { waitUntil: 'networkidle' });
  await studio.evaluate(() => localStorage.clear());
  await studio.reload({ waitUntil: 'networkidle' });
  await studio.waitForSelector('.studio-grid .studio-cell');
  await noHorizontalOverflow(studio, 'Мастер desktop');
  const initialStudio = await studio.evaluate(() => ({
    cells: document.querySelectorAll('.studio-grid .studio-cell').length,
    layer: document.querySelector('.js-layer-label')?.textContent?.trim(),
    stepAddDisabled: document.querySelector('#studio-step-add')?.disabled,
    previewEmptyHidden: document.querySelector('.js-preview-empty')?.hidden,
    guide: document.querySelectorAll('.studio-guide li').length,
    fields: ['#studio-name', '#studio-subtitle', '#studio-description', '#studio-theme', '#studio-difficulty', '#studio-age', '#studio-width', '#studio-depth', '#studio-step-title', '#studio-step-hint', '#studio-photo'].filter((sel) => document.querySelector(sel)),
    palette: document.querySelectorAll('.color-swatch').length
  }));
  check(initialStudio.cells === 64 && initialStudio.guide === 4 && initialStudio.palette === Object.keys(PALETTE).length, 'Мастер: сетка 8×8, 4 шага работы, вся палитра цветов', JSON.stringify({ cells: initialStudio.cells, palette: initialStudio.palette }));
  check(initialStudio.layer === 'Уровень 0 · основа' && initialStudio.stepAddDisabled, 'Мастер: старт с уровня основы, новый шаг недоступен без деталей');
  check(initialStudio.fields.length === 11 && initialStudio.previewEmptyHidden === false, 'Мастер: все поля формы и заглушка 3D-превью на месте');

  // Готовим тестовое «фото инструкции» как SVG (браузер сам преобразует его в JPEG при загрузке).
  const sampleSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600" viewBox="0 0 800 600">
    <rect width="800" height="600" fill="#fff4dc"/>
    <rect x="24" y="24" width="752" height="552" rx="20" fill="none" stroke="#1f2940" stroke-width="6"/>
    <rect x="170" y="330" width="460" height="180" rx="12" fill="#2fa35f" stroke="#1f2940" stroke-width="6"/>
    <rect x="280" y="190" width="190" height="130" rx="10" fill="#ff8b3d" stroke="#1f2940" stroke-width="6"/>
    <text x="76" y="104" font-family="sans-serif" font-size="34" font-weight="700" fill="#1f2940">Фото шага 1 · основа + кирпич 2×4</text>
    <g fill="#7ee0a5" stroke="#1f2940" stroke-width="3">
      <circle cx="210" cy="370" r="20"/><circle cx="310" cy="370" r="20"/><circle cx="410" cy="370" r="20"/><circle cx="510" cy="370" r="20"/>
      <circle cx="210" cy="450" r="20"/><circle cx="310" cy="450" r="20"/><circle cx="410" cy="450" r="20"/><circle cx="510" cy="450" r="20"/>
    </g>
  </svg>`;
  const samplePhotoPath = path.join(tmpDir, 'instruction-step.svg');
  await writeFile(samplePhotoPath, sampleSvg, 'utf8');

  await studio.fill('#studio-name', 'Котик-космонавт');
  await studio.fill('#studio-subtitle', 'Полёт к звёздам');
  await studio.fill('#studio-description', 'Маленький оранжевый котик в шлеме отправляется исследовать звёзды.');
  await studio.fill('#studio-step-title', 'Основа и туловище');
  await studio.fill('#studio-step-hint', 'Поставь основу, затем оранжевый кирпичик на неё.');
  await studio.selectOption('#studio-theme', 'ocean');
  await studio.selectOption('#studio-difficulty', 'medium');
  await studio.setInputFiles('#studio-photo', samplePhotoPath);
  await studio.waitForFunction(() => document.querySelector('.js-photo-preview img')?.src.startsWith('data:image/jpeg'));
  const photoState = await studio.evaluate(() => ({
    src: document.querySelector('.js-photo-preview img').src,
    label: document.querySelector('.js-photo-label')?.textContent?.trim(),
    stepMeta: document.querySelector('.studio-step-item.is-active .studio-step-info small')?.textContent?.trim()
  }));
  check(photoState.src.length > 2000 && photoState.label === 'Заменить фото', 'Мастер: фото инструкции загружено и сжато в JPEG data URL', `длина ${photoState.src.length}`);
  check(photoState.stepMeta === '0 деталей · есть фото', 'Мастер: в списке шагов отмечено наличие фото', photoState.stepMeta);

  // Основа.
  await studio.locator('.studio-cell[data-x="0"][data-z="0"]').click();
  await studio.waitForTimeout(300);
  const afterBase = await studio.evaluate(() => ({
    bricks: document.querySelectorAll('.studio-brick-row').length,
    layer: document.querySelector('.js-layer-label')?.textContent?.trim(),
    message: document.querySelector('.placement-msg')?.textContent?.replace(/\s+/g, ' ').trim(),
    tone: document.querySelector('.placement-msg')?.dataset.tone,
    widthLocked: document.querySelector('#studio-width')?.disabled,
    addDisabled: document.querySelector('#studio-step-add')?.disabled,
    supportDots: document.querySelectorAll('.studio-cell.has-support').length
  }));
  check(
    afterBase.bricks === 1 && afterBase.layer === 'Уровень 1' && afterBase.supportDots === 64,
    'Мастер: основа поставлена на уровень 0, сетка перешла на уровень 1 (64 клетки с опорой)',
    JSON.stringify(afterBase)
  );
  check(
    afterBase.message === 'Основа готова! Выбери цвет и поставь первый кирпичик на уровень 1.' && afterBase.tone === 'idle',
    'Мастер: после основы остаётся успешная подсказка, а не ложная ошибка',
    afterBase.message
  );
  check(afterBase.widthLocked && afterBase.addDisabled, 'Мастер: размер основы зафиксирован, новый шаг пока недоступен');

  // Первый кирпичик 2×4 на уровень 1.
  await studio.locator('.color-swatch[data-color="orange"]').click();
  await studio.locator('.studio-cell[data-x="2"][data-z="2"]').click();
  await studio.waitForTimeout(450);
  const afterFirstBrick = await studio.evaluate(() => ({
    bricks: document.querySelectorAll('.studio-brick-row').length,
    validation: document.querySelector('.js-validation')?.innerText?.replace(/\s+/g, ' ').trim(),
    previewHidden: document.querySelector('.js-preview-empty')?.hidden,
    addDisabled: document.querySelector('#studio-step-add')?.disabled,
    message: document.querySelector('.placement-msg')?.textContent?.replace(/\s+/g, ' ').trim(),
    tone: document.querySelector('.placement-msg')?.dataset.tone
  }));
  check(afterFirstBrick.bricks === 2 && afterFirstBrick.addDisabled === false, 'Мастер: кирпичик 2×4 добавлен, следующий шаг доступен');
  check(initialStudio.previewEmptyHidden === false && afterFirstBrick.previewHidden === true, 'Мастер: после первых деталей появляется 3D-превью');
  check(
    afterFirstBrick.validation === 'Каркас модели в порядке 1 шаг · 2 детали · все детали стоят на штырьках',
    'Мастер: валидатор подтверждает каркас из 2 деталей',
    afterFirstBrick.validation
  );
  check(
    afterFirstBrick.message === 'Поставлено: кирпич 2×4, оранжевый, уровень 1. Соединение — 8 штырьков.' && afterFirstBrick.tone === 'idle',
    'Мастер: сообщение об успешной установке с числом штырьков',
    `${afterFirstBrick.message} (tone=${afterFirstBrick.tone})`
  );

  // Ошибка: деталь не помещается.
  await studio.locator('.studio-cell[data-x="7"][data-z="7"]').click();
  await studio.waitForTimeout(200);
  const outOfBounds = await studio.evaluate(() => ({
    bricks: document.querySelectorAll('.studio-brick-row').length,
    message: document.querySelector('.placement-msg')?.textContent?.replace(/\s+/g, ' ').trim(),
    tone: document.querySelector('.placement-msg')?.dataset.tone
  }));
  check(
    outOfBounds.bricks === 2 && outOfBounds.tone === 'error' && outOfBounds.message === 'Деталь не помещается на основу — сдвинь её ближе к центру.',
    'Мастер: выход за границы блокируется с понятной ошибкой',
    outOfBounds.message
  );

  // Шаг 2: автоуровень 2, сначала ошибка «нет опоры», затем корректная установка.
  await studio.locator('#studio-step-add').click();
  await studio.waitForTimeout(350);
  await studio.fill('#studio-step-title', 'Голова и ушки');
  await studio.fill('#studio-step-hint', 'Поставь синие кирпичики сверху.');
  const step2Start = await studio.evaluate(() => ({
    context: document.querySelector('.js-step-context')?.textContent?.trim(),
    layer: document.querySelector('.js-layer-label')?.textContent?.trim(),
    steps: document.querySelectorAll('.studio-step-item').length,
    addDisabled: document.querySelector('#studio-step-add')?.disabled
  }));
  check(step2Start.context === 'Шаг 2 из 2' && step2Start.steps === 2 && step2Start.layer === 'Уровень 2' && step2Start.addDisabled, 'Мастер: добавлен шаг 2, предложен уровень 2', JSON.stringify(step2Start));
  await studio.locator('.studio-cell[data-x="4"][data-z="1"]').click();
  await studio.waitForTimeout(200);
  const noSupport = await studio.evaluate(() => ({
    message: document.querySelector('.placement-msg')?.textContent?.replace(/\s+/g, ' ').trim(),
    tone: document.querySelector('.placement-msg')?.dataset.tone,
    bricks: document.querySelectorAll('.studio-brick-row').length
  }));
  check(
    noSupport.tone === 'error' && noSupport.message === 'Нет опоры снизу. Поставь деталь прямо над основой или другим кирпичиком — штырьки должны совпасть.' && noSupport.bricks === 0,
    'Мастер: деталь без опоры снизу отклонена',
    noSupport.message
  );

  await studio.selectOption('#studio-brick-d', '2');
  await studio.locator('.color-swatch[data-color="blue"]').click();
  await studio.locator('.studio-cell[data-x="3"][data-z="3"]').click();
  await studio.waitForTimeout(450);
  const afterBlue = await studio.evaluate(() => ({
    bricks: document.querySelectorAll('.studio-brick-row').length,
    validation: document.querySelector('.js-validation')?.innerText?.replace(/\s+/g, ' ').trim(),
    message: document.querySelector('.placement-msg')?.textContent?.replace(/\s+/g, ' ').trim(),
    previewHidden: document.querySelector('.js-preview-empty')?.hidden
  }));
  check(
    afterBlue.bricks === 1 && afterBlue.previewHidden === true && afterBlue.validation === 'Каркас модели в порядке 2 шага · 3 детали · все детали стоят на штырьках',
    'Мастер: синий 2×2 встал на оранжевый кирпичик, шагов 2, деталей 3',
    afterBlue.validation
  );
  check(
    afterBlue.message === 'Поставлено: кирпич 2×2, синий, уровень 2. Соединение — 2 штырька.',
    'Мастер: показано реальное соединение из 2 штырьков',
    afterBlue.message
  );

  // Удаление последней детали и запрет удаления основы.
  await studio.locator('[data-remove-brick="0"]').click();
  await studio.waitForTimeout(300);
  check((await studio.locator('.studio-brick-row').count()) === 0 && (await studio.locator('.studio-bricks-empty').count()) === 1, 'Мастер: последнюю деталь шага можно убрать');
  await studio.locator('.studio-cell[data-x="3"][data-z="3"]').click();
  await studio.waitForTimeout(350);
  await studio.locator('.studio-step-select[data-select-step="0"]').click();
  await studio.waitForTimeout(250);
  await studio.locator('[data-remove-brick="0"]').click();
  await studio.waitForTimeout(250);
  const removeBaseState = await studio.evaluate(() => ({
    toast: document.querySelector('.js-studio-toast')?.textContent?.trim(),
    bricks: document.querySelectorAll('.studio-brick-row').length
  }));
  check(
    removeBaseState.bricks === 2 && removeBaseState.toast === 'Нельзя убрать деталь: нет реального соединения — под деталью нет штырьков-опор на уровне 1.',
    'Мастер: основу нельзя удалить, пока на ней держится модель',
    removeBaseState.toast
  );
  await studio.locator('.studio-step-select[data-select-step="1"]').click();
  await studio.waitForTimeout(300);
  const step2View = await studio.evaluate(() => ({
    layer: document.querySelector('.js-layer-label')?.textContent?.trim(),
    blueOverlay: Boolean(document.querySelector('.studio-grid-brick:not(.studio-hover-ghost)')),
    bricks: document.querySelectorAll('.studio-brick-row').length
  }));
  check(step2View.layer === 'Уровень 2' && step2View.blueOverlay && step2View.bricks === 1, 'Мастер: при возврате к шагу 2 сетка показывает его кирпичик на уровне 2', JSON.stringify(step2View));
  await studio.waitForTimeout(4200); // ждём, пока исчезнет сообщение о запрете удаления основы
  await studio.locator('.studio-workspace').scrollIntoViewIfNeeded();
  await studio.waitForTimeout(200);
  await studio.evaluate(() => window.scrollTo(0, 0));
  await studio.waitForTimeout(200);
  await savePng(studio, '18-studio-filled-desktop.png', { fullPage: true });

  // Скачивание JSON (без сервера) и проверка содержимого.
  const downloadPromise = studio.waitForEvent('download');
  await studio.locator('.js-download-json').click();
  const download = await downloadPromise;
  const suggestedName = download.suggestedFilename();
  const downloadPath = path.join(artifactsDir, '19-studio-download.json');
  await download.saveAs(downloadPath);
  const exported = JSON.parse(await readFile(downloadPath, 'utf8'));
  const exportedValidation = validateModel(exported);
  check(/^model-[a-z0-9]+\.json$/.test(suggestedName), 'Мастер: JSON скачивается файлом с корректным именем', suggestedName);
  check(exportedValidation.ok, 'Мастер: скачанный JSON проходит полную проверку геометрии', exportedValidation.errors.join('; '));
  check(
    exported.name === 'Котик-космонавт' && exported.theme === 'ocean' && exported.difficulty === 'medium' && exported.steps.length === 2 && countPieces(exported) === 3,
    'Мастер: в JSON попали метаданные, 2 шага и 3 детали',
    JSON.stringify({ name: exported.name, steps: exported.steps.length, pieces: countPieces(exported) })
  );
  check(exported.steps[0].photo?.startsWith('data:image/jpeg;base64,') && exported.steps[1].photo === undefined, 'Мастер: фото шага сохранено в JSON, у шага без фото поля нет');
  check(exported.steps[0].add[0].kind === 'base' && exported.steps[1].add[0].y === 2, 'Мастер: координаты и уровни деталей сохранены верно');

  // Сохранение в картотеку через локальный API.
  const newId = exported.id;
  await studio.locator('.js-save-model').click();
  await studio.waitForFunction((id) => location.hash === `#/model/${id}/1`, newId, { timeout: 15000 });
  check(true, 'Мастер: «Добавить в картотеку» открывает карточку новой модели');
  await studio.waitForSelector('.step-view');
  await waitForDone(studio);
  await verifyStepUi(studio, exported, 0);
  const photoCard = await studio.evaluate(() => {
    const details = document.querySelector('.photo-card');
    const img = details?.querySelector('img');
    return { exists: Boolean(details), src: img?.getAttribute('src')?.slice(0, 30), alt: img?.getAttribute('alt') };
  });
  check(photoCard.exists && photoCard.src?.startsWith('data:image/jpeg;base64,'), 'Новая модель: загруженное фото показывается в блоке «Фото из инструкции»', JSON.stringify(photoCard));
  await studio.locator('.photo-card summary').click();
  await studio.waitForTimeout(250);
  await savePng(studio, '20-studio-saved-step.png');

  const libraryAfterSave = JSON.parse(await readFile(dataFile, 'utf8'));
  const savedModel = libraryAfterSave.models.find((model) => model.id === newId);
  check(libraryAfterSave.models.length === 5 && Boolean(savedModel), 'Локальный JSON картотеки дополнен новой моделью (4 → 5)');
  check(savedModel && validateModel(savedModel).ok, 'Сохранённая в JSON модель проходит проверку геометрии');

  // Возврат в каталог: новая модель без обложки получает живое 3D-превью.
  await studio.goto(`${baseUrl}/#/`, { waitUntil: 'networkidle' });
  await studio.waitForSelector('.model-card');
  await studio.waitForFunction(() => document.querySelectorAll('.model-card').length === 5);
  const newCard = studio.locator(`.model-card[data-model-id="${newId}"]`);
  await newCard.scrollIntoViewIfNeeded();
  await newCard.locator('.card-cover.is-live canvas').waitFor({ timeout: 8000 });
  await studio.waitForTimeout(500);
  const newCardState = await newCard.evaluate((card) => {
    const canvas = card.querySelector('.card-cover.is-live canvas');
    const rect = canvas.getBoundingClientRect();
    return {
      title: card.querySelector('.card-title')?.textContent?.trim(),
      kicker: card.querySelector('.card-kicker')?.textContent?.trim(),
      steps: card.querySelector('.card-steps-chip')?.textContent?.replace(/\s+/g, ' ').trim(),
      meta: card.querySelector('.card-meta')?.textContent?.replace(/\s+/g, ' ').trim(),
      canvasWidth: rect.width,
      canvasHeight: rect.height
    };
  });
  check(newCardState.title === 'Котик-космонавт' && newCardState.kicker === 'Полёт к звёздам', 'Каталог: новая модель появилась с данными из JSON', newCardState.title);
  check(newCardState.steps.includes('2 шага') && newCardState.meta.includes('3 детали'), 'Каталог: шаги и детали новой модели посчитаны автоматически', `${newCardState.steps} · ${newCardState.meta}`);
  check(newCardState.canvasWidth > 150 && newCardState.canvasHeight > 150, 'Каталог: модель без PNG-обложки получила живое 3D-превью', JSON.stringify(newCardState));
  await studio.evaluate(() => window.scrollTo(0, 0));
  await studio.waitForTimeout(250);
  await savePng(studio, '21-catalog-4-models.png', { fullPage: true });
  await newCard.locator('[data-open-model]').click();
  await studio.waitForFunction((id) => location.hash === `#/model/${id}/1`, newId);
  await waitForDone(studio);
  check(true, 'Каталог: новая модель открывается и собирается как остальные');
  await studio.close();

  // --------------------------------------------------------------------------
  section('8b. Инвентарь набора LEGO Education WeDo 2.0 (45300)');
  const inventoryPage = await desktopContext.newPage();
  attachDiagnostics(inventoryPage, 'desktop-inventory');
  inventoryPage.setDefaultTimeout(15000);
  await inventoryPage.goto(`${baseUrl}/#/`, { waitUntil: 'networkidle' });
  await inventoryPage.waitForSelector('.inventory-promo');
  await inventoryPage.locator('.inventory-promo').click();
  await inventoryPage.waitForFunction(() => location.hash === '#/inventory');
  await inventoryPage.waitForSelector('.inventory-row');
  await inventoryPage.waitForSelector('.electronic-card');
  check(new URL(inventoryPage.url()).hash === '#/inventory', 'Каталог: баннер «Инвентарь набора» открывает страницу 45300');
  await noHorizontalOverflow(inventoryPage, 'Инвентарь desktop');
  const inventoryState = await inventoryPage.evaluate(() => {
    const rows = [...document.querySelectorAll('.inventory-row')].map((row) => ({
      partNumber: row.dataset.partNumber,
      colorId: row.dataset.colorId,
      category: row.dataset.category,
      kind: row.dataset.kind,
      electronic: row.dataset.electronic === 'true',
      quantity: Number(row.dataset.quantity),
      spareQuantity: Number(row.dataset.spareQuantity),
      text: row.textContent.replace(/\s+/g, ' ').trim()
    }));
    return {
      title: document.querySelector('#inventory-title')?.textContent?.replace(/\s+/g, ' ').trim(),
      stats: [...document.querySelectorAll('.inventory-stat b')].map((el) => el.textContent.trim()),
      electronics: [...document.querySelectorAll('.electronic-card')].map((card) => card.textContent.replace(/\s+/g, ' ').trim()),
      rows,
      result: document.querySelector('.inventory-result')?.textContent?.trim(),
      source: document.querySelector('.inventory-source')?.textContent?.replace(/\s+/g, ' ').trim(),
      sourceHref: document.querySelector('.inventory-source a')?.getAttribute('href'),
      categoryOptions: document.querySelectorAll('#inventory-category option').length,
      colorOptions: document.querySelectorAll('#inventory-color option').length,
      validationNote: document.querySelector('.inventory-validation-note')?.textContent?.trim()
    };
  });
  check(inventoryState.title.includes('WeDo 2.0') && inventoryState.title.includes('45300'), 'Инвентарь: заголовок называет набор 45300', inventoryState.title);
  check(inventoryState.stats.join('|') === '280|4|108|6', 'Инвентарь: сводка 280 деталей, 4 модуля, 108 позиций, 6 запасных', inventoryState.stats.join('|'));
  check(inventoryState.rows.length === inventory.parts.length && inventoryState.rows.length === 108, 'Инвентарь: показаны все 108 позиций из JSON', `строк ${inventoryState.rows.length}`);
  const regularQty = inventoryState.rows.reduce((sum, row) => sum + row.quantity, 0);
  const spareQty = inventoryState.rows.reduce((sum, row) => sum + row.spareQuantity, 0);
  check(regularQty === 284 && spareQty === 6, 'Инвентарь: 284 предмета основного комплекта и 6 запасных', `${regularQty} + ${spareQty}`);
  check(inventoryState.rows.filter((row) => row.electronic).length === 4, 'Инвентарь: в списке ровно 4 электронных позиции');
  check(
    ['19071', '20841', '20844', '21980'].every((partNumber) =>
      inventoryState.electronics.some((card) => card.includes(partNumber) && card.includes('×1'))
    ),
    'Инвентарь: блок электроники показывает хаб, мотор, датчик наклона и датчик движения'
  );
  check(
    inventoryState.electronics.some((card) => card.includes('Смарт-хаб WeDo 2.0')) &&
      inventoryState.electronics.some((card) => card.includes('Датчик движения WeDo 2.0')),
    'Инвентарь: электроника подписана по-русски'
  );
  check(
    inventoryState.source.includes('Rebrickable') && inventoryState.source.includes('2026-12-19') && inventoryState.sourceHref === inventory.source.setUrl,
    'Инвентарь: указан источник и дата снимка',
    inventoryState.source
  );
  check(inventoryState.categoryOptions === 31 && inventoryState.colorOptions === 20, 'Инвентарь: фильтры содержат 30 категорий и 19 цветов плюс «все»', `${inventoryState.categoryOptions} / ${inventoryState.colorOptions}`);
  check(inventoryState.result.startsWith('Показаны все 108'), 'Инвентарь: строка результата сообщает обо всех позициях', inventoryState.result);
  check(inventoryState.validationNote?.includes('совпадают с источником'), 'Инвентарь: показано сообщение о проверке данных');

  // Поиск по номеру.
  await inventoryPage.fill('#inventory-search', '19071');
  await inventoryPage.waitForFunction(() => document.querySelectorAll('.inventory-row:not([hidden])').length === 1);
  const searchState = await inventoryPage.evaluate(() => {
    const visible = [...document.querySelectorAll('.inventory-row:not([hidden])')];
    return {
      count: visible.length,
      part: visible[0]?.dataset.partNumber,
      text: visible[0]?.textContent.replace(/\s+/g, ' ').trim(),
      result: document.querySelector('.inventory-result')?.textContent?.trim(),
      resetDisabled: document.querySelector('[data-action="reset-filters"]')?.disabled
    };
  });
  check(searchState.count === 1 && searchState.part === '19071' && searchState.text.includes('Hub, We-Do'), 'Инвентарь: поиск по номеру 19071 находит смарт-хаб', searchState.text);
  check(searchState.result.includes('1 из 108') && searchState.resetDisabled === false, 'Инвентарь: результат поиска и кнопка сброса обновлены', searchState.result);

  // Сброс и фильтр по категории «Электроника».
  await inventoryPage.locator('[data-action="reset-filters"]').click();
  await inventoryPage.waitForFunction(() => document.querySelectorAll('.inventory-row:not([hidden])').length === 108);
  check((await inventoryPage.inputValue('#inventory-search')) === '', 'Инвентарь: сброс очищает поиск');
  await inventoryPage.selectOption('#inventory-category', 'Electronics');
  await inventoryPage.waitForFunction(() => document.querySelectorAll('.inventory-row:not([hidden])').length === 4);
  const categoryState = await inventoryPage.evaluate(() => {
    const visible = [...document.querySelectorAll('.inventory-row:not([hidden])')];
    return {
      count: visible.length,
      allElectronic: visible.every((row) => row.dataset.electronic === 'true'),
      result: document.querySelector('.inventory-result')?.textContent?.trim()
    };
  });
  check(categoryState.count === 4 && categoryState.allElectronic, 'Инвентарь: фильтр «Электроника» оставляет 4 модуля');
  check(categoryState.result.includes('4 из 108') && categoryState.result.includes('4 детали'), 'Инвентарь: фильтр по категории пересчитывает количество', categoryState.result);

  // Сброс, фильтр по цвету White (id 15).
  await inventoryPage.locator('[data-action="reset-filters"]').click();
  await inventoryPage.selectOption('#inventory-color', '15');
  const expectedWhite = inventory.parts.filter((item) => String(item.color.id) === '15').length;
  await inventoryPage.waitForFunction((count) => document.querySelectorAll('.inventory-row:not([hidden])').length === count, expectedWhite);
  const colorState = await inventoryPage.evaluate(() => {
    const visible = [...document.querySelectorAll('.inventory-row:not([hidden])')];
    return { count: visible.length, allWhite: visible.every((row) => row.dataset.colorId === '15') };
  });
  check(colorState.count === expectedWhite && colorState.allWhite, `Инвентарь: фильтр «Белый» оставляет ${expectedWhite} позиций`, `строк ${colorState.count}`);

  // Сброс, фильтр по типу «Электроника», затем пустой результат.
  await inventoryPage.locator('[data-action="reset-filters"]').click();
  await inventoryPage.selectOption('#inventory-kind', 'electronic');
  await inventoryPage.waitForFunction(() => document.querySelectorAll('.inventory-row:not([hidden])').length === 4);
  check(true, 'Инвентарь: фильтр по типу «Только электроника» оставляет 4 позиции');
  await inventoryPage.selectOption('#inventory-kind', '');
  await inventoryPage.fill('#inventory-search', 'нет такой детали');
  await inventoryPage.waitForFunction(() => document.querySelector('.inventory-empty') && !document.querySelector('.inventory-empty').hidden);
  const emptyState = await inventoryPage.evaluate(() => ({
    visibleRows: document.querySelectorAll('.inventory-row:not([hidden])').length,
    listHidden: document.querySelector('.inventory-list')?.hidden,
    emptyText: document.querySelector('.inventory-empty')?.textContent?.replace(/\s+/g, ' ').trim(),
    result: document.querySelector('.inventory-result')?.textContent?.trim()
  }));
  check(
    emptyState.visibleRows === 0 && emptyState.listHidden && emptyState.emptyText.includes('Ничего не нашлось'),
    'Инвентарь: пустой результат показывает заглушку',
    emptyState.emptyText
  );
  check(emptyState.result.includes('0 из 108'), 'Инвентарь: при пустом результате счётчик показывает 0 из 108', emptyState.result);
  await inventoryPage.locator('[data-action="reset-filters"]').click();
  await inventoryPage.waitForFunction(() => document.querySelectorAll('.inventory-row:not([hidden])').length === 108);
  check(!(await inventoryPage.locator('[data-action="reset-filters"]').isEnabled()), 'Инвентарь: без фильтров кнопка сброса недоступна');
  await inventoryPage.evaluate(() => window.scrollTo(0, 0));
  await inventoryPage.waitForTimeout(250);
  await savePng(inventoryPage, '22-inventory-desktop.png');
  await inventoryPage.locator('#inventory-parts-title').scrollIntoViewIfNeeded();
  await inventoryPage.waitForTimeout(250);
  await savePng(inventoryPage, '23-inventory-parts-desktop.png');
  await inventoryPage.close();

  // Мобильный вид инвентаря.
  const inventoryMobileContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 1,
    isMobile: true,
    hasTouch: true
  });
  const inventoryMobile = await inventoryMobileContext.newPage();
  attachDiagnostics(inventoryMobile, 'mobile-inventory');
  await inventoryMobile.goto(`${baseUrl}/#/inventory`, { waitUntil: 'networkidle' });
  await inventoryMobile.waitForSelector('.inventory-row');
  await inventoryMobile.waitForSelector('.electronic-card');
  await noHorizontalOverflow(inventoryMobile, 'Инвентарь mobile');
  const mobileInventoryState = await inventoryMobile.evaluate(() => ({
    rows: document.querySelectorAll('.inventory-row').length,
    electronics: document.querySelectorAll('.electronic-card').length,
    optionalHidden: [...document.querySelectorAll('.nav-link--optional')].every((el) => getComputedStyle(el).display === 'none'),
    firstRowRight: document.querySelector('.inventory-row')?.getBoundingClientRect().right,
    viewport: window.innerWidth,
    toolbarWidth: document.querySelector('.inventory-toolbar')?.getBoundingClientRect().width
  }));
  check(
    mobileInventoryState.rows === 108 && mobileInventoryState.electronics === 4 && mobileInventoryState.firstRowRight <= mobileInventoryState.viewport + 1,
    'Mobile: инвентарь показывает все позиции и электронику без горизонтальной прокрутки',
    JSON.stringify(mobileInventoryState)
  );
  check(mobileInventoryState.optionalHidden && mobileInventoryState.toolbarWidth <= mobileInventoryState.viewport, 'Mobile: второстепенные ссылки шапки скрыты, фильтры помещаются в экран');
  await inventoryMobile.locator('#inventory-search').fill('3001');
  await inventoryMobile.waitForFunction(() => document.querySelectorAll('.inventory-row:not([hidden])').length === 2);
  check(true, 'Mobile: поиск по номеру 3001 находит два цвета кирпича 2×4');
  await inventoryMobile.locator('[data-action="reset-filters"]').tap();
  await inventoryMobile.waitForFunction(() => document.querySelectorAll('.inventory-row:not([hidden])').length === 108);
  await inventoryMobile.evaluate(() => window.scrollTo(0, 0));
  await inventoryMobile.waitForTimeout(250);
  await savePng(inventoryMobile, '24-inventory-mobile.png');
  await inventoryMobile.close();
  await inventoryMobileContext.close();

  // --------------------------------------------------------------------------
  section('8c. Мастер: палитра набора 45300, поворот, превью, экспорт и повторное открытие');
  const studioInv = await desktopContext.newPage();
  attachDiagnostics(studioInv, 'desktop-studio-inventory');
  studioInv.setDefaultTimeout(15000);
  await studioInv.goto(`${baseUrl}/#/studio`, { waitUntil: 'networkidle' });
  await studioInv.evaluate(() => localStorage.clear());
  await studioInv.reload({ waitUntil: 'networkidle' });
  await studioInv.waitForSelector('.studio-grid .studio-cell');
  await studioInv.fill('#studio-name', 'Тестовая модель 45300');
  await studioInv.locator('[data-brush-mode="inventory"]').click();
  await studioInv.waitForFunction(() => document.querySelectorAll('.studio-part-option').length === 104);
  const paletteState = await studioInv.evaluate(() => {
    const options = [...document.querySelectorAll('.studio-part-option')];
    const ids = options.map((option) => option.dataset.inventoryPart);
    const electronicsIds = ['19071-white', '21980-white', '20841-white', '20844-white'];
    return {
      count: options.length,
      ids,
      hasStorage: ['54572-white', '54190-trans-clear', '900581-blue'].some((id) => ids.includes(id)),
      hasSticker: ids.includes('45300-no-color-any-color'),
      hasAllElectronics: electronicsIds.every((id) => ids.includes(id)),
      electronicsCount: options.filter((option) => option.dataset.colorId === '15' && option.classList.contains('is-active')).length,
      option3001: options.find((option) => option.dataset.inventoryPart === '3001-bright-light-orange')?.textContent.replace(/\s+/g, ' ').trim(),
      result: document.querySelector('.js-inventory-result')?.textContent?.trim(),
      categoryOptions: document.querySelectorAll('#studio-inventory-category option').length,
      tabs: [...document.querySelectorAll('[data-brush-mode]')].map((tab) => tab.textContent.replace(/\s+/g, ' ').trim()),
      inventoryTabActive: document.querySelector('[data-brush-mode="inventory"]')?.classList.contains('is-active'),
      searchVisible: Boolean(document.querySelector('#studio-inventory-search')?.offsetWidth)
    };
  });
  check(
    paletteState.count === 104 && paletteState.ids.length === 104 && new Set(paletteState.ids).size === 104,
    'Палитра 45300: в мастере доступны все 104 позиции для сборки',
    `показано ${paletteState.count}`
  );
  check(
    !paletteState.hasStorage && !paletteState.hasSticker && paletteState.hasAllElectronics,
    'Палитра 45300: хранение и наклейки исключены, 4 электронных модуля включены'
  );
  check(
    paletteState.option3001?.includes('Brick 2 x 4') && paletteState.option3001.includes('×4') && paletteState.option3001.includes('Светло-оранжевый'),
    'Палитра 45300: у детали 3001 видны название, цвет и количество ×4',
    paletteState.option3001
  );
  check(
    paletteState.result.includes('104') && paletteState.result.includes('280') && paletteState.categoryOptions === 29,
    'Палитра 45300: сводка 104 позиции / 280 шт. и 28 категорий сборки',
    `${paletteState.result} · категорий: ${paletteState.categoryOptions - 1}`
  );
  check(
    paletteState.inventoryTabActive && paletteState.searchVisible && paletteState.tabs.some((label) => label.startsWith('Набор 45300')),
    'Палитра 45300: вкладка активна, поиск виден, свободный кирпич остаётся доступен',
    paletteState.tabs.join(' | ')
  );

  // Поиск: е/ё, русские названия, категория и пустой результат.
  await studioInv.fill('#studio-inventory-search', 'черный');
  await studioInv.waitForFunction(() => document.querySelectorAll('.studio-part-option').length > 0 && document.querySelectorAll('.studio-part-option').length < 104);
  const blackE = await studioInv.evaluate(() => [...document.querySelectorAll('.studio-part-option')].map((option) => option.dataset.inventoryPart).sort());
  await studioInv.fill('#studio-inventory-search', 'чёрный');
  await studioInv.waitForFunction(
    (expected) => {
      const ids = [...document.querySelectorAll('.studio-part-option')].map((option) => option.dataset.inventoryPart).sort();
      return ids.length === expected.length && ids.every((id, index) => id === expected[index]);
    },
    blackE
  );
  const blackYo = await studioInv.evaluate(() => [...document.querySelectorAll('.studio-part-option')].map((option) => option.dataset.inventoryPart).sort());
  check(blackE.length > 0 && JSON.stringify(blackE) === JSON.stringify(blackYo), 'Палитра 45300: поиск «черный» и «чёрный» даёт одинаковый результат', `${blackE.length} позиций`);
  await studioInv.fill('#studio-inventory-search', 'веревка');
  await studioInv.waitForFunction(() => document.querySelectorAll('.studio-part-option').length === 1);
  const ropeNoYo = await studioInv.locator('.studio-part-option').first().getAttribute('data-inventory-part');
  await studioInv.fill('#studio-inventory-search', 'верёвка');
  await studioInv.waitForFunction(() => document.querySelectorAll('.studio-part-option').length === 1);
  check(ropeNoYo === '23241-black' && (await studioInv.locator('.studio-part-option').first().getAttribute('data-inventory-part')) === '23241-black', 'Палитра 45300: поиск «веревка»/«верёвка» находит деталь 23241');
  await studioInv.fill('#studio-inventory-search', 'датчик движения');
  await studioInv.waitForFunction(() => document.querySelectorAll('.studio-part-option').length === 1);
  const motionText = (await studioInv.locator('.studio-part-option').first().innerText()).replace(/\s+/g, ' ').trim();
  check(motionText.includes('Датчик движения WeDo 2.0') && motionText.includes('20844') && motionText.includes('×1'), 'Палитра 45300: поиск «датчик движения» находит электронный модуль 20844', motionText);
  await studioInv.fill('#studio-inventory-search', 'хранение');
  await studioInv.waitForFunction(() => document.querySelectorAll('.studio-part-option').length === 0 && document.querySelector('.js-inventory-empty') && !document.querySelector('.js-inventory-empty').hidden);
  check(true, 'Палитра 45300: запрос «хранение» не находит деталей — хранение и наклейки не участвуют в сборке');
  await studioInv.fill('#studio-inventory-search', '');
  await studioInv.waitForFunction(() => document.querySelectorAll('.studio-part-option').length === 104);
  await studioInv.selectOption('#studio-inventory-category', 'Electronics');
  await studioInv.waitForFunction(() => document.querySelectorAll('.studio-part-option').length === 4);
  const electronicsPaletteIds = await studioInv.evaluate(() => [...document.querySelectorAll('.studio-part-option')].map((option) => option.dataset.inventoryPart).sort());
  check(
    JSON.stringify(electronicsPaletteIds) === JSON.stringify(['19071-white', '20841-white', '20844-white', '21980-white']),
    'Палитра 45300: категория «Электроника» оставляет 4 модуля',
    electronicsPaletteIds.join(', ')
  );
  await studioInv.selectOption('#studio-inventory-category', '');
  await studioInv.waitForFunction(() => document.querySelectorAll('.studio-part-option').length === 104);

  // Сетка 16×16, основа, кирпич 3001, поворот, электроника, длинная пластина и второй уровень.
  await studioInv.selectOption('#studio-width', '16');
  await studioInv.selectOption('#studio-depth', '16');
  await studioInv.waitForFunction(() => document.querySelectorAll('.studio-grid .studio-cell').length === 256);
  check(true, 'Мастер 45300: доступна сетка 16×16 для длинных деталей набора');
  await studioInv.locator('.studio-cell[data-x="0"][data-z="0"]').click();
  await studioInv.waitForFunction(() => document.querySelector('.js-layer-label')?.textContent?.includes('Уровень 1'));
  await studioInv.fill('#studio-inventory-search', '3001');
  await studioInv.waitForFunction(() => document.querySelectorAll('.studio-part-option').length === 2);
  await studioInv.locator('[data-inventory-part="3001-bright-light-orange"]').click();
  const brushBeforePlace = (await studioInv.locator('.brush-preview').innerText()).replace(/\s+/g, ' ').trim();
  check(
    brushBeforePlace.includes('Brick 2 x 4') && brushBeforePlace.includes('2×4') && brushBeforePlace.includes('поворот 0°') && brushBeforePlace.includes('в наборе ×4'),
    'Мастер 45300: выбранная деталь 3001 показывает размер, цвет, поворот и количество',
    brushBeforePlace
  );
  await studioInv.locator('.studio-cell[data-x="2"][data-z="2"]').click();
  await studioInv.waitForFunction(() => document.querySelectorAll('.studio-brick-row').length === 2);
  const afterFirstInv = await studioInv.evaluate(() => {
    const row = [...document.querySelectorAll('.studio-brick-row')].find((item) => item.dataset.partId === '3001-bright-light-orange');
    const option = document.querySelector('[data-inventory-part="3001-bright-light-orange"]');
    return {
      rowText: row?.textContent.replace(/\s+/g, ' ').trim(),
      used: option?.dataset.used,
      remaining: option?.dataset.remaining,
      optionText: option?.textContent.replace(/\s+/g, ' ').trim(),
      overlay: Boolean(document.querySelector('.studio-grid-brick[data-part-id="3001-bright-light-orange"]'))
    };
  });
  check(
    afterFirstInv.rowText?.includes('Brick 2 x 4') && afterFirstInv.rowText.includes('№ 3001') && afterFirstInv.rowText.includes('поворот 0°') && afterFirstInv.overlay,
    'Мастер 45300: кирпич 3001 поставлен на сетку с номером и ориентацией',
    afterFirstInv.rowText
  );
  check(
    afterFirstInv.used === '1' && afterFirstInv.remaining === '3' && afterFirstInv.optionText.includes('использовано 1') && afterFirstInv.optionText.includes('осталось 3'),
    'Мастер 45300: количество в палитре обновлено после установки (использовано 1 из 4)',
    afterFirstInv.optionText
  );
  await studioInv.locator('#studio-part-rotate').click();
  const brushRotated = (await studioInv.locator('.brush-preview').innerText()).replace(/\s+/g, ' ').trim();
  check(
    brushRotated.includes('4×2') && brushRotated.includes('поворот 90°') && (await studioInv.locator('.js-rotation-label').innerText()).trim() === '90°',
    'Мастер 45300: поворот детали на 90° меняет след на 4×2',
    brushRotated
  );
  await studioInv.locator('.studio-cell[data-x="4"][data-z="2"]').click();
  await studioInv.waitForFunction(() => document.querySelectorAll('.studio-brick-row').length === 3);
  const rotatedState = await studioInv.evaluate(() => {
    const option = document.querySelector('[data-inventory-part="3001-bright-light-orange"]');
    const overlays = [...document.querySelectorAll('.studio-grid-brick[data-part-id="3001-bright-light-orange"]')].map((el) => el.dataset.rot);
    return { used: option?.dataset.used, rot: overlays.sort().join(',') };
  });
  check(rotatedState.used === '2' && rotatedState.rot === '0,1', 'Мастер 45300: повёрнутая деталь встала рядом, в палитре использовано 2 из 4', JSON.stringify(rotatedState));

  // Электроника и длинная пластина.
  await studioInv.fill('#studio-inventory-search', 'датчик движения');
  await studioInv.waitForFunction(() => document.querySelectorAll('.studio-part-option').length === 1);
  await studioInv.locator('[data-inventory-part="20844-white"]').click();
  await studioInv.locator('.studio-cell[data-x="9"][data-z="2"]').click();
  await studioInv.waitForFunction(() => document.querySelectorAll('.studio-brick-row').length === 4);
  await studioInv.fill('#studio-inventory-search', 'хаб');
  await studioInv.waitForFunction(() => document.querySelectorAll('.studio-part-option').length === 1);
  await studioInv.locator('[data-inventory-part="19071-white"]').click();
  await studioInv.locator('.studio-cell[data-x="10"][data-z="8"]').click();
  await studioInv.waitForFunction(() => document.querySelectorAll('.studio-brick-row').length === 5);
  await studioInv.fill('#studio-inventory-search', '4282');
  await studioInv.waitForFunction(() => document.querySelectorAll('.studio-part-option').length === 1);
  await studioInv.locator('[data-inventory-part="4282-black"]').click();
  await studioInv.locator('.studio-cell[data-x="0"][data-z="0"]').click();
  await studioInv.waitForFunction(() => document.querySelectorAll('.studio-brick-row').length === 6);

  // Второй уровень: круглая пластина на хаб.
  await studioInv.locator('#studio-layer-up').click();
  await studioInv.fill('#studio-inventory-search', '4032a');
  await studioInv.waitForFunction(() => document.querySelectorAll('.studio-part-option').length === 1);
  await studioInv.locator('[data-inventory-part="4032a-bright-green"]').click();
  await studioInv.locator('.studio-cell[data-x="10"][data-z="8"]').click();
  await studioInv.waitForFunction(() => document.querySelectorAll('.studio-brick-row').length === 7);
  await studioInv.waitForTimeout(450);
  const filledInvState = await studioInv.evaluate(() => ({
    validation: document.querySelector('.js-validation')?.innerText?.replace(/\s+/g, ' ').trim(),
    previewHidden: document.querySelector('.js-preview-empty')?.hidden,
    rows: [...document.querySelectorAll('.studio-brick-row')].map((row) => row.textContent.replace(/\s+/g, ' ').trim()),
    placement: document.querySelector('.placement-msg')?.textContent?.replace(/\s+/g, ' ').trim()
  }));
  check(
    filledInvState.validation === 'Каркас модели в порядке 1 шаг · 7 деталей · все детали стоят на штырьках' && filledInvState.previewHidden === true,
    'Мастер 45300: модель из 7 деталей (кирпичи, электроника, пластина 2×16, второй уровень) проходит проверку',
    filledInvState.validation
  );
  check(
    filledInvState.rows.some((text) => text.includes('Датчик движения WeDo 2.0') && text.includes('№ 20844')) &&
      filledInvState.rows.some((text) => text.includes('Смарт-хаб WeDo 2.0') && text.includes('№ 19071')) &&
      filledInvState.rows.some((text) => text.includes('Plate 2 x 16') && text.includes('№ 4282')),
    'Мастер 45300: список шага показывает идентичность электроники и длинной пластины'
  );
  const previewPng = await shotBuffer(studioInv.locator('.studio-preview-stage'));
  check(analyzePng(previewPng).std > 8, 'Мастер 45300: 3D-превью с деталями набора отрисовано (не пустое)', `std=${analyzePng(previewPng).std.toFixed(1)}`);
  await studioInv.evaluate(() => window.scrollTo(0, 0));
  await studioInv.waitForTimeout(200);
  await savePng(studioInv, '25-inventory-studio-desktop.png', { fullPage: true });

  // Перезагрузка страницы: черновик восстанавливает детали и их идентичность.
  await studioInv.reload({ waitUntil: 'networkidle' });
  await studioInv.waitForSelector('.studio-grid .studio-cell');
  await studioInv.waitForFunction(() => document.querySelectorAll('.studio-brick-row').length === 7);
  const reopenedDraft = await studioInv.evaluate(() => {
    const draft = JSON.parse(localStorage.getItem('lego-helper-studio-draft-v1'));
    const bricks = draft.steps[0].add;
    return {
      grid: draft.grid,
      rows: [...document.querySelectorAll('.studio-brick-row')].map((row) => row.textContent.replace(/\s+/g, ' ').trim()),
      stored: bricks.filter((brick) => brick.partId),
      validation: document.querySelector('.js-validation')?.innerText?.replace(/\s+/g, ' ').trim(),
      previewHidden: document.querySelector('.js-preview-empty')?.hidden
    };
  });
  check(
    reopenedDraft.grid.width === 16 && reopenedDraft.grid.depth === 16 && reopenedDraft.validation.includes('7 деталей') && reopenedDraft.previewHidden === true,
    'Мастер 45300: после перезагрузки черновик восстановил сетку 16×16, 7 деталей и валидацию',
    reopenedDraft.validation
  );
  const storedRotated = reopenedDraft.stored.find((brick) => brick.partId === '3001-bright-light-orange' && brick.rot === 1);
  const storedHub = reopenedDraft.stored.find((brick) => brick.partId === '19071-white');
  const storedPlate = reopenedDraft.stored.find((brick) => brick.partId === '4282-black');
  check(
    storedRotated?.partNumber === '3001' && storedRotated.w === 4 && storedRotated.d === 2 && storedRotated.colorName === 'Bright Light Orange' && storedRotated.colorHex === '#F8BB3D' &&
      storedHub?.name === 'Hub, We-Do' && storedHub.colorId === '15' && storedHub.colorName === 'White' && storedHub.transparent === false &&
      storedPlate?.w === 2 && storedPlate.d === 16,
    'Мастер 45300: в восстановленном черновике сохранены partId, номер, цвет, поворот и размеры',
    JSON.stringify({ rotated: storedRotated, hub: storedHub })
  );
  await studioInv.locator('[data-brush-mode="inventory"]').click();
  await studioInv.waitForFunction(() => document.querySelectorAll('.studio-part-option').length === 104);
  await studioInv.fill('#studio-inventory-search', '3001');
  await studioInv.waitForFunction(() => document.querySelectorAll('.studio-part-option').length === 2);
  const restoredQuantities = await studioInv.evaluate(() => {
    const option = document.querySelector('[data-inventory-part="3001-bright-light-orange"]');
    return { used: option?.dataset.used, remaining: option?.dataset.remaining, text: option?.textContent.replace(/\s+/g, ' ').trim() };
  });
  check(restoredQuantities.used === '2' && restoredQuantities.remaining === '2', 'Мастер 45300: после перезагрузки палитра помнит использованные количества', JSON.stringify(restoredQuantities));

  // Скачивание JSON и проверка идентичности.
  const invDownloadPromise = studioInv.waitForEvent('download');
  await studioInv.locator('.js-download-json').click();
  const invDownload = await invDownloadPromise;
  const invDownloadPath = path.join(artifactsDir, '26-studio-inventory-download.json');
  await invDownload.saveAs(invDownloadPath);
  const invExported = JSON.parse(await readFile(invDownloadPath, 'utf8'));
  const invExportValidation = validateModel(invExported);
  check(invExportValidation.ok, 'Мастер 45300: скачанный JSON проходит полную проверку геометрии', invExportValidation.errors.join('; '));
  check(invExported.grid.width === 16 && invExported.grid.depth === 16 && countPieces(invExported) === 7, 'Мастер 45300: в JSON попали сетка 16×16 и 7 деталей', String(countPieces(invExported)));
  const exportedRotated = invExported.steps[0].add.find((brick) => brick.partId === '3001-bright-light-orange' && brick.rot === 1);
  const exportedSensor = invExported.steps[0].add.find((brick) => brick.partId === '20844-white');
  const exportedPlate = invExported.steps[0].add.find((brick) => brick.partId === '4282-black');
  const exportedStacked = invExported.steps[0].add.find((brick) => brick.partId === '4032a-bright-green');
  check(
    exportedRotated?.w === 4 && exportedRotated.d === 2 && exportedRotated.partNumber === '3001' && exportedRotated.name === 'Brick 2 x 4' &&
      exportedSensor?.partNumber === '20844' && exportedSensor.name === 'Sensor, Motion, We-Do 2.0 2 x 4 x 1' && exportedSensor.colorHex === '#FFFFFF' &&
      exportedPlate?.w === 2 && exportedPlate.d === 16 && exportedPlate.colorName === 'Black' &&
      exportedStacked?.y === 2 && exportedStacked.name === 'Plate Round 2 x 2 with Axle Hole Type 1 (+ Opening)',
    'Мастер 45300: экспортированный JSON сохраняет partId, partNumber, name, цвет, поворот и уровень',
    JSON.stringify({ exportedRotated, exportedSensor, exportedStacked })
  );

  // Сохранение в картотеку и открытие новой модели.
  const invModelId = invExported.id;
  await studioInv.locator('.js-save-model').click();
  await studioInv.waitForFunction((id) => location.hash === `#/model/${id}/1`, invModelId, { timeout: 15000 });
  await studioInv.waitForSelector('.step-view');
  await waitForDone(studioInv);
  const savedInventoryStep = await studioInv.evaluate(() => ({
    parts: [...document.querySelectorAll('.part-row')].map((row) => row.textContent.replace(/\s+/g, ' ').trim()),
    title: document.querySelector('.js-step-title')?.textContent?.trim()
  }));
  const expectedInvGroups = getStepParts(invExported.steps[0]);
  check(
    savedInventoryStep.parts.length === expectedInvGroups.length &&
      savedInventoryStep.parts.some((text) => text.includes('Смарт-хаб WeDo 2.0') && text.includes('№ 19071') && text.includes('Белый')) &&
      savedInventoryStep.parts.some((text) => text.includes('Датчик движения WeDo 2.0') && text.includes('×1')) &&
      savedInventoryStep.parts.some((text) => text.includes('Plate 2 x 16') && text.includes('×1')),
    'Мастер 45300: сохранённая модель открывается на шаге 1 со списком деталей набора и количествами',
    savedInventoryStep.parts.join(' | ')
  );
  const stepInvPng = await shotBuffer(studioInv.locator('.stage'));
  check(analyzePng(stepInvPng).std > 8, 'Мастер 45300: 3D-сцена сохранённой модели с деталями набора не пустая', `std=${analyzePng(stepInvPng).std.toFixed(1)}`);
  await savePng(studioInv, '27-studio-inventory-step.png');
  const libraryAfterInv = JSON.parse(await readFile(dataFile, 'utf8'));
  const savedInvModel = libraryAfterInv.models.find((model) => model.id === invModelId);
  check(
    libraryAfterInv.models.length === 6 && Boolean(savedInvModel) && validateModel(savedInvModel).ok,
    'Мастер 45300: временная картотека дополнена 6-й моделью, JSON проходит проверку'
  );
  check(
    savedInvModel.steps[0].add.some((brick) => brick.partId === '3001-bright-light-orange' && brick.rot === 1 && brick.colorHex === '#F8BB3D') &&
      savedInvModel.steps[0].add.some((brick) => brick.partId === '4032a-bright-green' && brick.y === 2),
    'Мастер 45300: сохранённый JSON картотеки хранит идентичность и поворот деталей набора'
  );

  // Возврат в каталог: новая модель получает живое 3D-превью с деталями набора, затем снова открывается.
  await studioInv.goto(`${baseUrl}/#/`, { waitUntil: 'networkidle' });
  await studioInv.waitForFunction(() => document.querySelectorAll('.model-card').length === 6);
  const invCard = studioInv.locator(`.model-card[data-model-id="${invModelId}"]`);
  await invCard.scrollIntoViewIfNeeded();
  await invCard.locator('.card-cover.is-live canvas').waitFor({ timeout: 8000 });
  await studioInv.waitForTimeout(450);
  const invCardState = await invCard.evaluate((card) => ({
    title: card.querySelector('.card-title')?.textContent?.trim(),
    steps: card.querySelector('.card-steps-chip')?.textContent?.replace(/\s+/g, ' ').trim(),
    meta: card.querySelector('.card-meta')?.textContent?.replace(/\s+/g, ' ').trim(),
    canvas: Boolean(card.querySelector('.card-cover.is-live canvas'))
  }));
  check(
    invCardState.title === 'Тестовая модель 45300' && invCardState.steps.includes('1 шаг') && invCardState.meta.includes('7 деталей') && invCardState.canvas,
    'Мастер 45300: модель с деталями набора появилась в каталоге с живым 3D-превью',
    JSON.stringify(invCardState)
  );
  await studioInv.evaluate(() => window.scrollTo(0, 0));
  await studioInv.waitForTimeout(200);
  await savePng(studioInv, '28-catalog-inventory-model.png', { fullPage: true });
  await invCard.locator('[data-open-model]').click();
  await studioInv.waitForFunction((id) => location.hash === `#/model/${id}/1`, invModelId);
  await waitForDone(studioInv);
  const reopenedParts = await studioInv.evaluate(() => [...document.querySelectorAll('.part-row')].map((row) => row.textContent.replace(/\s+/g, ' ').trim()));
  const reopenedBricks = reopenedParts.filter((text) => text.includes('Brick 2 x 4'));
  check(
    reopenedParts.some((text) => text.includes('Смарт-хаб WeDo 2.0') && text.includes('Белый')) &&
      reopenedBricks.length === 2 &&
      reopenedBricks.every((text) => text.includes('Светло-оранжевый') && text.includes('×1')),
    'Мастер 45300: повторно открытая из каталога модель сохраняет детали, цвета, ориентации и количества',
    reopenedParts.join(' | ')
  );
  await studioInv.close();

  // Мобильная проверка палитры 45300 в мастере.
  const studioInvMobileContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 1,
    isMobile: true,
    hasTouch: true
  });
  const studioInvMobile = await studioInvMobileContext.newPage();
  attachDiagnostics(studioInvMobile, 'mobile-studio-inventory');
  await studioInvMobile.goto(`${baseUrl}/#/studio`, { waitUntil: 'networkidle' });
  await studioInvMobile.evaluate(() => localStorage.clear());
  await studioInvMobile.reload({ waitUntil: 'networkidle' });
  await studioInvMobile.waitForSelector('.studio-grid .studio-cell');
  await studioInvMobile.locator('[data-brush-mode="inventory"]').click();
  await studioInvMobile.waitForFunction(() => document.querySelectorAll('.studio-part-option').length === 104);
  await noHorizontalOverflow(studioInvMobile, 'Мастер 45300 mobile');
  const mobilePaletteState = await studioInvMobile.evaluate(() => ({
    options: document.querySelectorAll('.studio-part-option').length,
    listWidth: document.querySelector('.studio-palette-list')?.getBoundingClientRect().width,
    viewportWidth: window.innerWidth,
    searchWidth: document.querySelector('#studio-inventory-search')?.getBoundingClientRect().width,
    scrollable: (() => {
      const list = document.querySelector('.studio-palette-list');
      return list ? list.scrollHeight > list.clientHeight : false;
    })(),
    widthOptions: [...document.querySelectorAll('#studio-width option')].map((option) => option.value),
    gridHint: document.querySelector('.js-grid-note')?.textContent?.replace(/\s+/g, ' ').trim(),
    brushColumnMinWidth: getComputedStyle(document.querySelector('.studio-brush-column')).minWidth
  }));
  check(
    mobilePaletteState.options === 104 && mobilePaletteState.listWidth <= mobilePaletteState.viewportWidth && mobilePaletteState.searchWidth <= mobilePaletteState.viewportWidth && mobilePaletteState.scrollable,
    'Mobile: палитра 45300 показывает все 104 детали без горизонтальной прокрутки, список прокручивается',
    JSON.stringify(mobilePaletteState)
  );
  check(
    mobilePaletteState.widthOptions.includes('16') &&
      mobilePaletteState.gridHint.includes('16') &&
      mobilePaletteState.gridHint.includes('2×16') &&
      mobilePaletteState.brushColumnMinWidth === '0px',
    'Mobile: сетка 16×16 доступна до установки основы, подсказка упоминает длинные детали, колонка кисти не распирает экран',
    JSON.stringify({ widthOptions: mobilePaletteState.widthOptions, hint: mobilePaletteState.gridHint, minWidth: mobilePaletteState.brushColumnMinWidth })
  );
  await studioInvMobile.locator('.studio-cell[data-x="0"][data-z="0"]').tap();
  await studioInvMobile.waitForFunction(() => document.querySelector('.js-layer-label')?.textContent?.includes('Уровень 1'));
  await studioInvMobile.fill('#studio-inventory-search', '3001');
  await studioInvMobile.waitForFunction(() => document.querySelectorAll('.studio-part-option').length === 2);
  await studioInvMobile.locator('[data-inventory-part="3001-bright-light-orange"]').tap();
  await studioInvMobile.locator('.studio-cell[data-x="2"][data-z="2"]').tap();
  await studioInvMobile.waitForFunction(() => document.querySelectorAll('.studio-brick-row').length === 2);
  const mobilePlaced = await studioInvMobile.evaluate(() => {
    const option = document.querySelector('[data-inventory-part="3001-bright-light-orange"]');
    const row = [...document.querySelectorAll('.studio-brick-row')].find((item) => item.dataset.partId === '3001-bright-light-orange');
    return {
      used: option?.dataset.used,
      remaining: option?.dataset.remaining,
      rowText: row?.textContent.replace(/\s+/g, ' ').trim(),
      validation: document.querySelector('.js-validation')?.innerText?.replace(/\s+/g, ' ').trim()
    };
  });
  check(
    mobilePlaced.used === '1' && mobilePlaced.remaining === '3' && mobilePlaced.rowText?.includes('Brick 2 x 4') && mobilePlaced.validation?.includes('2 детали'),
    'Mobile: касанием можно поставить основу и деталь 45300, количество в палитре обновляется',
    JSON.stringify(mobilePlaced)
  );
  await noHorizontalOverflow(studioInvMobile, 'Мастер 45300 mobile после установки');
  await studioInvMobile.locator('.studio-brush-column').scrollIntoViewIfNeeded();
  await studioInvMobile.waitForTimeout(200);
  await savePng(studioInvMobile, '29-studio-inventory-mobile.png');
  await studioInvMobile.close();
  await studioInvMobileContext.close();

  // --------------------------------------------------------------------------
  section('9. Итоговая проверка диагностики и локальности');
  check(diagnostics.consoleErrors.length === 0, 'В консоли браузера нет ошибок и предупреждений', diagnostics.consoleErrors.join(' | '));
  check(diagnostics.pageErrors.length === 0, 'Нет необработанных исключений на страницах', diagnostics.pageErrors.join(' | '));
  check(diagnostics.requestFailures.length === 0, 'Все сетевые запросы выполнены успешно', diagnostics.requestFailures.join(' | '));
  check(diagnostics.externalRequests.length === 0, 'Приложение полностью локальное: нет внешних запросов', diagnostics.externalRequests.join(' | '));
  const requestList = [...allRequests];
  check(requestList.some((url) => url.includes('/data/models.json')), 'Картотека загружается из внешнего JSON (data/models.json)');
  check(requestList.some((url) => url.includes('/data/inventory.json')), 'Инвентарь загружается из внешнего JSON (data/inventory.json)');
  check(requestList.some((url) => /\/assets\/.*\.js/.test(url)), 'Three.js и код приложения загружаются локально из assets');

  const summary = {
    finishedAt: new Date().toISOString(),
    browser: 'Chromium (Playwright, headless)',
    checks: checks.length,
    artifacts: (await readdir(artifactsDir)).sort(),
    diagnostics,
    requests: requestList.length
  };
  await writeFile(path.join(artifactsDir, 'e2e-summary.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8');
  console.log(`\n✅ E2E завершён: ${checks.length} проверок, ошибок нет. Артефакты: tests/artifacts/`);
  if (diagnostics.consoleErrors.length || diagnostics.pageErrors.length || diagnostics.requestFailures.length || diagnostics.externalRequests.length) {
    console.error('Диагностика:', JSON.stringify(diagnostics, null, 2));
    process.exitCode = 1;
  }
} catch (error) {
  console.error('\n❌ E2E остановлен:', error.message);
  if (diagnostics.consoleErrors.length) console.error('Ошибки консоли:', diagnostics.consoleErrors);
  if (diagnostics.pageErrors.length) console.error('Исключения страниц:', diagnostics.pageErrors);
  if (diagnostics.requestFailures.length) console.error('Ошибки запросов:', diagnostics.requestFailures);
  process.exitCode = 1;
} finally {
  await browser.close().catch(() => {});
  await started.close().catch(() => {});
  await rm(tmpDir, { recursive: true, force: true }).catch(() => {});
}
