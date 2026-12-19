import * as THREE from 'three';
import {
  DIFFICULTIES,
  PALETTE,
  THEMES,
  brickColorHex,
  brickColorName,
  checkPlacement,
  countPieces,
  describePart,
  formatPieceWord,
  formatStepWord,
  isInventoryPart,
  normalizeBrick,
  validateModel
} from './geometry.js';
import {
  categoryLabel,
  colorLabel,
  filterInventoryItems,
  getBuildableParts,
  summarizeSelection,
  validateInventory
} from './inventory-core.js';
import { footprintForRotation, getPartGeometry, rotationDegrees } from './part-geometry.js';
import { brickChip, escapeHtml, formatStuds, icon, shade, studWord } from './ui.js';
import { PreviewViewer } from './viewer.js';

const STORAGE_KEY = 'lego-helper-studio-draft-v1';
const GRID_SIZES = [6, 8, 10, 12, 16];
const DEFAULT_INVENTORY_PART_ID = '3001-bright-light-orange';
const MAX_LAYER = 12;
const DEFAULT_DESCRIPTION = 'Модель, собранная по фотографиям из бумажной инструкции.';

function makeId() {
  return `model-${Date.now().toString(36)}${Math.floor(Math.random() * 36).toString(36)}`;
}

function createEmptyDraft() {
  return {
    id: makeId(),
    name: '',
    subtitle: 'Моя модель',
    description: DEFAULT_DESCRIPTION,
    theme: 'sunset',
    difficulty: 'easy',
    age: '5+',
    grid: { width: 8, depth: 8 },
    steps: [{ title: 'Основа и первые детали', hint: '', photo: null, add: [] }]
  };
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function loadDraft() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createEmptyDraft();
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.steps) || parsed.steps.length === 0) {
      return createEmptyDraft();
    }
    const base = createEmptyDraft();
    const draft = {
      id: typeof parsed.id === 'string' && /^[a-z0-9][a-z0-9-]{1,40}$/.test(parsed.id) ? parsed.id : base.id,
      name: typeof parsed.name === 'string' ? parsed.name : '',
      subtitle: typeof parsed.subtitle === 'string' ? parsed.subtitle : base.subtitle,
      description: typeof parsed.description === 'string' ? parsed.description : base.description,
      theme: THEMES[parsed.theme] ? parsed.theme : base.theme,
      difficulty: DIFFICULTIES[parsed.difficulty] ? parsed.difficulty : base.difficulty,
      age: typeof parsed.age === 'string' ? parsed.age : base.age,
      grid: {
        width: GRID_SIZES.includes(parsed.grid?.width) ? parsed.grid.width : 8,
        depth: GRID_SIZES.includes(parsed.grid?.depth) ? parsed.grid.depth : 8
      },
      steps: parsed.steps
        .filter((step) => step && typeof step === 'object')
        .map((step) => ({
          title: typeof step.title === 'string' ? step.title : '',
          hint: typeof step.hint === 'string' ? step.hint : '',
          photo: typeof step.photo === 'string' && step.photo.startsWith('data:image/') ? step.photo : null,
          add: Array.isArray(step.add)
            ? step.add
                .filter((brick) => brick && typeof brick === 'object')
                .map((brick) => {
                  const normalized = normalizeBrick(brick);
                  if (normalized.partId) {
                    return {
                      partId: String(normalized.partId),
                      partNumber: String(normalized.partNumber ?? ''),
                      name: String(normalized.name ?? ''),
                      colorId: String(normalized.colorId ?? ''),
                      colorName: String(normalized.colorName ?? ''),
                      colorHex: String(normalized.colorHex ?? ''),
                      transparent: Boolean(normalized.transparent),
                      rot: Number.isInteger(normalized.rot) ? normalized.rot : 0,
                      x: normalized.x,
                      z: normalized.z,
                      y: normalized.y,
                      w: normalized.w,
                      d: normalized.d
                    };
                  }
                  const clean = {
                    color: normalized.color,
                    x: normalized.x,
                    z: normalized.z,
                    y: normalized.y,
                    w: normalized.w,
                    d: normalized.d
                  };
                  if (normalized.kind === 'base') clean.kind = 'base';
                  return clean;
                })
            : []
        }))
    };
    if (draft.steps.length === 0) draft.steps.push({ title: 'Основа и первые детали', hint: '', photo: null, add: [] });
    return draft;
  } catch {
    return createEmptyDraft();
  }
}

function hasBricks(draft) {
  return draft.steps.some((step) => step.add.length > 0);
}

function trimTrailingEmpty(steps) {
  const copy = steps.map((step) => ({ ...step }));
  while (copy.length > 1 && copy[copy.length - 1].add.length === 0) copy.pop();
  return copy;
}

