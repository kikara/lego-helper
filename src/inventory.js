import {
  categoryLabel,
  colorLabel,
  filterInventoryItems,
  kindLabel,
  summarizeSelection,
  validateInventory
} from './inventory-core.js';
import { escapeHtml, formatPieceWord, icon } from './ui.js';

const ELECTRONIC_DETAILS = {
  '19071': {
    title: 'Смарт-хаб WeDo 2.0',
    description: 'Центральный контроллер набора: питание, Bluetooth-связь и управление моторами и датчиками.'
  },
  '21980': {
    title: 'Средний мотор WeDo 2.0',
    description: 'Приводит в движение механизмы, оси и колёса собранных моделей.'
  },
  '20841': {
    title: 'Датчик наклона WeDo 2.0',
    description: 'Реагирует на наклон и положение модели в пространстве.'
  },
  '20844': {
    title: 'Датчик движения WeDo 2.0',
    description: 'Замечает движущиеся объекты и препятствия перед собой.'
  }
};

function positionWord(count) {
  const mod10 = Math.abs(count) % 10;
  const mod100 = Math.abs(count) % 100;
  if (mod10 === 1 && mod100 !== 11) return 'позиция';
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'позиции';
  return 'позиций';
}

function swatchStyle(color) {
  if (!color?.hex) return '';
  return ` style="--swatch:${escapeHtml(color.hex)}"`;
}

function swatchClass(color, extra = '') {
  const classes = ['inventory-swatch'];
  if (extra) classes.push(extra);
  if (!color?.hex) classes.push('inventory-swatch--none');
  if (color?.transparent) classes.push('inventory-swatch--transparent');
  return classes.join(' ');
}

function renderElectronics(items) {
  return items
    .map((item) => {
      const details = ELECTRONIC_DETAILS[item.partNumber] || {};
      const title = details.title || item.name;
      return `
        <article class="electronic-card" data-electronic-part="${escapeHtml(item.partNumber)}">
          <span class="electronic-icon">${icon(item.partNumber === '19071' ? 'box' : 'bolt')}</span>
          <div class="electronic-copy">
            <span class="electronic-kicker">${escapeHtml(categoryLabel(item.category))} · № ${escapeHtml(item.partNumber)}</span>
            <h3>${escapeHtml(title)}</h3>
            ${details.description ? `<p>${escapeHtml(details.description)}</p>` : ''}
            <small>${escapeHtml(item.name)} · ${escapeHtml(colorLabel(item.color.name))}</small>
          </div>
          <span class="electronic-qty" aria-label="Количество: ${item.quantity}">×${item.quantity}</span>
        </article>`;
    })
    .join('');
}

function renderRow(item) {
  const colorName = colorLabel(item.color.name);
  const colorSource = item.color.name && item.color.name !== colorName ? ` (${item.color.name})` : '';
  const tags = [
    `<span class="inventory-tag">${escapeHtml(categoryLabel(item.category))}</span>`,
    `<span class="inventory-color-name">${escapeHtml(colorName)}${escapeHtml(colorSource)}</span>`
  ];
  if (item.electronic) tags.push(`<span class="inventory-tag inventory-tag--electronic">${icon('bolt')} Электроника</span>`);
  if (item.kind !== 'part') tags.push(`<span class="inventory-tag inventory-tag--kind">${escapeHtml(kindLabel(item.kind))}</span>`);
  return `
    <article class="inventory-row" role="listitem"
      data-item-id="${escapeHtml(item.id)}"
      data-part-number="${escapeHtml(item.partNumber)}"
      data-color-id="${escapeHtml(item.color.id)}"
      data-category="${escapeHtml(item.category)}"
      data-kind="${escapeHtml(item.kind)}"
      data-electronic="${item.electronic ? 'true' : 'false'}"
      data-quantity="${item.quantity}"
      data-spare-quantity="${item.spareQuantity}">
      <span class="${swatchClass(item.color)}"${swatchStyle(item.color)} aria-hidden="true"></span>
      <div class="inventory-row-main">
        <div class="inventory-row-title">
          <b>${escapeHtml(item.name)}</b>
          <span class="inventory-part-number">${escapeHtml(item.partNumber)}</span>
        </div>
        <div class="inventory-row-meta">${tags.join('')}</div>
      </div>
      <div class="inventory-qty">
        <span class="inventory-qty-main">×${item.quantity}</span>
        ${item.spareQuantity > 0 ? `<span class="inventory-qty-spare">+${item.spareQuantity} запас</span>` : ''}
      </div>
    </article>`;
}

