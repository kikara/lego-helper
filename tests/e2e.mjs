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
  countPieces,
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
    const colorName = PALETTE[part.color].name;
    const sizeText = `${part.w}×${part.d}`;
    const kindText = part.kind === 'base' ? 'Основа' : 'Кирпич';
    const row = ui.parts.find((item) => item.info.includes(kindText) && item.info.includes(sizeText) && item.info.includes(colorName));
    check(Boolean(row), `${stepLabel}: в списке есть ${kindText} ${sizeText} (${colorName})`);
    check(row && row.qty === `×${part.count}`, `${stepLabel}: количество ${kindText} ${sizeText} — ×${part.count}`, row?.qty);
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
  check(cardCount === 3, 'Картотека содержит 3 модели из внешнего JSON', `найдено ${cardCount}`);
  const cardInfo = await catalogPage.locator('.model-card').evaluateAll((cards) =>
    cards.map((card) => ({
      id: card.dataset.modelId,
      title: card.querySelector('.card-title')?.textContent?.trim(),
      steps: card.querySelector('.card-steps-chip')?.textContent?.replace(/\s+/g, ' ').trim(),
      coverOk: Boolean(card.querySelector('.card-cover-img')?.naturalWidth)
    }))
  );
  check(
    cardInfo.map((card) => card.id).join(',') === 'fox,robot,boat',
    'Порядок и id карточек совпадают с JSON',
    JSON.stringify(cardInfo)
  );
  check(cardInfo.every((card) => card.coverOk), 'У всех карточек загружены иллюстрированные 3D-обложки');
  const catalogText = await catalogPage.locator('.catalog-page').innerText();
  check(catalogText.includes('Собирай LEGO') && catalogText.includes('без путаницы'), 'Русский заголовок hero на месте');
  check(catalogText.includes('Лисичка-путешественница') && catalogText.includes('Робот-садовник') && catalogText.includes('Кораблик мечты'), 'Названия моделей на русском');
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
  check(new URL(catalogPage.url()).hash === '#/' && (await catalogPage.locator('.model-card').count()) === 3, '«В картотеку» с финиша возвращает к списку моделей');
  await catalogPage.close();

  // --------------------------------------------------------------------------
  section('5. Робот и кораблик: каждый шаг, каждая анимация, каждый список деталей');
  for (const modelId of ['robot', 'boat']) {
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
    await savePng(page, modelId === 'robot' ? '08-robot-final-desktop.png' : '09-boat-final-desktop.png', { fullPage: true });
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
  check(mobileCards.length === 3 && mobileCards.every((width) => width > 330 && width <= 390), 'Mobile: карточки моделей занимают всю ширину колонки', mobileCards.join(','));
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
  check(new URL(mobile.url()).hash === '#/' && (await mobile.locator('.model-card').count()) === 3, 'Mobile: с финиша можно вернуться в картотеку');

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
  check(libraryAfterSave.models.length === 4 && Boolean(savedModel), 'Локальный JSON картотеки дополнен новой моделью (3 → 4)');
  check(savedModel && validateModel(savedModel).ok, 'Сохранённая в JSON модель проходит проверку геометрии');

  // Возврат в каталог: новая модель без обложки получает живое 3D-превью.
  await studio.goto(`${baseUrl}/#/`, { waitUntil: 'networkidle' });
  await studio.waitForSelector('.model-card');
  await studio.waitForFunction(() => document.querySelectorAll('.model-card').length === 4);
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
  section('9. Итоговая проверка диагностики и локальности');
  check(diagnostics.consoleErrors.length === 0, 'В консоли браузера нет ошибок и предупреждений', diagnostics.consoleErrors.join(' | '));
  check(diagnostics.pageErrors.length === 0, 'Нет необработанных исключений на страницах', diagnostics.pageErrors.join(' | '));
  check(diagnostics.requestFailures.length === 0, 'Все сетевые запросы выполнены успешно', diagnostics.requestFailures.join(' | '));
  check(diagnostics.externalRequests.length === 0, 'Приложение полностью локальное: нет внешних запросов', diagnostics.externalRequests.join(' | '));
  const requestList = [...allRequests];
  check(requestList.some((url) => url.includes('/data/models.json')), 'Картотека загружается из внешнего JSON (data/models.json)');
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
