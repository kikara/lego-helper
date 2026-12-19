import './styles.css';
import { validateModel } from './geometry.js';
import { brandMark, escapeHtml, icon } from './ui.js';
import { createCatalogController } from './catalog.js';
import { createStepsController } from './steps.js';
import { createStudioController } from './studio.js';
import { createInventoryController } from './inventory.js';

const headerEl = document.getElementById('site-header');
const viewEl = document.getElementById('view');
const footerEl = document.getElementById('site-footer');
const overlayEl = document.getElementById('overlay-root');
const toastEl = document.getElementById('toast-root');

const state = {
  models: [],
  validations: new Map(),
  invalid: [],
  library: null,
  current: null,
  loadError: null,
  routeToken: 0
};

function modelWord(count) {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return 'модель';
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'модели';
  return 'моделей';
}

function showToast(message, kind = 'info') {
  const toast = document.createElement('div');
  toast.className = `toast toast--${kind}`;
  toast.innerHTML = `<span class="toast-icon">${icon(kind === 'error' ? 'info' : 'check')}</span><span>${escapeHtml(message)}</span>`;
  toastEl.append(toast);
  requestAnimationFrame(() => toast.classList.add('is-visible'));
  window.setTimeout(() => {
    toast.classList.remove('is-visible');
    window.setTimeout(() => toast.remove(), 320);
  }, 3400);
}