function renderInventory(container, inventory, validation) {
  const { set, source, parts } = inventory;
  const electronics = parts.filter((item) => item.electronic);
  const categories = [...new Set(parts.map((item) => item.category))].sort((a, b) =>
    categoryLabel(a).localeCompare(categoryLabel(b), 'ru')
  );
  const colors = new Map();
  for (const item of parts) {
    if (!colors.has(String(item.color.id))) colors.set(String(item.color.id), item.color);
  }
  const sortedColors = [...colors.values()].sort((a, b) => colorLabel(a.name).localeCompare(colorLabel(b.name), 'ru'));

  const categoryOptions = categories
    .map((category) => {
      const count = parts.filter((item) => item.category === category).length;
      return `<option value="${escapeHtml(category)}">${escapeHtml(categoryLabel(category))} (${count})</option>`;
    })
    .join('');
  const colorOptions = sortedColors
    .map((color) => {
      const count = parts.filter((item) => String(item.color.id) === String(color.id)).length;
      return `<option value="${escapeHtml(color.id)}">${escapeHtml(colorLabel(color.name))} (${count})</option>`;
    })
    .join('');
  const sourceLinks = [source.setUrl, source.downloadUrl].filter(Boolean);

  container.innerHTML = `
    <div class="inventory-page" data-set-number="${escapeHtml(set.number)}">
      <section class="inventory-hero" aria-labelledby="inventory-title">
        <div class="inventory-hero-copy">
          <span class="eyebrow eyebrow--pill"><span class="eyebrow-dot"></span> Инвентарь набора</span>
          <h1 id="inventory-title">LEGO Education <span class="hero-highlight">WeDo 2.0</span><br />набор ${escapeHtml(set.number)}</h1>
          <p class="inventory-lead">Полный состав учебного набора ${escapeHtml(set.name)} (${set.year}): кирпичи, пластины, технические детали, электроника и запасные детали. Ищите нужную деталь по номеру, названию, категории или цвету.</p>
          <div class="inventory-stats" aria-label="Краткая сводка набора">
            <span class="inventory-stat"><b>${set.buildingQuantity}</b><small>деталей</small></span>
            <span class="inventory-stat"><b>${set.electronicModules}</b><small>электронных модуля</small></span>
            <span class="inventory-stat"><b>${set.uniqueLots}</b><small>${positionWord(set.uniqueLots)}</small></span>
            <span class="inventory-stat"><b>${set.spareQuantity}</b><small>запасных деталей</small></span>
          </div>
        </div>
        <aside class="inventory-hero-card" aria-label="Что входит в набор">
          <h2>Что в коробке</h2>
          <ul>
            <li>${set.buildingQuantity} деталей основного состава</li>
            <li>${set.storageQuantity} предмета хранения: контейнер, крышка и сортировочный лоток</li>
            <li>${set.stickerQuantity} лист наклеек</li>
            <li>${set.spareQuantity} запасных деталей сверх комплекта</li>
            <li>${set.electronicModules} электронных модуля: хаб, мотор и два датчика</li>
          </ul>
          <p class="inventory-hero-total"><b>${set.regularQuantity}</b> предметов основного комплекта · <b>${set.totalQuantity}</b> с запасными</p>
        </aside>
      </section>

      <section class="inventory-section" aria-labelledby="inventory-electronics-title">
        <div class="inventory-section-head">
          <div>
            <span class="eyebrow">Электроника</span>
            <h2 id="inventory-electronics-title">${set.electronicModules} электронных модуля набора</h2>
          </div>
          <p>Все модули белого цвета, по одному в комплекте. Они подключаются к смарт-хабу и оживляют собранные модели.</p>
        </div>
        <div class="electronics-grid">${renderElectronics(electronics)}</div>
      </section>

      <section class="inventory-section" aria-labelledby="inventory-parts-title">
        <div class="inventory-section-head">
          <div>
            <span class="eyebrow">Детали набора</span>
            <h2 id="inventory-parts-title">Полный состав: ${set.uniqueLots} ${positionWord(set.uniqueLots)}</h2>
          </div>
          <p>Позиции сгруппированы по номеру детали и цвету. В количестве указан основной комплект, а запасные детали отмечены отдельно.</p>
        </div>

        <div class="inventory-toolbar" role="search" aria-label="Поиск и фильтры инвентаря">
          <label class="inventory-field inventory-field--search" for="inventory-search">
            <span>Поиск</span>
            <span class="inventory-search-wrap">
              ${icon('search')}
              <input id="inventory-search" type="search" placeholder="Номер или название детали…" autocomplete="off" />
            </span>
          </label>
          <label class="inventory-field" for="inventory-category">
            <span>Категория</span>
            <select id="inventory-category">
              <option value="">Все категории (${categories.length})</option>
              ${categoryOptions}
            </select>
          </label>
          <label class="inventory-field" for="inventory-color">
            <span>Цвет</span>
            <select id="inventory-color">
              <option value="">Все цвета (${sortedColors.length})</option>
              ${colorOptions}
            </select>
          </label>
          <label class="inventory-field" for="inventory-kind">
            <span>Тип</span>
            <select id="inventory-kind">
              <option value="">Все позиции</option>
              <option value="part">Только детали</option>
              <option value="electronic">Только электроника</option>
              <option value="storage">Хранение</option>
              <option value="sticker">Наклейки</option>
            </select>
          </label>
          <button class="btn btn-soft inventory-reset" type="button" data-action="reset-filters">Сбросить</button>
        </div>

        <div class="inventory-result-bar">
          <p class="inventory-result" aria-live="polite"></p>
          <p class="inventory-source">
            Источник: ${escapeHtml(source.name)}, снимок ${escapeHtml(source.snapshot)}
            ${sourceLinks.length ? `· <a href="${escapeHtml(source.setUrl)}" target="_blank" rel="noopener noreferrer">карточка набора ${escapeHtml(set.number)}</a>` : ''}
          </p>
        </div>

        <div class="inventory-list" role="list">${parts.map(renderRow).join('')}</div>
        <div class="inventory-empty" hidden>
          <span class="inventory-empty-icon">${icon('search')}</span>
          <h3>Ничего не нашлось</h3>
          <p>Попробуйте изменить запрос или сбросить фильтры.</p>
        </div>
      </section>

      <p class="inventory-validation-note">${validation.ok ? 'Все позиции проверены: количества и итоги совпадают с источником.' : ''} LEGO® — товарный знак LEGO Group; проект учебный и не аффилирован с ней.</p>
    </div>`;

  const rows = [...container.querySelectorAll('.inventory-row')];
  const rowsById = new Map(rows.map((row) => [row.dataset.itemId, row]));
  const searchEl = container.querySelector('#inventory-search');
  const categoryEl = container.querySelector('#inventory-category');
  const colorEl = container.querySelector('#inventory-color');
  const kindEl = container.querySelector('#inventory-kind');
  const resetEl = container.querySelector('[data-action="reset-filters"]');
  const resultEl = container.querySelector('.inventory-result');
  const listEl = container.querySelector('.inventory-list');
  const emptyEl = container.querySelector('.inventory-empty');

  function applyFilters() {
    const filters = {
      search: searchEl.value,
      category: categoryEl.value,
      color: colorEl.value,
      kind: kindEl.value
    };
    const filtered = filterInventoryItems(parts, filters);
    const stats = summarizeSelection(filtered);
    const visibleIds = new Set(filtered.map((item) => item.id));
    for (const row of rows) row.hidden = !visibleIds.has(row.dataset.itemId);
    listEl.hidden = filtered.length === 0;
    emptyEl.hidden = filtered.length > 0;
    const total = parts.length;
    const spareText = stats.spareQuantity > 0 ? ` · ${stats.spareQuantity} запасных` : '';
    resultEl.textContent =
      filtered.length === total
        ? `Показаны все ${total} ${positionWord(total)} · ${stats.quantity} ${formatPieceWord(stats.quantity)}${spareText}`
        : `Показано ${stats.items} из ${total} ${positionWord(total)} · ${stats.quantity} ${formatPieceWord(stats.quantity)}${spareText}`;
    const hasFilters = Boolean(filters.search || filters.category || filters.color || filters.kind);
    resetEl.disabled = !hasFilters;
    return { filters, filtered, stats };
  }

  searchEl.addEventListener('input', applyFilters);
  categoryEl.addEventListener('change', applyFilters);
  colorEl.addEventListener('change', applyFilters);
  kindEl.addEventListener('change', applyFilters);
  resetEl.addEventListener('click', () => {
    searchEl.value = '';
    categoryEl.value = '';
    colorEl.value = '';
    kindEl.value = '';
    applyFilters();
    searchEl.focus();
  });

  applyFilters();

  return {
    type: 'inventory',
    // Для автотестов и отладки: текущее состояние фильтра всегда доступно в DOM.
    rowCount: rowsById.size
  };
}

