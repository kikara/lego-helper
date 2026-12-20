import * as THREE from 'three';
import { PALETTE, DIFFICULTIES, countPieces, stepConnectionSummary, formatStepWord, formatPieceWord } from './geometry.js';
import {
  brickChip,
  difficultyStars,
  escapeHtml,
  formatStuds,
  icon,
  themeDoodle
} from './ui.js';
import { PreviewViewer } from './viewer.js';

function modelWord(count) {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return 'модель';
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'модели';
  return 'моделей';
}

export function coverUrl(model) {
  if (!model.cover) return null;
  return `./${String(model.cover).replace(/^\.?\//, '')}`;
}

function totalStuds(validation) {
  if (!validation?.ok) return 0;
  return validation.geometry.steps.reduce(
    (sum, _step, index) => sum + stepConnectionSummary(validation.geometry, index).studs,
    0
  );
}

function fallbackCoverMarkup(model) {
  const parts = [];
  for (let i = 0; i < 5; i += 1) {
    const color = Object.keys(PALETTE)[i % Object.keys(PALETTE).length];
    parts.push(brickChip({ kind: 'brick', w: 2, d: 2, color, count: 1 }).replace('brick-chip ', 'brick-chip fallback-brick '));
  }
  return `<div class="fallback-cover">${parts.join('')}</div>`;
}

function renderCard(model, validation, index) {
  const pieces = countPieces(model);
  const steps = model.steps.length;
  const studs = totalStuds(validation);
  const difficulty = DIFFICULTIES[model.difficulty] || DIFFICULTIES.easy;
  const url = coverUrl(model);
  const coverMarkup = url
    ? `<img class="card-cover-img" src="${escapeHtml(url)}" alt="Собранная 3D-модель «${escapeHtml(model.name)}»" width="1400" height="1400" ${index === 0 ? '' : 'loading="lazy"'} />`
    : `<canvas class="card-cover-canvas" aria-label="3D-модель «${escapeHtml(model.name)}»"></canvas>`;

  return `
    <article class="model-card" data-theme="${escapeHtml(model.theme)}" data-model-id="${escapeHtml(model.id)}" style="--card-delay:${index * 90}ms">
      <div class="card-art">
        ${themeDoodle(model.theme)}
        <span class="card-badge card-badge--difficulty">${difficultyStars(model.difficulty)} ${escapeHtml(difficulty.name)}</span>
        <span class="card-badge card-badge--age">${escapeHtml(model.age)}</span>
        <div class="card-cover ${url ? '' : 'is-live'}" data-cover-for="${escapeHtml(model.id)}">
          ${coverMarkup}
        </div>
        <div class="card-steps-chip">${icon('grid')} ${steps} ${formatStepWord(steps)}</div>
      </div>
      <div class="card-body">
        <span class="card-kicker">${escapeHtml(model.subtitle)}</span>
        <h3 class="card-title">${escapeHtml(model.name)}</h3>
        <p class="card-desc">${escapeHtml(model.description)}</p>
        <div class="card-meta">
          <span>${icon('sparkles')} ${pieces} ${formatPieceWord(pieces)}</span>
          <span>${icon('stud')} ${formatStuds(studs)}</span>
        </div>
        <button class="btn btn-card" type="button" data-open-model="${escapeHtml(model.id)}">
          <span>Собирать</span>
          ${icon('arrowRight')}
        </button>
      </div>
    </article>`;
}