async function reloadLibrary() {
  try {
    const response = await fetch('./data/models.json', { cache: 'no-store' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const library = await response.json();
    state.library = library;
    state.models = [];
    state.validations = new Map();
    state.invalid = [];
    for (const model of Array.isArray(library.models) ? library.models : []) {
      const validation = validateModel(model);
      if (validation.ok) {
        state.models.push(model);
        state.validations.set(model.id, validation);
      } else {
        state.invalid.push({ model, errors: validation.errors });
        console.warn(`Модель «${model?.name || model?.id}» пропущена:`, validation.errors);
      }
    }
    state.loadError = null;
  } catch (error) {
    state.loadError = error.message || String(error);
    state.models = [];
    state.validations = new Map();
  }
}

const ctx = {
  get models() {
    return state.models;
  },
  get validations() {
    return state.validations;
  },
  navigate(hash) {
    if (window.location.hash === hash) handleRoute();
    else window.location.hash = hash;
  },
  async reloadLibrary() {
    await reloadLibrary();
    state.routeToken += 1;
  },
  toast(message, kind = 'info') {
    showToast(message, kind);
  }
};

function parseHash() {
  const hash = window.location.hash || '#/';
  if (hash === '#catalog' || hash === '#how') {
    return { name: 'catalog', scrollTo: hash.slice(1) };
  }
  const clean = hash.replace(/^#\/?/, '');
  const parts = clean.split('/').filter(Boolean).map((part) => decodeURIComponent(part));
  if (parts[0] === 'model' && parts[1]) {
    const rawStep = Number.parseInt(parts[2] || '1', 10);
    return { name: 'step', modelId: parts[1], step: Number.isFinite(rawStep) ? Math.max(0, rawStep - 1) : 0 };
  }
  if (parts[0] === 'studio') return { name: 'studio' };
  if (parts[0] === 'inventory') return { name: 'inventory' };
  return { name: 'catalog' };
}

function renderHeader(route) {
  const isCatalog = route.name === 'catalog';
  headerEl.innerHTML = `
    <div class="header-inner">
      <a class="brand" href="#/" aria-label="LEGO Helper — на главную">
        ${brandMark()}
        <span class="brand-text">
          <span class="brand-name">LEGO <em>Helper</em></span>
          <span class="brand-tag">собираем с удовольствием</span>
        </span>
      </a>
      <nav class="main-nav" aria-label="Основная навигация">
        ${
          isCatalog
            ? `<button class="nav-link nav-link--optional" type="button" data-header-scroll="catalog">Картотека</button>
               <button class="nav-link nav-link--optional" type="button" data-header-scroll="how">Как собрать</button>`
            : `<a class="nav-link nav-link--optional" href="#/">Картотека</a>`
        }
        <a class="nav-link nav-link--optional ${route.name === 'inventory' ? 'is-active' : ''}" href="#/inventory" ${route.name === 'inventory' ? 'aria-current="page"' : ''}>Набор 45300</a>
        <a class="btn btn-nav ${route.name === 'studio' ? 'is-active' : ''}" href="#/studio" ${route.name === 'studio' ? 'aria-current="page"' : ''}>
          ${icon('camera')}<span>Мастер по фото</span>
        </a>
      </nav>
    </div>`;

  for (const button of headerEl.querySelectorAll('[data-header-scroll]')) {
    button.addEventListener('click', () => {
      const target = document.getElementById(button.dataset.headerScroll);
      if (!target) return;
      const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      target.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
    });
  }
}

function renderFooter(route) {
  const hide = route.name === 'step';
  footerEl.hidden = hide;
  if (hide) return;
  footerEl.innerHTML = `
    <div class="footer-inner">
      <div class="footer-brand">
        ${brandMark('brand-mark--small')}
        <div>
          <b>LEGO Helper</b>
          <span>Пошаговая 3D-сборка для маленьких строителей</span>
        </div>
      </div>
      <div class="footer-links">
        <a href="#/">Картотека</a>
        <a href="#/inventory">Набор 45300</a>
        <a href="#/studio">Мастер по фото</a>
        <span>Работает локально · Three.js · JSON-картотека</span>
      </div>
    </div>`;
}

function renderLoading() {
  viewEl.innerHTML = `
    <div class="loading-screen" role="status">
      <span class="loading-brick">${brandMark('brand-mark--loading')}</span>
      <p>Достаём кирпичики из коробки…</p>
    </div>`;
}

function renderLoadError() {
  viewEl.innerHTML = `
    <div class="error-screen">
      <span class="error-emoji">🧱</span>
      <h1>Не получилось открыть картотеку</h1>
      <p>Файл <code>data/models.json</code> не загрузился${state.loadError ? `: ${escapeHtml(state.loadError)}` : ''}.</p>
      <p class="error-hint">Проверь, что сервер запущен командой <code>npm start</code>, и обнови страницу.</p>
      <button class="btn btn-primary btn-lg" type="button" data-action="retry">${icon('replay')} Попробовать снова</button>
    </div>`;
  viewEl.querySelector('[data-action="retry"]')?.addEventListener('click', async () => {
    renderLoading();
    await reloadLibrary();
    await handleRoute();
  });
}

function renderNotFound(modelId) {
  viewEl.innerHTML = `
    <div class="error-screen">
      <span class="error-emoji">🔎</span>
      <h1>Такой модели пока нет</h1>
      <p>В картотеке не нашлось модели «${escapeHtml(modelId)}». Возможно, она была переименована или удалена.</p>
      <a class="btn btn-primary btn-lg" href="#/">${icon('arrowLeft')} Вернуться в картотеку</a>
    </div>`;
}

function disposeCurrent() {
  if (state.current?.dispose) {
    try {
      state.current.dispose();
    } catch (error) {
      console.error('Ошибка при закрытии экрана:', error);
    }
  }
  state.current = null;
  overlayEl.innerHTML = '';
  document.body.classList.remove('modal-open');
}

async function handleRoute() {
  const route = parseHash();
  const token = state.routeToken;

  if (!state.library && !state.loadError) return;

  if (route.name === 'step' && state.current?.type === 'step' && state.current.modelId === route.modelId) {
    document.body.dataset.route = 'step';
    renderHeader(route);
    renderFooter(route);
    state.current.showStep(route.step);
    return;
  }

  disposeCurrent();
  overlayEl.innerHTML = '';
  window.scrollTo({ top: 0, behavior: 'auto' });

  if (route.name === 'step') {
    const model = state.models.find((item) => item.id === route.modelId);
    const validation = state.validations.get(route.modelId);
    document.body.dataset.route = 'step';
    renderHeader(route);
    renderFooter(route);
    if (!model || !validation?.ok) {
      renderNotFound(route.modelId);
      return;
    }
    const controller = createStepsController(viewEl, ctx, { model, validation, initialStep: route.step });
    state.current = controller;
    return;
  }

  if (route.name === 'studio') {
    document.title = 'Мастер по фото — LEGO Helper';
    document.body.dataset.route = 'studio';
    renderHeader(route);
    renderFooter(route);
    const controller = createStudioController(viewEl, ctx);
    state.current = controller;
    return;
  }

  if (route.name === 'inventory') {
    document.title = 'Набор LEGO Education WeDo 2.0 (45300) — LEGO Helper';
    document.body.dataset.route = 'inventory';
    renderHeader(route);
    renderFooter(route);
    const controller = createInventoryController(viewEl, ctx);
    state.current = controller;
    return;
  }

  document.title = 'LEGO Helper — пошаговая 3D-сборка LEGO для детей';
  document.body.dataset.route = 'catalog';
  renderHeader(route);
  renderFooter(route);
  const controller = createCatalogController(viewEl, ctx);
  state.current = controller;
  if (route.scrollTo) {
    window.setTimeout(() => {
      document.getElementById(route.scrollTo)?.scrollIntoView({ behavior: 'auto', block: 'start' });
    }, 60);
  }
  if (state.invalid.length > 0) {
    showToast(`Пропущено моделей с ошибками в JSON: ${state.invalid.length}. Подробности — в консоли.`, 'error');
  }
  // Защита от устаревших асинхронных перезагрузок картотеки.
  if (token !== state.routeToken) return;
}

window.addEventListener('hashchange', () => {
  handleRoute();
});

async function init() {
  renderLoading();
  await reloadLibrary();
  if (state.models.length === 0) {
    if (state.loadError) renderLoadError();
    else renderLoadError();
    return;
  }
  await handleRoute();
}

init();