export function createInventoryController(container, ctx) {
  let disposed = false;
  let cleanup = null;
  container.innerHTML = `
    <div class="loading-screen" role="status">
      <p>Достаём детали набора из коробки…</p>
    </div>`;

  async function load() {
    try {
      const response = await fetch('./data/inventory.json', { cache: 'no-store' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const inventory = await response.json();
      if (disposed) return;
      const validation = validateInventory(inventory);
      if (!validation.ok) {
        throw new Error(validation.errors.join(' '));
      }
      const controller = renderInventory(container, inventory, validation);
      if (disposed) {
        controller?.dispose?.();
        return;
      }
      cleanup = () => controller?.dispose?.();
    } catch (error) {
      if (disposed) return;
      container.innerHTML = `
        <div class="error-screen">
          <span class="error-emoji">🧱</span>
          <h1>Не получилось открыть инвентарь набора</h1>
          <p>Файл <code>data/inventory.json</code> не загрузился${error?.message ? `: ${escapeHtml(error.message)}` : ''}.</p>
          <button class="btn btn-primary btn-lg" type="button" data-action="retry-inventory">${icon('replay')} Попробовать снова</button>
        </div>`;
      container.querySelector('[data-action="retry-inventory"]')?.addEventListener('click', () => {
        if (disposed) return;
        container.innerHTML = '<div class="loading-screen" role="status"><p>Достаём детали набора из коробки…</p></div>';
        load();
      });
    }
  }

  load();

  return {
    type: 'inventory',
    dispose() {
      disposed = true;
      cleanup?.();
      cleanup = null;
    }
  };
}