export function createStudioController(container, ctx) {
  let draft = loadDraft();
  let currentStepIndex = 0;
  let baseExists = () => draft.steps.some((step) => step.add.some((brick) => brick.kind === 'base'));
  let needsBase = () => currentStepIndex === 0 && !draft.steps[0].add.some((brick) => brick.kind === 'base');

  function suggestedLayer() {
    if (needsBase()) return 0;
    // Если в выбранном шаге уже есть детали, показываем его самый высокий
    // уровень (чтобы только что расставленные кирпичики оставались на сетке).
    const current = draft.steps[currentStepIndex];
    if (current.add.length > 0) {
      return Math.max(1, ...current.add.map((brick) => brick.y));
    }
    // Для пустого шага предлагаем следующий свободный уровень над прошлыми шагами.
    let top = 1;
    for (let index = 0; index < currentStepIndex; index += 1) {
      for (const brick of draft.steps[index].add) top = Math.max(top, brick.y + 1);
    }
    return Math.max(1, top);
  }

  let currentLayer = suggestedLayer();
  let brush = { w: 2, d: 4 };
  let currentColor = draft.theme === 'ocean' ? 'white' : draft.theme === 'meadow' ? 'orange' : 'orange';
  let brushMode = 'generic';
  let partRot = 0;
  let inventoryItems = [];
  let inventoryLoadState = 'loading';
  let inventoryLoadError = '';
  let currentInventoryId = null;
  let disposedStudio = false;
  let previewViewer = null;
  let previewOk = false;
  let lastHoverCell = null;
  let suppressHoverCell = null;
  let idleMessage = '';
  let resetArmed = false;
  let resetTimer = 0;
  let messageTimer = 0;
  let busy = false;
  let preserveDraftOnDispose = true;

  const stepWord = formatStepWord;
  const pieceWord = formatPieceWord;

  container.innerHTML = `
    <div class="studio-page">
      <header class="studio-head">
        <div class="studio-head-copy">
          <span class="eyebrow eyebrow--pill"><span class="eyebrow-dot"></span> Ручное распознавание по фото</span>
          <h1>Мастер по фото</h1>
          <p>Сфотографируй шаг из бумажной инструкции, отметь детали на сетке — или выбери детали набора 45300 в палитре — мастер сам проверит штырьки и сохранит модель в картотеку. Программировать ничего не нужно.</p>
        </div>
        <div class="studio-head-actions">
          <button class="btn btn-soft" type="button" id="studio-reset">
            ${icon('trash')}<span class="js-reset-label">Сбросить черновик</span>
          </button>
        </div>
      </header>

      <ol class="studio-guide" aria-label="Порядок работы">
        <li><span>1</span><b>Заполни карточку</b><small>название, описание, сложность</small></li>
        <li><span>2</span><b>Загрузи фото шага</b><small>снимок из книжки или скриншот</small></li>
        <li><span>3</span><b>Отметь детали</b><small>основа, цвет, размер, набор 45300</small></li>
        <li><span>4</span><b>Сохрани в картотеку</b><small>или скачай JSON-файл</small></li>
      </ol>

      <div class="studio-layout">
        <div class="studio-left">
          <section class="studio-card" aria-labelledby="studio-meta-title">
            <div class="studio-card-head">
              <span class="studio-card-num">1</span>
              <h2 id="studio-meta-title">Карточка модели</h2>
            </div>
            <div class="field">
              <label for="studio-name">Название модели <span class="req">*</span></label>
              <input id="studio-name" type="text" maxlength="60" placeholder="Например, «Котик-космонавт»" autocomplete="off" />
            </div>
            <div class="field-row">
              <div class="field">
                <label for="studio-subtitle">Подзаголовок</label>
                <input id="studio-subtitle" type="text" maxlength="70" autocomplete="off" />
              </div>
              <div class="field field--narrow">
                <label for="studio-age">Возраст</label>
                <input id="studio-age" type="text" maxlength="10" autocomplete="off" />
              </div>
            </div>
            <div class="field">
              <label for="studio-description">Описание</label>
              <textarea id="studio-description" rows="3" maxlength="260"></textarea>
            </div>
            <div class="field-row">
              <div class="field">
                <label for="studio-theme">Тема оформления</label>
                <select id="studio-theme">
                  ${Object.entries(THEMES)
                    .map(([key, theme]) => `<option value="${key}">${escapeHtml(theme.name)}</option>`)
                    .join('')}
                </select>
              </div>
              <div class="field">
                <label for="studio-difficulty">Сложность</label>
                <select id="studio-difficulty">
                  ${Object.entries(DIFFICULTIES)
                    .map(([key, item]) => `<option value="${key}">${escapeHtml(item.name)}</option>`)
                    .join('')}
                </select>
              </div>
            </div>
            <div class="field-row">
              <div class="field">
                <label for="studio-width">Ширина основы (X)</label>
                <select id="studio-width">
                  ${GRID_SIZES.map((size) => `<option value="${size}">${size} клеток</option>`).join('')}
                </select>
              </div>
              <div class="field">
                <label for="studio-depth">Глубина основы (Z)</label>
                <select id="studio-depth">
                  ${GRID_SIZES.map((size) => `<option value="${size}">${size} клеток</option>`).join('')}
                </select>
              </div>
            </div>
            <p class="field-note js-grid-note">Размер основы можно менять, пока не поставлена первая деталь. Доступны сетки 6, 8, 10, 12 и 16 клеток — 16 нужна для длинных деталей набора 45300 (до 2×16).</p>
          </section>

          <section class="studio-card" aria-labelledby="studio-steps-title">
            <div class="studio-card-head">
              <span class="studio-card-num">2</span>
              <h2 id="studio-steps-title">Шаги и фото из инструкции</h2>
            </div>
            <ol class="studio-step-list js-step-list" aria-label="Шаги черновика"></ol>
            <button class="btn btn-soft btn-block" type="button" id="studio-step-add">
              ${icon('plus')} Добавить следующий шаг
            </button>
            <div class="studio-step-editor">
              <div class="field">
                <label for="studio-step-title">Название текущего шага</label>
                <input id="studio-step-title" type="text" maxlength="90" autocomplete="off" />
              </div>
              <div class="field">
                <label for="studio-step-hint">Подсказка ребёнку</label>
                <textarea id="studio-step-hint" rows="2" maxlength="240" placeholder="Что происходит на этом шаге?"></textarea>
              </div>
              <div class="field">
                <label>Фото шага <span class="label-soft">необязательно</span></label>
                <input id="studio-photo" class="sr-only" type="file" accept="image/*" />
                <div class="photo-uploader">
                  <div class="photo-preview js-photo-preview"></div>
                  <div class="photo-actions">
                    <label class="btn btn-soft btn-sm" for="studio-photo">${icon('upload')} <span class="js-photo-label">Загрузить фото</span></label>
                    <button class="btn btn-ghost btn-sm js-photo-remove" type="button" hidden>${icon('trash')} Убрать</button>
                  </div>
                  <p class="field-note">Фото уменьшится до 960 px и сохранится прямо в JSON. Позже его можно заменить на путь к файлу.</p>
                </div>
              </div>
            </div>
          </section>
        </div>

        <div class="studio-center">
          <section class="studio-card studio-workspace" aria-labelledby="studio-workspace-title">
            <div class="studio-card-head studio-card-head--split">
              <div class="studio-card-head-left">
                <span class="studio-card-num">3</span>
                <h2 id="studio-workspace-title">Детали на сетке</h2>
              </div>
              <span class="studio-step-context js-step-context"></span>
            </div>
            <div class="studio-workspace-grid">
              <div class="studio-grid-column">
                <div class="layer-bar">
                  <button class="layer-btn" type="button" data-layer-delta="-1" id="studio-layer-down" aria-label="Уровень ниже">−</button>
                  <div class="layer-copy">
                    <b class="js-layer-label">Уровень 1</b>
                    <small class="js-layer-hint">1-й ряд над основой</small>
                  </div>
                  <button class="layer-btn" type="button" data-layer-delta="1" id="studio-layer-up" aria-label="Уровень выше">+</button>
                </div>
                <div class="grid-orientation"><span>← Задняя сторона</span><span>Передняя сторона →</span></div>
                <div class="studio-grid" role="group" aria-label="Сетка основания сверху"></div>
                <div class="placement-msg js-placement-msg" role="status" aria-live="polite"></div>
              </div>
              <div class="studio-brush-column">
                <div class="brush-mode-tabs" role="tablist" aria-label="Способ выбора детали">
                  <button class="brush-mode-tab is-active" type="button" role="tab" aria-selected="true" data-brush-mode="generic">Свободный кирпич</button>
                  <button class="brush-mode-tab" type="button" role="tab" aria-selected="false" data-brush-mode="inventory">Набор 45300 <span class="js-palette-count"></span></button>
                </div>
                <span class="brush-label">Выбранная деталь</span>
                <div class="brush-preview js-brush-preview"></div>
                <div class="studio-generic-controls js-generic-controls">
                  <div class="field">
                    <label for="studio-brick-w">Ширина (X)</label>
                    <div class="size-row">
                      <select id="studio-brick-w">
                        ${Array.from({ length: 8 }, (_, i) => `<option value="${i + 1}">${i + 1}</option>`).join('')}
                      </select>
                      <span class="size-times">×</span>
                      <select id="studio-brick-d" aria-label="Глубина (Z)">
                        ${Array.from({ length: 8 }, (_, i) => `<option value="${i + 1}">${i + 1}</option>`).join('')}
                      </select>
                      <button class="icon-btn js-swap-size" type="button" title="Поменять ширину и глубину" aria-label="Поменять ширину и глубину">${icon('swap')}</button>
                    </div>
                  </div>
                  <div class="field">
                    <label>Цвет <span class="label-soft js-color-name"></span></label>
                    <div class="color-palette" role="group" aria-label="Цвет детали">
                      ${Object.entries(PALETTE)
                        .map(
                          ([key, color]) =>
                            `<button class="color-swatch" type="button" data-color="${key}" style="--swatch:${color.hex}" title="${escapeHtml(color.name)}" aria-label="${escapeHtml(color.name)}"><span></span></button>`
                        )
                        .join('')}
                    </div>
                  </div>
                  <button class="btn btn-soft btn-block js-reset-brush" type="button" title="Вернуть размер 2×4">${icon('swap')} Сбросить размер к 2×4</button>
                  <p class="brush-help"><b>Как ставить:</b> наведи курсор на клетку — увидишь будущую деталь и число штырьков. Нажми, чтобы поставить. На телефоне просто коснись клетки.</p>
                </div>
                <div class="studio-inventory-palette js-inventory-palette" hidden>
                  <label class="studio-palette-search" for="studio-inventory-search">
                    <span>Поиск по набору 45300</span>
                    <span class="inventory-search-wrap">
                      ${icon('search')}
                      <input id="studio-inventory-search" type="search" placeholder="Номер, название, цвет…" autocomplete="off" />
                    </span>
                  </label>
                  <div class="studio-palette-row">
                    <label class="studio-palette-select" for="studio-inventory-category">
                      <span>Категория</span>
                      <select id="studio-inventory-category">
                        <option value="">Все категории</option>
                      </select>
                    </label>
                    <button class="btn btn-soft btn-sm js-rotate-part" id="studio-part-rotate" type="button" title="Повернуть деталь на 90°" aria-label="Повернуть деталь на 90°">
                      ${icon('rotate')}<span class="js-rotation-label">0°</span>
                    </button>
                  </div>
                  <p class="studio-palette-result js-inventory-result" aria-live="polite"></p>
                  <div class="studio-palette-list js-inventory-list" role="listbox" aria-label="Детали набора 45300"></div>
                  <div class="studio-palette-empty js-inventory-empty" hidden>
                    <b>Ничего не нашлось</b>
                    <small>Измени запрос или выбери другую категорию. Хранение и наклейки в сборке не участвуют.</small>
                  </div>
                  <p class="brush-help"><b>Набор 45300:</b> 104 позиции для сборки, включая 4 электронных модуля. Цвет и количество взяты из проверенного инвентаря; кнопка поворота меняет ориентацию детали на 90°.</p>
                </div>
              </div>
            </div>
            <div class="studio-step-bricks">
              <div class="studio-step-bricks-head">
                <h3>Детали текущего шага</h3>
                <span class="js-step-bricks-count"></span>
              </div>
              <ul class="studio-brick-list js-brick-list"></ul>
            </div>
          </section>
        </div>

        <div class="studio-right">
          <section class="studio-card studio-preview-card" aria-labelledby="studio-preview-title">
            <div class="studio-card-head">
              <span class="studio-card-num">4</span>
              <h2 id="studio-preview-title">Проверка и сохранение</h2>
            </div>
            <div class="studio-preview-stage">
              <canvas class="studio-preview-canvas" aria-label="3D-превью черновика модели"></canvas>
              <div class="studio-preview-empty js-preview-empty">
                ${icon('sparkles')}
                <b>Здесь появится 3D-превью</b>
                <span>Поставь основу и первый кирпичик на неё — и увидишь свою модель.</span>
              </div>
            </div>
            <div class="studio-validation js-validation"></div>
            <div class="js-export-errors"></div>
            <div class="studio-export-actions">
              <button class="btn btn-primary btn-block js-save-model" type="button">
                ${icon('save')}<span class="js-save-label">Добавить в картотеку</span>
              </button>
              <button class="btn btn-ghost btn-block js-download-json" type="button">
                ${icon('download')} Скачать JSON модели
              </button>
            </div>
            <p class="field-note studio-export-note">Сохранение дописывает модель в <code>public/data/models.json</code>. Без сервера скачай JSON и вставь объект в массив <code>models</code>.</p>
          </section>
        </div>
      </div>
      <div class="studio-toast js-studio-toast" role="status" aria-live="polite"></div>
    </div>`;

  const root = container.querySelector('.studio-page');
  const $ = (selector) => root.querySelector(selector);
  const gridEl = $('.studio-grid');
  const stepListEl = $('.js-step-list');
  const placementEl = $('.js-placement-msg');
  const toastEl = $('.js-studio-toast');

  // --- Сохранение черновика -------------------------------------------------
  function saveDraft() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(draft));
    } catch {
      // Переполненное хранилище не должно ломать мастер.
    }
  }

  function showStudioMessage(text, tone = 'info') {
    window.clearTimeout(messageTimer);
    toastEl.textContent = text;
    toastEl.dataset.tone = tone;
    toastEl.classList.add('is-visible');
    messageTimer = window.setTimeout(() => toastEl.classList.remove('is-visible'), 4200);
  }

  // --- Палитра набора 45300 -------------------------------------------------
  function currentInventoryItem() {
    if (!currentInventoryId) return null;
    return inventoryItems.find((item) => item.id === currentInventoryId) || null;
  }

  function currentInventoryFootprint() {
    const item = currentInventoryItem();
    if (!item) return null;
    return footprintForRotation(item.geometry, partRot);
  }

  function inventoryUsageCounts() {
    const usage = new Map();
    for (const step of draft.steps) {
      for (const brick of step.add || []) {
        if (brick?.partId) usage.set(brick.partId, (usage.get(brick.partId) || 0) + 1);
      }
    }
    return usage;
  }

  function ensureInventorySelection() {
    if (currentInventoryId && inventoryItems.some((item) => item.id === currentInventoryId)) return;
    if (inventoryItems.length === 0) {
      currentInventoryId = null;
      return;
    }
    const preferred =
      inventoryItems.find((item) => item.id === DEFAULT_INVENTORY_PART_ID) || inventoryItems[0];
    currentInventoryId = preferred.id;
    partRot = 0;
  }

  function inventoryPartView(item, footprint, rot, extra = {}) {
    return {
      kind: 'brick',
      partId: item.id,
      partNumber: item.partNumber,
      name: item.name,
      colorId: String(item.color.id),
      colorName: item.color.name,
      colorHex: item.color.hex,
      transparent: Boolean(item.color.transparent),
      shape: item.geometry.shape,
      rot,
      w: footprint.w,
      d: footprint.d,
      count: 1,
      ...extra
    };
  }

  function renderInventoryOption(item) {
    const used = inventoryUsageCounts().get(item.id) || 0;
    const remaining = Math.max(0, item.totalQuantity - used);
    const spare = item.spareQuantity > 0 ? `<small>+${item.spareQuantity} запас</small>` : '';
    const usedText = used > 0 ? `использовано ${used} · осталось ${remaining}` : 'ещё не использована';
    const transparentClass = item.color.transparent ? ' is-transparent' : '';
    const active = brushMode === 'inventory' && item.id === currentInventoryId;
    return `
      <button class="studio-part-option ${active ? 'is-active' : ''}" type="button" role="option"
        aria-selected="${active ? 'true' : 'false'}"
        data-inventory-part="${escapeHtml(item.id)}"
        data-part-number="${escapeHtml(item.partNumber)}"
        data-color-id="${escapeHtml(item.color.id)}"
        data-quantity="${item.quantity}"
        data-spare-quantity="${item.spareQuantity}"
        data-total-quantity="${item.totalQuantity}"
        data-used="${used}"
        data-remaining="${remaining}"
        title="${escapeHtml(item.name)}">
        <span class="studio-part-swatch${transparentClass}" style="--swatch:${escapeHtml(item.color.hex || '#ffffff')}" aria-hidden="true"></span>
        <span class="studio-part-option-main">
          <b>${escapeHtml(item.displayName)}</b>
          <small>№ ${escapeHtml(item.partNumber)} · ${escapeHtml(item.shapeLabel)} · ${escapeHtml(colorLabel(item.color.name))}</small>
        </span>
        <span class="studio-part-qty">
          <b>×${item.quantity}</b>
          ${spare}
          <small class="studio-part-used">${escapeHtml(usedText)}</small>
        </span>
      </button>`;
  }

  function renderInventoryCategories() {
    const categoryEl = $('#studio-inventory-category');
    if (!categoryEl) return;
    const categories = [...new Set(inventoryItems.map((item) => item.category))].sort((a, b) =>
      categoryLabel(a).localeCompare(categoryLabel(b), 'ru')
    );
    const current = categoryEl.value;
    categoryEl.innerHTML = `<option value="">Все категории (${categories.length})</option>${categories
      .map((category) => {
        const count = inventoryItems.filter((item) => item.category === category).length;
        return `<option value="${escapeHtml(category)}">${escapeHtml(categoryLabel(category))} (${count})</option>`;
      })
      .join('')}`;
    if (categories.includes(current)) categoryEl.value = current;
  }

  function renderInventoryPalette() {
    const listEl = $('.js-inventory-list');
    const emptyEl = $('.js-inventory-empty');
    const resultEl = $('.js-inventory-result');
    if (!listEl || !emptyEl || !resultEl) return;
    const countEl = $('.js-palette-count');
    if (countEl) countEl.textContent = inventoryItems.length ? `${inventoryItems.length}` : '';
    if (inventoryLoadState === 'loading') {
      listEl.hidden = false;
      listEl.innerHTML = `<div class="studio-palette-state">Загружаем детали набора 45300…</div>`;
      emptyEl.hidden = true;
      resultEl.textContent = 'Загружаем проверенный инвентарь…';
      return;
    }
    if (inventoryLoadState === 'error') {
      listEl.hidden = false;
      listEl.innerHTML = `<div class="studio-palette-state studio-palette-state--error">Не удалось загрузить инвентарь 45300${inventoryLoadError ? `: ${escapeHtml(inventoryLoadError)}` : ''}. Свободные кирпичи по-прежнему доступны.</div>`;
      emptyEl.hidden = true;
      resultEl.textContent = 'Палитра набора недоступна.';
      return;
    }
    const searchEl = $('#studio-inventory-search');
    const categoryEl = $('#studio-inventory-category');
    const filtered = filterInventoryItems(inventoryItems, {
      search: searchEl?.value || '',
      category: categoryEl?.value || ''
    });
    const stats = summarizeSelection(filtered);
    listEl.hidden = filtered.length === 0;
    listEl.innerHTML = filtered.map(renderInventoryOption).join('');
    emptyEl.hidden = filtered.length > 0;
    resultEl.textContent =
      filtered.length === inventoryItems.length
        ? `Показаны все ${inventoryItems.length} ${pieceWord(inventoryItems.length)} набора · ${stats.quantity} шт. основного состава`
        : `Найдено ${stats.items} из ${inventoryItems.length} · ${stats.quantity} шт.`;
  }

  function syncInventoryPalette() {
    if (!inventoryItems.length) return;
    const usage = inventoryUsageCounts();
    for (const option of root.querySelectorAll('.studio-part-option')) {
      const item = inventoryItems.find((entry) => entry.id === option.dataset.inventoryPart);
      if (!item) continue;
      const used = usage.get(item.id) || 0;
      const remaining = Math.max(0, item.totalQuantity - used);
      const active = brushMode === 'inventory' && item.id === currentInventoryId;
      option.classList.toggle('is-active', active);
      option.classList.toggle('is-used', used > 0);
      option.classList.toggle('is-over', used > item.totalQuantity);
      option.setAttribute('aria-selected', active ? 'true' : 'false');
      option.dataset.used = String(used);
      option.dataset.remaining = String(remaining);
      const usedEl = option.querySelector('.studio-part-used');
      if (usedEl) {
        usedEl.textContent =
          used > 0
            ? used > item.totalQuantity
              ? `использовано ${used} · сверх набора`
              : `использовано ${used} · осталось ${remaining}`
            : 'ещё не использована';
      }
    }
    const resultEl = $('.js-inventory-result');
    if (resultEl && inventoryLoadState === 'ready') {
      const filtered = filterInventoryItems(inventoryItems, {
        search: $('#studio-inventory-search')?.value || '',
        category: $('#studio-inventory-category')?.value || ''
      });
      const stats = summarizeSelection(filtered);
      resultEl.textContent =
        filtered.length === inventoryItems.length
          ? `Показаны все ${inventoryItems.length} ${pieceWord(inventoryItems.length)} набора · ${stats.quantity} шт. основного состава`
          : `Найдено ${stats.items} из ${inventoryItems.length} · ${stats.quantity} шт.`;
    }
  }

  function syncBrushModeUi() {
    for (const tab of root.querySelectorAll('[data-brush-mode]')) {
      const active = tab.dataset.brushMode === brushMode;
      tab.classList.toggle('is-active', active);
      tab.setAttribute('aria-selected', active ? 'true' : 'false');
    }
    const generic = $('.js-generic-controls');
    const inventory = $('.js-inventory-palette');
    if (generic) generic.hidden = brushMode !== 'generic';
    if (inventory) inventory.hidden = brushMode !== 'inventory';
  }

  async function loadStudioInventory() {
    try {
      const response = await fetch('./data/inventory.json', { cache: 'no-store' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const inventory = await response.json();
      if (disposedStudio) return;
      const validation = validateInventory(inventory);
      if (!validation.ok) throw new Error(validation.errors.join(' '));
      inventoryItems = getBuildableParts(inventory);
      inventoryLoadState = 'ready';
      ensureInventorySelection();
      renderInventoryCategories();
      renderInventoryPalette();
      renderBrush();
      if (lastHoverCell && brushMode === 'inventory') updateHover(lastHoverCell.x, lastHoverCell.z);
    } catch (error) {
      if (disposedStudio) return;
      inventoryLoadState = 'error';
      inventoryLoadError = error?.message || String(error);
      renderInventoryPalette();
      renderBrush();
    }
  }

  function setBrushMode(mode) {
    if (mode !== 'generic' && mode !== 'inventory') return;
    if (brushMode === mode && mode === 'generic') return;
    brushMode = mode;
    if (mode === 'inventory' && inventoryLoadState === 'ready') ensureInventorySelection();
    lastHoverCell = null;
    suppressHoverCell = null;
    idleMessage = '';
    renderAll();
  }

  // --- Сборка JSON ----------------------------------------------------------
  function buildModel({ forPreview = false } = {}) {
    const name = draft.name.trim() || (forPreview ? 'Черновик модели' : '');
    let steps = draft.steps.map((step, index) => {
      const out = {
        title: step.title.trim() || `Шаг ${index + 1}`,
        add: step.add.map((brick) => ({ ...brick }))
      };
      if (step.hint.trim()) out.hint = step.hint.trim();
      if (step.photo) out.photo = step.photo;
      return out;
    });
    if (forPreview) steps = trimTrailingEmpty(steps);
    const model = {
      schemaVersion: 1,
      id: draft.id,
      name,
      subtitle: draft.subtitle.trim() || (forPreview ? 'Моя модель' : ''),
      description: draft.description.trim() || (forPreview ? DEFAULT_DESCRIPTION : ''),
      theme: draft.theme,
      difficulty: draft.difficulty,
      age: draft.age.trim() || '5+',
      grid: { width: draft.grid.width, depth: draft.grid.depth },
      steps
    };
    if (name) model.finishMessage = `Модель «${name}» собрана! Отличная работа — можно собирать ещё раз или выбрать новую модель.`;
    return model;
  }

  function validateForExport() {
    const model = buildModel({ forPreview: false });
    const validation = validateModel(model);
    return { model, validation };
  }

  // --- Превью и валидация ----------------------------------------------------
  function ensurePreview() {
    if (previewViewer) return previewViewer;
    try {
      previewViewer = new PreviewViewer($('.studio-preview-canvas'), {
        fov: 27,
        direction: new THREE.Vector3(0.74, 0.64, 1.2),
        marginX: 0.9,
        marginY: 0.88,
        shadowOpacity: 0.15
      });
    } catch (error) {
      console.warn('3D-превью мастера недоступно:', error);
      previewViewer = null;
    }
    return previewViewer;
  }

  function renderExportErrors(errors) {
    const slot = $('.js-export-errors');
    if (!errors || errors.length === 0) {
      slot.innerHTML = '';
      return;
    }
    slot.innerHTML = `
      <div class="export-errors" role="alert">
        <b>${icon('info')} Что нужно поправить:</b>
        <ul>${errors.map((error) => `<li>${escapeHtml(error)}</li>`).join('')}</ul>
      </div>`;
  }

  function updatePreview({ keepErrors = false } = {}) {
    const model = buildModel({ forPreview: true });
    const validation = model.steps.length > 0 ? validateModel(model) : { ok: false, errors: [], geometry: null };
    const emptyEl = $('.js-preview-empty');
    const validationEl = $('.js-validation');
    if (validation.ok) {
      previewOk = true;
      const viewer = ensurePreview();
      if (viewer) {
        viewer.setModel(model, validation.geometry);
        emptyEl.hidden = true;
      } else {
        emptyEl.hidden = false;
        emptyEl.innerHTML = `<b>3D-превью недоступно</b><span>Модель всё равно можно сохранить: геометрия проверена.</span>`;
      }
      const steps = model.steps.length;
      const pieces = countPieces(model);
      validationEl.innerHTML = `
        <div class="validation-ok">
          <span class="validation-icon">${icon('check')}</span>
          <span><b>Каркас модели в порядке</b><small>${steps} ${stepWord(steps)} · ${pieces} ${pieceWord(pieces)} · все детали стоят на штырьках</small></span>
        </div>`;
    } else {
      previewOk = false;
      if (previewViewer) previewViewer.clear();
      emptyEl.hidden = false;
      emptyEl.innerHTML = `
        ${icon('sparkles')}
        <b>Здесь появится 3D-превью</b>
        <span>Поставь основу и первый кирпичик на неё — и увидишь свою модель.</span>`;
      validationEl.innerHTML = `
        <div class="validation-todo">
          <span class="validation-icon">${icon('info')}</span>
          <span><b>С чего начать</b><small>Шаг 1: уровень 0 → основа. Потом уровень 1 → первый кирпичик на неё. Дальше — новые уровни и шаги.</small></span>
        </div>`;
    }
    if (!keepErrors) renderExportErrors([]);
  }

  // --- Метаданные ------------------------------------------------------------
  function populateMetaInputs() {
    $('#studio-name').value = draft.name;
    $('#studio-subtitle').value = draft.subtitle;
    $('#studio-age').value = draft.age;
    $('#studio-description').value = draft.description;
    $('#studio-theme').value = draft.theme;
    $('#studio-difficulty').value = draft.difficulty;
    $('#studio-width').value = String(draft.grid.width);
    $('#studio-depth').value = String(draft.grid.depth);
    const locked = hasBricks(draft);
    $('#studio-width').disabled = locked;
    $('#studio-depth').disabled = locked;
    $('.js-grid-note').textContent = locked
      ? 'Размер основы зафиксирован: детали уже стоят на сетке. Чтобы изменить размер, начни новый черновик.'
      : 'Размер основы можно менять, пока не поставлена первая деталь. Доступны сетки 6, 8, 10, 12 и 16 клеток — 16 нужна для длинных деталей набора 45300 (до 2×16).';
  }

  // --- Шаги ------------------------------------------------------------------
  function stepStructurallyComplete(index) {
    const step = draft.steps[index];
    if (!step || step.add.length === 0) return false;
    if (index === 0) return step.add[0].kind === 'base' && step.add.length >= 2;
    return true;
  }

  function renderStepList() {
    const canAdd = stepStructurallyComplete(currentStepIndex) && draft.steps.length < 24;
    stepListEl.innerHTML = draft.steps
      .map((step, index) => {
        const count = step.add.length;
        const title = step.title.trim() || `Шаг ${index + 1}`;
        return `
          <li class="studio-step-item ${index === currentStepIndex ? 'is-active' : ''}">
            <button class="studio-step-select" type="button" data-select-step="${index}" ${index === currentStepIndex ? 'aria-current="step"' : ''}>
              <span class="studio-step-num">${index + 1}</span>
              <span class="studio-step-info">
                <b>${escapeHtml(title)}</b>
                <small>${count} ${pieceWord(count)}${step.photo ? ' · есть фото' : ''}</small>
              </span>
            </button>
            ${
              draft.steps.length > 1
                ? `<button class="icon-btn studio-step-remove" type="button" data-remove-step="${index}" aria-label="Удалить шаг ${index + 1}" title="Удалить шаг">${icon('trash')}</button>`
                : ''
            }
          </li>`;
      })
      .join('');
    const addButton = $('#studio-step-add');
    addButton.disabled = !canAdd;
    addButton.title = canAdd
      ? 'Добавить новый шаг'
      : currentStepIndex === 0
        ? 'Сначала поставь основу и хотя бы один кирпичик на неё'
        : 'Сначала добавь хотя бы одну деталь в текущий шаг';
    $('.js-step-context').textContent = `Шаг ${currentStepIndex + 1} из ${draft.steps.length}`;
  }

  function syncStepEditor() {
    const step = draft.steps[currentStepIndex];
    $('#studio-step-title').value = step.title;
    $('#studio-step-hint').value = step.hint;
    renderPhotoPreview();
  }

  function renderPhotoPreview() {
    const step = draft.steps[currentStepIndex];
    const preview = $('.js-photo-preview');
    const removeBtn = $('.js-photo-remove');
    $('.js-photo-label').textContent = step.photo ? 'Заменить фото' : 'Загрузить фото';
    removeBtn.hidden = !step.photo;
    if (step.photo) {
      preview.innerHTML = `<img src="${escapeHtml(step.photo)}" alt="Фото шага ${currentStepIndex + 1}" />`;
      preview.classList.add('has-photo');
    } else {
      preview.innerHTML = `<span class="photo-placeholder">${icon('camera')}<span><b>Фото шага ${currentStepIndex + 1}</b><small>Сфотографируй страницу или выбери готовый снимок</small></span></span>`;
      preview.classList.remove('has-photo');
    }
  }

  function cleanErrorText(message) {
    return String(message).replace(/^Шаг \d+, деталь \d+:\s*/, '');
  }

  function validateCandidate(candidateDraft) {
    let steps = candidateDraft.steps.map((step, index) => ({
      title: step.title.trim() || `Шаг ${index + 1}`,
      hint: step.hint.trim() || undefined,
      add: step.add
    }));
    steps = trimTrailingEmpty(steps);
    if (steps.length === 0) return { ok: false, errors: ['В модели не осталось ни одного шага.'] };
    const model = {
      schemaVersion: 1,
      id: draft.id,
      name: draft.name.trim() || 'Черновик',
      subtitle: draft.subtitle.trim() || 'Моя модель',
      description: draft.description.trim() || DEFAULT_DESCRIPTION,
      theme: draft.theme,
      difficulty: draft.difficulty,
      age: draft.age.trim() || '5+',
      grid: { ...draft.grid },
      steps
    };
    return validateModel(model);
  }

  function selectStep(index) {
    if (index < 0 || index >= draft.steps.length || index === currentStepIndex) return;
    currentStepIndex = index;
    currentLayer = suggestedLayer();
    lastHoverCell = null;
    suppressHoverCell = null;
    idleMessage = '';
    saveDraft();
    renderAll({ syncEditor: true });
  }

  function addStep() {
    if (!stepStructurallyComplete(currentStepIndex)) {
      showStudioMessage(
        currentStepIndex === 0
          ? 'Сначала поставь основу и хотя бы один кирпичик на неё.'
          : 'Сначала добавь хотя бы одну деталь в текущий шаг.',
        'error'
      );
      return;
    }
    if (draft.steps.length >= 24) return;
    const number = draft.steps.length + 1;
    draft.steps.push({ title: `Шаг ${number}`, hint: '', photo: null, add: [] });
    currentStepIndex = draft.steps.length - 1;
    currentLayer = suggestedLayer();
    lastHoverCell = null;
    suppressHoverCell = null;
    idleMessage = '';
    saveDraft();
    renderAll({ syncEditor: true });
    showStudioMessage(`Добавлен шаг ${number}. Поставь на сетку его первые детали.`);
  }

  function removeStep(index) {
    if (draft.steps.length <= 1) return;
    const candidate = clone(draft);
    candidate.steps.splice(index, 1);
    const result = validateCandidate(candidate);
    if (!result.ok) {
      showStudioMessage(`Нельзя удалить шаг: ${cleanErrorText(result.errors[0])}`, 'error');
      return;
    }
    draft = candidate;
    currentStepIndex = Math.min(currentStepIndex, draft.steps.length - 1);
    currentLayer = suggestedLayer();
    lastHoverCell = null;
    suppressHoverCell = null;
    idleMessage = '';
    saveDraft();
    renderAll({ syncEditor: true });
    showStudioMessage('Шаг удалён.');
  }

  // --- Фото ------------------------------------------------------------------
  function downscaleImage(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Не удалось прочитать файл.'));
      reader.onload = () => {
        const image = new Image();
        image.onerror = () => reject(new Error('Не удалось открыть картинку.'));
        image.onload = () => {
          const maxSide = 960;
          const scale = Math.min(1, maxSide / Math.max(image.naturalWidth || 1, image.naturalHeight || 1));
          const width = Math.max(1, Math.round((image.naturalWidth || 1) * scale));
          const height = Math.max(1, Math.round((image.naturalHeight || 1) * scale));
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const context = canvas.getContext('2d');
          context.fillStyle = '#ffffff';
          context.fillRect(0, 0, width, height);
          context.drawImage(image, 0, 0, width, height);
          resolve(canvas.toDataURL('image/jpeg', 0.72));
        };
        image.src = String(reader.result);
      };
      reader.readAsDataURL(file);
    });
  }

  async function handlePhotoFile(file) {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      showStudioMessage('Нужен файл-картинка: JPG, PNG или WebP.', 'error');
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      showStudioMessage('Фото слишком большое (больше 15 МБ). Выбери снимок поменьше.', 'error');
      return;
    }
    try {
      $('.js-photo-preview').innerHTML = '<span class="photo-placeholder"><span><b>Обрабатываем фото…</b></span></span>';
      const dataUrl = await downscaleImage(file);
      draft.steps[currentStepIndex].photo = dataUrl;
      saveDraft();
      renderPhotoPreview();
      renderStepList();
      showStudioMessage('Фото добавлено к шагу. Оно сохранится вместе с моделью.');
    } catch (error) {
      renderPhotoPreview();
      showStudioMessage(error.message || 'Не получилось загрузить фото.', 'error');
    }
  }

  // --- Сетка и кисти ---------------------------------------------------------
  function colorName() {
    return PALETTE[currentColor]?.name || currentColor;
  }

  function clearHover() {
    gridEl.querySelectorAll('.is-hover, .is-blocked').forEach((cell) => cell.classList.remove('is-hover', 'is-blocked'));
    gridEl.querySelector('.studio-hover-ghost')?.remove();
    applyIdleMessage();
  }

  function applyIdleMessage() {
    const text = idleMessage || defaultIdleMessage();
    placementEl.textContent = text;
    placementEl.dataset.tone = 'idle';
  }

  function defaultIdleMessage() {
    if (needsBase()) return 'Нажми на любую клетку — основа встанет на своё место.';
    return 'Наведи курсор на клетку или коснись её, чтобы поставить выбранную деталь.';
  }

  function renderBrush() {
    const baseMode = needsBase();
    const inventoryItem = !baseMode && brushMode === 'inventory' ? currentInventoryItem() : null;
    const inventoryFootprint = inventoryItem ? currentInventoryFootprint() : null;
    const part = baseMode
      ? { kind: 'base', w: draft.grid.width, d: draft.grid.depth, color: currentColor }
      : inventoryItem && inventoryFootprint
        ? inventoryPartView(inventoryItem, inventoryFootprint, partRot)
        : { kind: 'brick', w: brush.w, d: brush.d, color: currentColor };
    let secondary;
    if (baseMode) {
      secondary = `${colorName()} · первая деталь шага 1`;
    } else if (inventoryItem && inventoryFootprint) {
      const usage = inventoryUsageCounts().get(inventoryItem.id) || 0;
      const spare = inventoryItem.spareQuantity > 0 ? ` · +${inventoryItem.spareQuantity} запас` : '';
      secondary =
        `${colorLabel(inventoryItem.color.name)} · ${inventoryItem.shapeLabel} · ${inventoryFootprint.w}×${inventoryFootprint.d} · ` +
        `поворот ${rotationDegrees(partRot)}° · в наборе ×${inventoryItem.quantity}${spare}` +
        `${usage ? ` · в модели ${usage}` : ''} · уровень ${currentLayer}`;
    } else {
      secondary = `${colorName()} · уровень ${currentLayer}`;
    }
    $('.js-brush-preview').innerHTML = `
      ${brickChip(part)}
      <span class="brush-preview-copy">
        <b>${escapeHtml(describePart(part))}</b>
        <small>${escapeHtml(secondary)}</small>
      </span>`;
    root.querySelectorAll('[data-color]').forEach((button) => {
      const active = button.dataset.color === currentColor;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    $('.js-color-name').textContent = `— ${colorName()}`;
    if (brushMode === 'generic') {
      $('#studio-brick-w').value = String(brush.w);
      $('#studio-brick-d').value = String(brush.d);
    }
    const genericDisabled = baseMode || brushMode !== 'generic';
    $('#studio-brick-w').disabled = genericDisabled;
    $('#studio-brick-d').disabled = genericDisabled;
    $('.js-swap-size').disabled = genericDisabled;
    $('.js-reset-brush').disabled = genericDisabled || (brush.w === 2 && brush.d === 4);
    const rotateBtn = $('.js-rotate-part');
    if (rotateBtn) {
      rotateBtn.disabled = baseMode || brushMode !== 'inventory' || !inventoryItem;
      const label = rotateBtn.querySelector('.js-rotation-label');
      if (label) label.textContent = `${rotationDegrees(partRot)}°`;
    }
    syncBrushModeUi();
    syncInventoryPalette();
  }

  function renderLayerControls() {
    currentLayer = Math.max(needsBase() ? 0 : 1, Math.min(MAX_LAYER, currentLayer));
    const min = needsBase() ? 0 : 1;
    $('#studio-layer-down').disabled = currentLayer <= min;
    $('#studio-layer-up').disabled = currentLayer >= MAX_LAYER;
    $('.js-layer-label').textContent = currentLayer === 0 ? 'Уровень 0 · основа' : `Уровень ${currentLayer}`;
    $('.js-layer-hint').textContent =
      currentLayer === 0
        ? 'Тонкая пластина-основа под всю модель'
        : currentLayer === 1
          ? '1-й ряд над основой'
          : `${currentLayer}-й ряд над основой`;
  }

  function createBrickOverlay(brick, extraClass = '') {
    const color = brickColorHex(brick);
    const def = brick.partId ? getPartGeometry(brick.partNumber) : null;
    const div = document.createElement('div');
    div.className = `studio-grid-brick ${extraClass}`;
    if (brick.partId) {
      div.classList.add('studio-grid-brick--part');
      if (def) {
        div.classList.add(`is-shape-${def.shape}`);
        if (def.studs === false) div.classList.add('has-no-studs');
        if (['round-brick', 'round-plate', 'round-tile'].includes(def.shape) && brick.w === brick.d) {
          div.classList.add('is-round-footprint');
        }
      }
      div.dataset.partId = brick.partId;
      div.dataset.rot = String(brick.rot || 0);
    }
    div.style.gridColumn = `${brick.x + 1} / span ${brick.w}`;
    div.style.gridRow = `${brick.z + 1} / span ${brick.d}`;
    div.style.setProperty('--brick-color', color);
    div.style.setProperty('--brick-light', shade(color, 14));
    div.style.setProperty('--brick-dark', shade(color, -18));
    div.style.setProperty('--brick-cols', String(brick.w));
    div.style.setProperty('--brick-rows', String(brick.d));
    const studCount = def && def.studs === false ? 0 : brick.w * brick.d;
    div.innerHTML = `<span class="studio-grid-brick-studs">${'<i></i>'.repeat(studCount)}</span>`;
    return div;
  }

  function renderGrid() {
    const { width, depth } = draft.grid;
    currentLayer = Math.max(needsBase() ? 0 : 1, Math.min(MAX_LAYER, currentLayer));
    gridEl.style.aspectRatio = `${width} / ${depth}`;
    gridEl.style.setProperty('--gw', String(width));
    gridEl.style.setProperty('--gd', String(depth));
    gridEl.innerHTML = '';

    const support = new Set();
    if (currentLayer >= 1) {
      for (const step of draft.steps) {
        for (const brick of step.add) {
          if (brick.y !== currentLayer - 1) continue;
          for (let dx = 0; dx < brick.w; dx += 1) {
            for (let dz = 0; dz < brick.d; dz += 1) support.add(`${brick.x + dx},${brick.z + dz}`);
          }
        }
      }
    }

    for (let z = 0; z < depth; z += 1) {
      for (let x = 0; x < width; x += 1) {
        const cell = document.createElement('button');
        cell.type = 'button';
        cell.className = 'studio-cell';
        cell.dataset.x = String(x);
        cell.dataset.z = String(z);
        // Явная позиция важна: иначе CSS Grid сначала размещает наложенные
        // кирпичики с явными координатами и выталкивает клетки в пустые ряды.
        cell.style.gridColumn = `${x + 1}`;
        cell.style.gridRow = `${z + 1}`;
        cell.setAttribute('aria-label', `Клетка ${x + 1} по горизонтали, ${z + 1} по глубине`);
        if (support.has(`${x},${z}`)) cell.classList.add('has-support');
        gridEl.append(cell);
      }
    }

    const currentBricks = draft.steps[currentStepIndex].add.filter((brick) => brick.y === currentLayer);
    for (const brick of currentBricks) {
      const overlay = createBrickOverlay(brick, brick.kind === 'base' ? 'is-base' : '');
      const rotation = brick.partId ? ` · поворот ${rotationDegrees(brick.rot || 0)}°` : '';
      overlay.title = `${describePart({ ...brick, kind: brick.kind || 'brick' })} · ${brickColorName(brick)}${rotation}`;
      gridEl.append(overlay);
    }
    gridEl.classList.toggle('is-base-mode', needsBase());
  }

  function candidateAt(x, z) {
    if (needsBase()) {
      return { kind: 'base', color: currentColor, x: 0, z: 0, y: 0, w: draft.grid.width, d: draft.grid.depth };
    }
    if (brushMode === 'inventory') {
      const item = currentInventoryItem();
      if (item) {
        const footprint = footprintForRotation(item.geometry, partRot);
        return inventoryPartView(item, footprint, partRot, { x, z, y: currentLayer });
      }
    }
    return { color: currentColor, x, z, y: currentLayer, w: brush.w, d: brush.d };
  }

  function placementMessageFor(candidate, result) {
    if (!result.ok) return result.message;
    if (candidate.kind === 'base') {
      return `Основа ${candidate.w}×${candidate.d} встанет первой деталью шага 1. Нажми на клетку, чтобы поставить.`;
    }
    const candidateColor = isInventoryPart(candidate) ? brickColorName(candidate) : colorName();
    return `Можно ставить: ${describePart({ ...candidate, kind: 'brick' }).toLowerCase()}, ${candidateColor.toLowerCase()}, уровень ${candidate.y}. Соединение — ${formatStuds(result.supportCells.length)}.`;
  }

  function updateHover(x, z) {
    if (x < 0 || z < 0 || x >= draft.grid.width || z >= draft.grid.depth) return;
    lastHoverCell = { x, z };
    gridEl.querySelectorAll('.is-hover, .is-blocked').forEach((cell) => cell.classList.remove('is-hover', 'is-blocked'));
    gridEl.querySelector('.studio-hover-ghost')?.remove();

    const candidate = candidateAt(x, z);
    const result = checkPlacement(draft, currentStepIndex, candidate);
    const ghost = createBrickOverlay(candidate, `studio-hover-ghost ${result.ok ? 'is-valid' : 'is-invalid'}`);
    gridEl.append(ghost);
    for (let dx = 0; dx < candidate.w; dx += 1) {
      for (let dz = 0; dz < candidate.d; dz += 1) {
        const cell = gridEl.querySelector(`.studio-cell[data-x="${candidate.x + dx}"][data-z="${candidate.z + dz}"]`);
        if (cell) cell.classList.add(result.ok ? 'is-hover' : 'is-blocked');
      }
    }
    placementEl.textContent = placementMessageFor(candidate, result);
    placementEl.dataset.tone = result.ok ? 'ok' : 'error';
  }

  function placeAt(x, z) {
    const candidate = candidateAt(x, z);
    const result = checkPlacement(draft, currentStepIndex, candidate);
    if (!result.ok) {
      idleMessage = result.message;
      placementEl.textContent = result.message;
      placementEl.dataset.tone = 'error';
      gridEl.classList.remove('is-shake');
      void gridEl.offsetWidth;
      gridEl.classList.add('is-shake');
      return;
    }
    let brick;
    if (candidate.kind === 'base') {
      brick = { kind: 'base', color: candidate.color, x: 0, z: 0, y: 0, w: candidate.w, d: candidate.d };
    } else if (isInventoryPart(candidate)) {
      brick = {
        partId: candidate.partId,
        partNumber: candidate.partNumber,
        name: candidate.name,
        colorId: String(candidate.colorId),
        colorName: candidate.colorName,
        colorHex: candidate.colorHex,
        transparent: Boolean(candidate.transparent),
        rot: Number.isInteger(candidate.rot) ? candidate.rot : 0,
        x: candidate.x,
        z: candidate.z,
        y: candidate.y,
        w: candidate.w,
        d: candidate.d
      };
    } else {
      brick = { color: candidate.color, x: candidate.x, z: candidate.z, y: candidate.y, w: candidate.w, d: candidate.d };
    }
    draft.steps[currentStepIndex].add.push(brick);
    // После перерисовки сетки курсор может остаться над той же клеткой.
    // Не показываем для неё ошибку «здесь уже стоит деталь», пока курсор не сдвинется.
    suppressHoverCell = { x, z };
    if (brick.kind === 'base') {
      currentLayer = 1;
      idleMessage = 'Основа готова! Выбери цвет и поставь первый кирпичик на уровень 1.';
    } else {
      const placedColor = isInventoryPart(brick) ? brickColorName(brick) : colorName();
      idleMessage = `Поставлено: ${describePart({ ...brick, kind: 'brick' }).toLowerCase()}, ${placedColor.toLowerCase()}, уровень ${brick.y}. Соединение — ${formatStuds(result.supportCells.length)}.`;
    }
    lastHoverCell = null;
    saveDraft();
    renderAll();
    if (brick.kind !== 'base') showStudioMessage(`Деталь добавлена. Соединение — ${formatStuds(result.supportCells.length)}.`);
  }

  function removeBrick(index) {
    const step = draft.steps[currentStepIndex];
    if (!step.add[index]) return;
    const candidate = clone(draft);
    candidate.steps[currentStepIndex].add.splice(index, 1);
    const result = validateCandidate(candidate);
    if (!result.ok) {
      showStudioMessage(`Нельзя убрать деталь: ${cleanErrorText(result.errors[0])}`, 'error');
      return;
    }
    step.add.splice(index, 1);
    idleMessage = 'Деталь убрана.';
    lastHoverCell = null;
    saveDraft();
    renderAll();
    showStudioMessage('Деталь убрана.');
  }

  function renderBrickList() {
    const step = draft.steps[currentStepIndex];
    $('.js-step-bricks-count').textContent = `${step.add.length} ${pieceWord(step.add.length)}`;
    const list = $('.js-brick-list');
    if (step.add.length === 0) {
      list.innerHTML = `<li class="studio-bricks-empty">${icon('info')} В этом шаге пока нет деталей. ${needsBase() ? 'Начни с основы на уровне 0.' : 'Поставь первую деталь на сетке.'}</li>`;
      return;
    }
    list.innerHTML = step.add
      .map((brick, index) => {
        const normalized = normalizeBrick(brick);
        const part = { kind: normalized.kind, w: normalized.w, d: normalized.d, color: normalized.color, count: 1 };
        if (normalized.partId) {
          Object.assign(part, {
            partId: normalized.partId,
            partNumber: normalized.partNumber,
            name: normalized.name,
            colorId: normalized.colorId,
            colorName: normalized.colorName,
            colorHex: normalized.colorHex,
            transparent: normalized.transparent,
            rot: normalized.rot,
            shape: getPartGeometry(normalized.partNumber)?.shape
          });
        }
        const colorNameText = brickColorName(part);
        const extra = normalized.partId
          ? ` · № ${normalized.partNumber} · поворот ${rotationDegrees(normalized.rot)}°`
          : '';
        return `
          <li class="studio-brick-row" data-part-id="${escapeHtml(normalized.partId || '')}">
            <span class="studio-brick-order">${index + 1}</span>
            ${brickChip(part)}
            <span class="studio-brick-info">
              <b>${escapeHtml(describePart(part))}</b>
              <small>${escapeHtml(colorNameText)}${escapeHtml(extra)} · уровень ${brick.y} · клетка (${brick.x + 1}, ${brick.z + 1})</small>
            </span>
            <button class="icon-btn" type="button" data-remove-brick="${index}" aria-label="Убрать деталь ${index + 1}" title="Убрать деталь">${icon('trash')}</button>
          </li>`;
      })
      .join('');
  }

  function renderAll({ syncEditor = false } = {}) {
    currentLayer = Math.max(needsBase() ? 0 : 1, Math.min(MAX_LAYER, currentLayer));
    renderStepList();
    if (syncEditor) syncStepEditor();
    renderLayerControls();
    renderBrush();
    renderGrid();
    renderBrickList();
    populateMetaInputs();
    updatePreview();
    applyIdleMessage();
    if (lastHoverCell) {
      const { x, z } = lastHoverCell;
      if (x < draft.grid.width && z < draft.grid.depth) updateHover(x, z);
      else lastHoverCell = null;
    }
  }

  // --- Экспорт и сохранение --------------------------------------------------
  function downloadModel(model) {
    const blob = new Blob([JSON.stringify(model, null, 2) + '\n'], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${model.id}.json`;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  function setBusy(value) {
    busy = value;
    root.querySelectorAll('.js-save-model, .js-download-json').forEach((button) => {
      button.disabled = value;
    });
    $('.js-save-label').textContent = value ? 'Сохраняем…' : 'Добавить в картотеку';
  }

  function handleDownload() {
    const { model, validation } = validateForExport();
    if (!validation.ok) {
      renderExportErrors(validation.errors);
      showStudioMessage('JSON пока не готов: исправь ошибки в списке.', 'error');
      return;
    }
    renderExportErrors([]);
    downloadModel(model);
    showStudioMessage(`Файл ${model.id}.json скачан. Вставь объект в массив models файла public/data/models.json.`);
  }

  async function handleSave() {
    if (busy) return;
    const { model, validation } = validateForExport();
    if (!validation.ok) {
      renderExportErrors(validation.errors);
      showStudioMessage('Модель пока не прошла проверку. Исправь ошибки в списке.', 'error');
      return;
    }
    renderExportErrors([]);
    setBusy(true);
    let offline = false;
    try {
      const response = await fetch('./api/studio/models', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(model)
      });
      if (response.status === 404 || response.status === 405 || response.status === 501) {
        offline = true;
      } else {
        const data = await response.json().catch(() => ({}));
        if (!response.ok) {
          renderExportErrors([data.error || `Сервер ответил ошибкой ${response.status}.`]);
          showStudioMessage(data.error || 'Не удалось сохранить модель.', 'error');
          return;
        }
        preserveDraftOnDispose = false;
        try {
          localStorage.removeItem(STORAGE_KEY);
        } catch {
          // ignore
        }
        if (previewViewer) {
          previewViewer.dispose();
          previewViewer = null;
        }
        await ctx.reloadLibrary();
        ctx.toast('Модель добавлена в картотеку!');
        ctx.navigate(`#/model/${encodeURIComponent(model.id)}/1`);
        return;
      }
    } catch {
      offline = true;
    } finally {
      if (!offline) setBusy(false);
    }

    if (offline) {
      downloadModel(model);
      renderExportErrors([]);
      showStudioMessage(
        'Сервер сохранения недоступен, поэтому JSON скачан. Добавь объект в массив models файла public/data/models.json — модель появится в картотеке.',
        'info'
      );
      setBusy(false);
    }
  }

  function resetDraft() {
    window.clearTimeout(resetTimer);
    resetArmed = false;
    $('.js-reset-label').textContent = 'Сбросить черновик';
    draft = createEmptyDraft();
    currentStepIndex = 0;
    currentColor = 'orange';
    brush = { w: 2, d: 4 };
    brushMode = 'generic';
    partRot = 0;
    currentInventoryId = null;
    if (inventoryLoadState === 'ready') {
      ensureInventorySelection();
      renderInventoryPalette();
    }
    currentLayer = 0;
    lastHoverCell = null;
    suppressHoverCell = null;
    idleMessage = '';
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore
    }
    if (previewViewer) previewViewer.clear();
    populateMetaInputs();
    renderAll({ syncEditor: true });
    renderExportErrors([]);
    showStudioMessage('Черновик очищен. Можно начинать новую модель.');
  }

  // --- События ---------------------------------------------------------------
  const onClick = (event) => {
    if (busy) return;
    const target = event.target;

    const modeTab = target.closest('[data-brush-mode]');
    if (modeTab) {
      setBrushMode(modeTab.dataset.brushMode);
      return;
    }
    const partOption = target.closest('[data-inventory-part]');
    if (partOption) {
      if (inventoryLoadState === 'ready') {
        currentInventoryId = partOption.dataset.inventoryPart;
        partRot = 0;
        brushMode = 'inventory';
        lastHoverCell = null;
        suppressHoverCell = null;
        idleMessage = '';
        renderAll();
      }
      return;
    }
    if (target.closest('.js-rotate-part')) {
      if (brushMode === 'inventory' && currentInventoryItem()) {
        partRot = (partRot + 1) % 4;
        renderBrush();
        if (lastHoverCell) updateHover(lastHoverCell.x, lastHoverCell.z);
        else {
          clearHover();
          applyIdleMessage();
        }
      }
      return;
    }
    const select = target.closest('[data-select-step]');
    if (select) {
      selectStep(Number.parseInt(select.dataset.selectStep, 10));
      return;
    }
    const removeStepBtn = target.closest('[data-remove-step]');
    if (removeStepBtn) {
      removeStep(Number.parseInt(removeStepBtn.dataset.removeStep, 10));
      return;
    }
    const removeBrickBtn = target.closest('[data-remove-brick]');
    if (removeBrickBtn) {
      removeBrick(Number.parseInt(removeBrickBtn.dataset.removeBrick, 10));
      return;
    }
    const colorBtn = target.closest('[data-color]');
    if (colorBtn) {
      currentColor = colorBtn.dataset.color;
      if (brushMode !== 'generic') {
        brushMode = 'generic';
        lastHoverCell = null;
        suppressHoverCell = null;
        idleMessage = '';
        renderAll();
        return;
      }
      renderBrush();
      if (lastHoverCell) updateHover(lastHoverCell.x, lastHoverCell.z);
      return;
    }
    const layerBtn = target.closest('[data-layer-delta]');
    if (layerBtn) {
      const delta = Number.parseInt(layerBtn.dataset.layerDelta, 10);
      const min = needsBase() ? 0 : 1;
      currentLayer = Math.max(min, Math.min(MAX_LAYER, currentLayer + delta));
      lastHoverCell = null;
      suppressHoverCell = null;
      idleMessage = '';
      renderLayerControls();
      renderBrush();
      renderGrid();
      renderBrickList();
      applyIdleMessage();
      return;
    }
    if (target.closest('#studio-step-add')) {
      addStep();
      return;
    }
    if (target.closest('.js-swap-size')) {
      brush = { w: brush.d, d: brush.w };
      renderBrush();
      if (lastHoverCell) updateHover(lastHoverCell.x, lastHoverCell.z);
      return;
    }
    if (target.closest('.js-reset-brush')) {
      brush = { w: 2, d: 4 };
      renderBrush();
      if (lastHoverCell) updateHover(lastHoverCell.x, lastHoverCell.z);
      return;
    }
    if (target.closest('.js-photo-remove')) {
      draft.steps[currentStepIndex].photo = null;
      $('#studio-photo').value = '';
      saveDraft();
      renderPhotoPreview();
      renderStepList();
      showStudioMessage('Фото убрано из шага.');
      return;
    }
    if (target.closest('#studio-reset')) {
      if (!resetArmed) {
        resetArmed = true;
        $('.js-reset-label').textContent = 'Точно сбросить?';
        showStudioMessage('Нажми «Точно сбросить?» ещё раз, чтобы очистить черновик.');
        resetTimer = window.setTimeout(() => {
          resetArmed = false;
          const label = $('.js-reset-label');
          if (label) label.textContent = 'Сбросить черновик';
        }, 3500);
      } else {
        resetDraft();
      }
      return;
    }
    if (target.closest('.js-download-json')) {
      handleDownload();
      return;
    }
    if (target.closest('.js-save-model')) {
      handleSave();
    }
  };

  const onGridPointerOver = (event) => {
    const cell = event.target.closest('.studio-cell');
    if (!cell || !gridEl.contains(cell)) return;
    const x = Number.parseInt(cell.dataset.x, 10);
    const z = Number.parseInt(cell.dataset.z, 10);
    if (suppressHoverCell) {
      if (suppressHoverCell.x === x && suppressHoverCell.z === z) return;
      suppressHoverCell = null;
    }
    if (lastHoverCell && lastHoverCell.x === x && lastHoverCell.z === z) return;
    updateHover(x, z);
  };

  const onGridPointerLeave = () => {
    suppressHoverCell = null;
    lastHoverCell = null;
    clearHover();
  };

  const onGridFocusIn = (event) => {
    const cell = event.target.closest('.studio-cell');
    if (!cell) return;
    const x = Number.parseInt(cell.dataset.x, 10);
    const z = Number.parseInt(cell.dataset.z, 10);
    if (suppressHoverCell && suppressHoverCell.x === x && suppressHoverCell.z === z) return;
    suppressHoverCell = null;
    updateHover(x, z);
  };

  const onGridFocusOut = (event) => {
    if (event.relatedTarget && gridEl.contains(event.relatedTarget)) return;
    // suppressHoverCell не сбрасываем: при перерисовке сетки фокус теряется
    // у только что нажатой клетки, и без этого снова появлялась бы ошибка «занято».
    lastHoverCell = null;
    clearHover();
  };

  const onGridClick = (event) => {
    const cell = event.target.closest('.studio-cell');
    if (!cell || !gridEl.contains(cell)) return;
    placeAt(Number.parseInt(cell.dataset.x, 10), Number.parseInt(cell.dataset.z, 10));
  };

  // Статические поля.
  $('#studio-name').addEventListener('input', (event) => {
    draft.name = event.target.value;
    saveDraft();
    renderExportErrors([]);
  });
  $('#studio-subtitle').addEventListener('input', (event) => {
    draft.subtitle = event.target.value;
    saveDraft();
  });
  $('#studio-age').addEventListener('input', (event) => {
    draft.age = event.target.value;
    saveDraft();
  });
  $('#studio-description').addEventListener('input', (event) => {
    draft.description = event.target.value;
    saveDraft();
  });
  $('#studio-theme').addEventListener('change', (event) => {
    draft.theme = THEMES[event.target.value] ? event.target.value : 'sunset';
    saveDraft();
  });
  $('#studio-difficulty').addEventListener('change', (event) => {
    draft.difficulty = DIFFICULTIES[event.target.value] ? event.target.value : 'easy';
    saveDraft();
  });

  const onGridSizeChange = () => {
    if (hasBricks(draft)) {
      populateMetaInputs();
      return;
    }
    draft.grid = {
      width: Number.parseInt($('#studio-width').value, 10),
      depth: Number.parseInt($('#studio-depth').value, 10)
    };
    lastHoverCell = null;
    suppressHoverCell = null;
    idleMessage = '';
    saveDraft();
    renderAll();
    showStudioMessage(`Размер основы: ${draft.grid.width}×${draft.grid.depth}.`);
  };
  $('#studio-width').addEventListener('change', onGridSizeChange);
  $('#studio-depth').addEventListener('change', onGridSizeChange);

  $('#studio-step-title').addEventListener('input', (event) => {
    draft.steps[currentStepIndex].title = event.target.value;
    saveDraft();
    const b = stepListEl.querySelector(`[data-select-step="${currentStepIndex}"] b`);
    if (b) b.textContent = event.target.value.trim() || `Шаг ${currentStepIndex + 1}`;
    renderExportErrors([]);
  });
  $('#studio-step-hint').addEventListener('input', (event) => {
    draft.steps[currentStepIndex].hint = event.target.value;
    saveDraft();
  });
  $('#studio-photo').addEventListener('change', (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    handlePhotoFile(file);
  });

  $('#studio-brick-w').addEventListener('change', (event) => {
    brush.w = Math.max(1, Math.min(8, Number.parseInt(event.target.value, 10) || 1));
    renderBrush();
    if (lastHoverCell) updateHover(lastHoverCell.x, lastHoverCell.z);
  });
  $('#studio-brick-d').addEventListener('change', (event) => {
    brush.d = Math.max(1, Math.min(8, Number.parseInt(event.target.value, 10) || 1));
    renderBrush();
    if (lastHoverCell) updateHover(lastHoverCell.x, lastHoverCell.z);
  });

  $('#studio-inventory-search')?.addEventListener('input', () => renderInventoryPalette());
  $('#studio-inventory-category')?.addEventListener('change', () => renderInventoryPalette());

  root.addEventListener('click', onClick);
  gridEl.addEventListener('pointerover', onGridPointerOver);
  gridEl.addEventListener('pointerleave', onGridPointerLeave);
  gridEl.addEventListener('focusin', onGridFocusIn);
  gridEl.addEventListener('focusout', onGridFocusOut);
  gridEl.addEventListener('click', onGridClick);

  // Стартовая отрисовка.
  populateMetaInputs();
  renderAll({ syncEditor: true });
  loadStudioInventory();

  return {
    type: 'studio',
    dispose() {
      disposedStudio = true;
      if (preserveDraftOnDispose) saveDraft();
      window.clearTimeout(resetTimer);
      window.clearTimeout(messageTimer);
      if (previewViewer) {
        previewViewer.dispose();
        previewViewer = null;
      }
    }
  };
}