export function createCatalogController(container, ctx) {
  const models = ctx.models;
  const featured = models.find((model) => model.id === 'fox') || models[0];
  const featuredCover = coverUrl(featured);
  const totalSteps = models.reduce((sum, model) => sum + model.steps.length, 0);
  const totalPieces = models.reduce((sum, model) => sum + countPieces(model), 0);

  container.innerHTML = `
    <div class="catalog-page">
      <section class="hero" aria-labelledby="hero-title">
        <div class="hero-copy">
          <span class="eyebrow eyebrow--pill"><span class="eyebrow-dot"></span> Пошаговая 3D-сборка для детей</span>
          <h1 id="hero-title">Собирай LEGO <span class="hero-highlight">без путаницы!</span></h1>
          <p class="hero-lead">Каждый шаг — как маленький мультик: деталь летит точно на место, а штырьки подсказывают, куда щёлкнуть. Выбирай модель и собирай с удовольствием!</p>
          <div class="hero-actions">
            <button class="btn btn-primary btn-lg" type="button" data-scroll="catalog">
              Выбрать модель ${icon('arrowDown')}
            </button>
            <button class="btn btn-ghost btn-lg" type="button" data-scroll="how">
              ${icon('play')} Как это работает
            </button>
          </div>
          <div class="hero-chips" aria-label="Коротко о приложении">
            <span>${icon('grid')} ${models.length} ${modelWord(models.length)} в картотеке</span>
            <span>${icon('sparkles')} ${totalSteps} ${formatStepWord(totalSteps)}</span>
            <span>${icon('hand')} 3D-поворот</span>
          </div>
        </div>

        <div class="hero-art" aria-label="Лисичка-путешественница — пример собранной модели">
          <span class="hero-ring" aria-hidden="true"></span>
          <div class="hero-blob" aria-hidden="true"></div>
          <span class="hero-spark hero-spark--1" aria-hidden="true">${icon('star')}</span>
          <span class="hero-spark hero-spark--2" aria-hidden="true">${icon('sparkles')}</span>
          <span class="hero-brick hero-brick--1" aria-hidden="true"><i></i><i></i><i></i><i></i></span>
          <span class="hero-brick hero-brick--2" aria-hidden="true"><i></i><i></i></span>
          <div class="hero-cover" data-hero-cover>
            ${
              featuredCover
                ? `<img src="${escapeHtml(featuredCover)}" alt="Собранная из кирпичиков лисичка" width="1400" height="1400" />`
                : fallbackCoverMarkup(featured)
            }
          </div>
          <div class="float-card float-card--step">
            <span class="float-icon">3</span>
            <span class="float-text"><b>Шаг 3 из ${featured.steps.length}</b><small>Деталь летит на место</small></span>
          </div>
          <div class="float-card float-card--click">
            <span class="float-icon float-icon--check">${icon('check')}</span>
            <span class="float-text"><b>Щёлк!</b><small>Штырьки соединились</small></span>
          </div>
          <div class="hero-sticker" aria-hidden="true"><span>3D</span><small>крути и смотри</small></div>
        </div>
      </section>

      <section class="catalog-section" id="catalog" aria-labelledby="catalog-title">
        <div class="section-heading">
          <div>
            <span class="eyebrow">Картотека моделей</span>
            <h2 id="catalog-title">Кого соберём сегодня?</h2>
          </div>
          <p>Выбирай любую модель — все шаги уже готовы. А если в книжке есть другая инструкция, добавь её через мастер по фото.</p>
        </div>
        <div class="model-grid">
          ${models.map((model, index) => renderCard(model, ctx.validations.get(model.id), index)).join('')}
        </div>
        <a class="inventory-promo" href="#/inventory">
          <span class="inventory-promo-icon">${icon('box')}</span>
          <span class="inventory-promo-copy">
            <span class="eyebrow">Инвентарь набора</span>
            <strong>LEGO Education WeDo 2.0 · 45300</strong>
            <small>280 деталей, 4 электронных модуля и 108 позиций — с поиском по номеру, цвету и категории.</small>
          </span>
          <span class="btn btn-ghost btn-sm inventory-promo-btn">Открыть инвентарь ${icon('arrowRight')}</span>
        </a>
        <div class="catalog-note">
          <span class="catalog-note-icon">${icon('info')}</span>
          <p><b>${totalPieces} ${formatPieceWord(totalPieces)}</b> в картотеке собраны из настоящих кирпичиков: у каждой детали есть размер, цвет, слой и реальные штырьки-опоры.</p>
        </div>
      </section>

      <section class="how-section" id="how" aria-labelledby="how-title">
        <div class="section-heading section-heading--center">
          <div>
            <span class="eyebrow">Как это работает</span>
            <h2 id="how-title">Три простых шага до «Ура!»</h2>
          </div>
        </div>
        <ol class="how-grid">
          <li class="how-card">
            <span class="how-number">1</span>
            <span class="how-icon how-icon--yellow">${icon('book')}</span>
            <h3>Выбери модель</h3>
            <p>В картотеке — лисичка, робот-садовник, кораблик и гоночная машина. Нажми на карточку, и откроется первый шаг.</p>
          </li>
          <li class="how-card">
            <span class="how-number">2</span>
            <span class="how-icon how-icon--coral">${icon('play')}</span>
            <h3>Смотри, как деталь летит</h3>
            <p>Призрак детали, стрелка и жёлтые колечки показывают место. Кирпичик щёлкает на штырьки — соединение готово!</p>
          </li>
          <li class="how-card">
            <span class="how-number">3</span>
            <span class="how-icon how-icon--teal">${icon('orbit')}</span>
            <h3>Крути 3D и собирай</h3>
            <p>Поворачивай модель пальцем или мышкой, повторяй анимацию и листай шаги большими стрелками.</p>
          </li>
        </ol>

        <div class="studio-banner">
          <div class="studio-banner-art" aria-hidden="true">
            <span class="studio-camera">${icon('camera')}</span>
            <span class="studio-photo studio-photo--back">${icon('image')}</span>
            <span class="studio-photo studio-photo--front">${icon('grid')}</span>
            <span class="studio-banner-spark">${icon('sparkles')}</span>
          </div>
          <div class="studio-banner-copy">
            <span class="eyebrow eyebrow--light">Для родителей и педагогов</span>
            <h2>Есть фото инструкции? Добавь свою модель!</h2>
            <p>Мастер по фото поможет вручную отметить детали на сетке, сам проверит каждое соединение и сохранит новую модель в картотеку. Без программирования.</p>
          </div>
          <a class="btn btn-light btn-lg" href="#/studio">Открыть мастер ${icon('arrowRight')}</a>
        </div>
      </section>
    </div>`;

  const previews = [];
  const cleanups = [];

  function mountLive(wrapper, model) {
    if (!wrapper || wrapper.dataset.liveMounted === '1') return;
    const validation = ctx.validations.get(model.id);
    if (!validation?.ok) return;
    wrapper.dataset.liveMounted = '1';
    wrapper.classList.add('is-live');
    wrapper.innerHTML = '<canvas class="card-cover-canvas"></canvas>';
    try {
      const viewer = new PreviewViewer(wrapper.querySelector('canvas'), {
        fov: 26,
        direction: new THREE.Vector3(0.7, 0.62, 1.24),
        marginX: 0.9,
        marginY: 0.88,
        shadowOpacity: 0.13
      });
      viewer.setModel(model, validation.geometry);
      previews.push(viewer);
    } catch (error) {
      console.warn('Не удалось создать 3D-превью:', error);
      wrapper.innerHTML = fallbackCoverMarkup(model);
    }
  }

  // Модели без готовой PNG-обложки получают живое 3D-превью из своих данных.
  for (const wrapper of container.querySelectorAll('.card-cover.is-live')) {
    const model = models.find((item) => item.id === wrapper.dataset.coverFor);
    if (model) mountLive(wrapper, model);
  }

  // Если файл обложки не найден, карточка не остаётся пустой.
  const onImageError = (event) => {
    const img = event.target;
    if (!(img instanceof HTMLImageElement)) return;
    const wrapper = img.closest('[data-cover-for], [data-hero-cover]');
    if (!wrapper) return;
    if (wrapper.matches('[data-cover-for]')) {
      const model = models.find((item) => item.id === wrapper.dataset.coverFor);
      if (model) {
        wrapper.dataset.liveMounted = '';
        mountLive(wrapper, model);
      }
    } else {
      wrapper.innerHTML = fallbackCoverMarkup(featured);
    }
  };
  container.addEventListener('error', onImageError, true);
  cleanups.push(() => container.removeEventListener('error', onImageError, true));

  const onClick = (event) => {
    const open = event.target.closest('[data-open-model]');
    if (open) {
      ctx.navigate(`#/model/${encodeURIComponent(open.dataset.openModel)}/1`);
      return;
    }
    const scroll = event.target.closest('[data-scroll]');
    if (scroll) {
      const target = container.querySelector(`#${scroll.dataset.scroll}`);
      if (target) {
        const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        target.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
      }
    }
  };
  container.addEventListener('click', onClick);
  cleanups.push(() => container.removeEventListener('click', onClick));

  return {
    type: 'catalog',
    dispose() {
      for (const cleanup of cleanups) cleanup();
      for (const viewer of previews) viewer.dispose();
      previews.length = 0;
    }
  };
}
