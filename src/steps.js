import {
  DIFFICULTIES,
  countPieces,
  formatPieceWord,
  formatStepWord,
  getStepParts,
  stepConnectionSummary
} from './geometry.js';
import {
  escapeHtml,
  formatStuds,
  icon,
  partMarkup,
  studWord,
  themeDoodle
} from './ui.js';
import { StepViewer } from './viewer.js';
import { coverUrl } from './catalog.js';

const TIPS = [
  'Секрет: цветные колечки показывают штырьки, на которые встанет новая деталь.',
  'Крути модель пальцем или мышкой — так видно, где спрятались штырьки-опоры.',
  'Нажми «Повторить», если хочешь ещё раз посмотреть, как деталь щёлкает на место.',
  'Жёлтые колечки — это места настоящего соединения. Без опоры деталь бы не держалась!',
  'Сначала рассмотри призрак детали и стрелку «Сюда!», а потом следи за полётом.'
];

function plural(count, one, few, many) {
  const mod10 = Math.abs(count) % 10;
  const mod100 = Math.abs(count) % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

function connectionLabel(studs) {
  return `${studs} ${studWord(studs)} ${studs === 1 ? 'соединится' : 'соединятся'}`;
}

export function createStepsController(container, ctx, { model, validation, initialStep = 0 }) {
  const geometry = validation.geometry;
  const steps = model.steps;
  const totalSteps = steps.length;
  const totalPieces = countPieces(model);
  const totalStuds = geometry.steps.reduce(
    (sum, _step, index) => sum + stepConnectionSummary(geometry, index).studs,
    0
  );
  const cover = coverUrl(model);
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const difficulty = DIFFICULTIES[model.difficulty] || DIFFICULTIES.easy;

  let currentStep = -1;
  let viewer = null;
  let viewerFailed = false;
  let finishOpen = false;
  let clickBadgeTimer = 0;
  let overlayHideTimer = 0;
  let lastFocused = null;

  container.innerHTML = `
    <section class="step-view" data-theme="${escapeHtml(model.theme)}" aria-label="Сборка модели «${escapeHtml(model.name)}»">
      <div class="step-head">
        <div class="step-head-left">
          <a class="back-link" href="#/" aria-label="Вернуться в картотеку">
            ${icon('arrowLeft')}<span>Картотека</span>
          </a>
          <div class="step-head-title">
            <span class="step-head-model">${escapeHtml(model.name)} <i>·</i> ${escapeHtml(model.subtitle)}</span>
            <h1><span class="js-step-prefix">Шаг 1 из ${totalSteps}.</span> <span class="js-step-title">${escapeHtml(steps[0].title)}</span></h1>
          </div>
        </div>
        <div class="step-head-actions">
          <button class="btn btn-soft" type="button" data-action="replay" aria-label="Повторить анимацию шага" title="Показать анимацию шага ещё раз">
            ${icon('replay')}<span>Повторить</span>
          </button>
          <button class="btn btn-soft btn-reset" type="button" data-action="reset" aria-label="Сбросить ракурс 3D" title="Вернуть удобный ракурс">
            ${icon('orbit')}<span>Сбросить вид</span>
          </button>
        </div>
      </div>

      <div class="step-layout">
        <div class="stage-column">
          <div class="stage" data-theme="${escapeHtml(model.theme)}" data-phase="idle">
            <div class="stage-bg" aria-hidden="true">
              <span class="stage-shape stage-shape--a"></span>
              <span class="stage-shape stage-shape--b"></span>
              <span class="stage-shape stage-shape--c"></span>
              <span class="stage-dots"></span>
              <span class="stage-spark stage-spark--a">${icon('sparkles')}</span>
              <span class="stage-spark stage-spark--b">${icon('star')}</span>
            </div>
            <canvas class="stage-canvas" aria-label="3D-сцена сборки модели «${escapeHtml(model.name)}»"></canvas>
            <div class="stage-fallback" hidden></div>
            <div class="stage-top">
              <span class="stage-step-badge">${icon('grid')} Шаг <b class="js-stage-step">1</b> из ${totalSteps}</span>
              <span class="stage-progress" aria-hidden="true"><span class="stage-progress-fill"></span></span>
            </div>
            <div class="target-label" aria-hidden="true">Сюда!</div>
            <div class="click-badge" role="status" aria-live="polite"></div>
            <div class="stage-status" role="status" aria-live="polite">
              <span class="status-dot"></span><span class="js-status-text">Готовим сцену…</span>
            </div>
            <div class="orbit-hint">
              ${icon('hand')}<span>Крути 3D: тяни мышкой или пальцем</span>
            </div>
            <button class="stage-arrow stage-arrow--prev" type="button" data-action="prev" aria-label="Предыдущий шаг">
              ${icon('arrowLeft')}<span>Назад</span>
            </button>
            <button class="stage-arrow stage-arrow--next" type="button" data-action="next" aria-label="Следующий шаг">
              <span class="btn-icon-check">${icon('check')}</span>
              <span class="js-next-label">Дальше</span>
              <span class="btn-icon-arrow">${icon('arrowRight')}</span>
            </button>
          </div>

          <div class="steps-strip-wrap">
            <span class="steps-strip-label">${icon('grid')} Шаги</span>
            <ol class="steps-strip" aria-label="Все шаги сборки">
              ${steps
                .map(
                  (step, index) => `
                <li>
                  <button class="step-pill" type="button" data-step="${index}" aria-label="Шаг ${index + 1}: ${escapeHtml(step.title)}">
                    <span class="step-pill-num">${index + 1}</span>
                    <span class="step-pill-title">${escapeHtml(step.title)}</span>
                  </button>
                </li>`
                )
                .join('')}
            </ol>
          </div>
        </div>

        <aside class="side-column" aria-label="Инструкция и детали шага">
          <section class="task-card">
            <div class="task-topline">
              <span class="eyebrow">Что делать</span>
              <span class="task-difficulty">${escapeHtml(difficulty.name)}</span>
            </div>
            <h2 class="task-title js-task-title">${escapeHtml(steps[0].title)}</h2>
            <p class="task-hint js-task-hint">${escapeHtml(steps[0].hint || '')}</p>
            <div class="connection-fact">
              <span class="connection-studs" aria-hidden="true"><i></i><i></i><i></i></span>
              <span class="connection-copy">
                <b class="js-connection-text">0 штырьков соединятся</b>
                <small>Жёлтые колечки на сцене показывают места щелчка</small>
              </span>
            </div>
          </section>

          <section class="parts-card">
            <div class="parts-head">
              <h2>${icon('grid')} Детали шага</h2>
              <span class="parts-count js-parts-count"></span>
            </div>
            <ul class="parts-list js-parts-list"></ul>
            <p class="parts-note">Поставь эти детали по очереди — так же, как в анимации.</p>
          </section>

          <div class="js-photo-slot"></div>

          <div class="tip-card">
            <span class="tip-emoji" aria-hidden="true">💡</span>
            <p class="js-tip"></p>
          </div>
        </aside>
      </div>

      <nav class="mobile-nav" aria-label="Переход между шагами">
        <button class="mobile-arrow" type="button" data-action="prev" aria-label="Предыдущий шаг">${icon('arrowLeft')}</button>
        <div class="mobile-nav-center">
          <span class="mobile-step-label js-mobile-step">Шаг 1 из ${totalSteps}</span>
          <span class="mobile-step-title js-mobile-title">${escapeHtml(steps[0].title)}</span>
        </div>
        <button class="mobile-next" type="button" data-action="next" aria-label="Следующий шаг">
          <span class="js-next-label">Дальше</span>
          <span class="btn-icon-check">${icon('check')}</span>
          <span class="btn-icon-arrow">${icon('arrowRight')}</span>
        </button>
      </nav>
    </section>`;

  const root = container.querySelector('.step-view');
  const stageEl = root.querySelector('.stage');
  const stageFallback = root.querySelector('.stage-fallback');
  const targetLabel = root.querySelector('.target-label');
  const clickBadge = root.querySelector('.click-badge');
  const statusEl = root.querySelector('.stage-status');
  const statusText = root.querySelector('.js-status-text');
  const progressFill = root.querySelector('.stage-progress-fill');
  const stripEl = root.querySelector('.steps-strip');
  const stripButtons = [...root.querySelectorAll('[data-step]')];
  const prevButtons = [...root.querySelectorAll('[data-action="prev"]')];
  const nextButtons = [...root.querySelectorAll('[data-action="next"]')];
  const overlayEl = document.getElementById('overlay-root');

  // --- 3D-сцена -----------------------------------------------------------
  try {
    const canvas = root.querySelector('.stage-canvas');
    viewer = new StepViewer(canvas, {
      targetLabel,
      onState: handleViewerState,
      onLand: handleLand
    });
    viewer.setModel(model, geometry);
  } catch (error) {
    console.warn('WebGL недоступен, включаем запасной режим:', error);
    viewer = null;
    viewerFailed = true;
    stageEl.classList.add('no-webgl');
    stageFallback.hidden = false;
    stageFallback.innerHTML = `
      <div class="fallback-stage-card">
        ${cover ? `<img src="${escapeHtml(cover)}" alt="Собранная модель «${escapeHtml(model.name)}»" />` : `<span class="fallback-stage-icon">${icon('sparkles')}</span>`}
        <b>3D-анимация недоступна на этом устройстве</b>
        <span>Но шаги, детали и соединения работают как обычно.</span>
      </div>`;
  }

  // --- Состояние анимации -------------------------------------------------
  function setProgress(ratio) {
    progressFill.style.width = `${Math.max(0, Math.min(1, ratio)) * 100}%`;
  }

  function handleViewerState(payload) {
    if (payload.stepIndex !== currentStep) return;
    if (payload.phase === 'playing') {
      const { placedCount, total } = payload;
      stageEl.dataset.phase = 'playing';
      statusEl.classList.add('is-playing');
      statusEl.classList.remove('is-done');
      if (placedCount === 0) {
        statusText.textContent = 'Приготовься… смотри, куда встанет деталь!';
      } else {
        statusText.textContent = `Ставим детали: ${placedCount} из ${total}`;
      }
      setProgress((currentStep + placedCount / Math.max(1, total)) / totalSteps);
    } else if (payload.phase === 'done') {
      stageEl.dataset.phase = 'done';
      statusEl.classList.remove('is-playing');
      statusEl.classList.add('is-done');
      const isLast = currentStep === totalSteps - 1;
      statusText.textContent = isLast
        ? 'Модель собрана! Нажми «Готово!»'
        : 'Всё на месте! Крути 3D и рассматривай';
      setProgress((currentStep + 1) / totalSteps);
    }
  }

  function handleLand(payload) {
    if (payload.stepIndex !== currentStep) return;
    window.clearTimeout(clickBadgeTimer);
    clickBadge.innerHTML =
      payload.brick.kind === 'base'
        ? `${icon('check')}<span>Основа на месте!</span>`
        : !payload.studs
          ? `${icon('check')}<span>Деталь на столе!</span>`
          : `${icon('sparkles')}<span>Щёлк! ${formatStuds(payload.studs)}</span>`;
    clickBadge.classList.remove('is-showing');
    // Перезапуск CSS-анимации «щелчка».
    void clickBadge.offsetWidth;
    clickBadge.classList.add('is-showing');
    clickBadgeTimer = window.setTimeout(() => clickBadge.classList.remove('is-showing'), 1500);
  }

  // --- Навигация и содержимое шага ---------------------------------------
  function hashFor(stepIndex) {
    return `#/model/${encodeURIComponent(model.id)}/${stepIndex + 1}`;
  }

  function goToStep(stepIndex) {
    const target = Math.max(0, Math.min(totalSteps - 1, stepIndex));
    if (target === currentStep) {
      replay();
      return;
    }
    ctx.navigate(hashFor(target));
  }

  function goPrev() {
    if (currentStep > 0) goToStep(currentStep - 1);
  }

  function goNext() {
    if (currentStep >= totalSteps - 1) openFinish();
    else goToStep(currentStep + 1);
  }

  function replay() {
    clickBadge.classList.remove('is-showing');
    if (!viewer) {
      handleViewerState({ phase: 'done', placedCount: steps[currentStep].add.length, total: steps[currentStep].add.length, stepIndex: currentStep });
      return;
    }
    if (reduceMotion) showStep(currentStep, { animate: false, keepScroll: true });
    else viewer.restart();
  }

  function renderStepContent(stepIndex) {
    const step = steps[stepIndex];
    const parts = getStepParts(step);
    const summary = stepConnectionSummary(geometry, stepIndex);
    const isFirst = stepIndex === 0;
    const isLast = stepIndex === totalSteps - 1;

    document.title = `Шаг ${stepIndex + 1} из ${totalSteps}: ${step.title} — ${model.name} | LEGO Helper`;
    root.querySelector('.js-step-prefix').textContent = `Шаг ${stepIndex + 1} из ${totalSteps}.`;
    root.querySelector('.js-step-title').textContent = step.title;
    root.querySelector('.js-stage-step').textContent = String(stepIndex + 1);
    root.querySelector('.js-task-title').textContent = step.title;
    root.querySelector('.js-task-hint').textContent =
      step.hint || 'Поставь новые детали на место, как показано в анимации.';
    root.querySelector('.js-connection-text').textContent = summary.studs ? connectionLabel(summary.studs) : 'Разложи детали на столе';
    root.querySelector('.js-parts-count').textContent = `${step.add.length} шт.`;
    root.querySelector('.js-parts-list').innerHTML = parts.map(partMarkup).join('');
    root.querySelector('.js-tip').textContent = TIPS[stepIndex % TIPS.length];
    root.querySelector('.js-mobile-step').textContent = `Шаг ${stepIndex + 1} из ${totalSteps}`;
    root.querySelector('.js-mobile-title').textContent = step.title;

    const photoSlot = root.querySelector('.js-photo-slot');
    photoSlot.innerHTML = step.photo
      ? `<details class="photo-card">
           <summary>${icon('image')} Фото из инструкции <span>${icon('chevronDown')}</span></summary>
           <img src="${escapeHtml(step.photo)}" alt="Фотография шага ${stepIndex + 1} из бумажной инструкции" loading="lazy" />
         </details>`
      : '';

    stripButtons.forEach((button, index) => {
      button.classList.toggle('is-active', index === stepIndex);
      button.classList.toggle('is-done', index < stepIndex);
      if (index === stepIndex) button.setAttribute('aria-current', 'step');
      else button.removeAttribute('aria-current');
    });
    const activePill = stripButtons[stepIndex];
    if (activePill) {
      const targetLeft = activePill.offsetLeft - stripEl.clientWidth / 2 + activePill.clientWidth / 2;
      stripEl.scrollTo({ left: Math.max(0, targetLeft), behavior: reduceMotion ? 'auto' : 'smooth' });
    }

    for (const button of prevButtons) button.disabled = isFirst;
    for (const button of nextButtons) {
      button.classList.toggle('is-finish', isLast);
      button.setAttribute('aria-label', isLast ? 'Завершить сборку и открыть финиш' : 'Следующий шаг');
      const label = button.querySelector('.js-next-label');
      if (label) label.textContent = isLast ? 'Готово!' : 'Дальше';
    }
    root.querySelectorAll('.js-next-label').forEach((label) => {
      label.textContent = isLast ? 'Готово!' : 'Дальше';
    });

    setProgress(stepIndex / totalSteps);
  }

  function showStep(stepIndex, { animate = null, keepScroll = false } = {}) {
    const target = Math.max(0, Math.min(totalSteps - 1, stepIndex));
    currentStep = target;
    closeFinish({ restoreFocus: false, instant: true });
    window.clearTimeout(clickBadgeTimer);
    clickBadge.classList.remove('is-showing');
    renderStepContent(target);

    if (viewer) {
      const shouldAnimate = animate === null ? !reduceMotion : animate;
      viewer.showStep(target, { animate: shouldAnimate });
    } else if (viewerFailed) {
      // Без WebGL шаг всё равно полностью проходим.
      stageEl.dataset.phase = 'done';
      statusEl.classList.remove('is-playing');
      statusEl.classList.add('is-done');
      statusText.textContent = target === totalSteps - 1 ? 'Модель собрана! Нажми «Готово!»' : 'Шаг готов — можно двигаться дальше';
      setProgress((target + 1) / totalSteps);
    }
    if (!keepScroll) {
      // На мобильных после перехода к следующему шагу остаёмся у сцены, не прыгая вниз.
      const stageTop = root.querySelector('.stage').getBoundingClientRect().top + window.scrollY - 84;
      if (window.scrollY > stageTop + 40) window.scrollTo({ top: Math.max(0, stageTop), behavior: 'auto' });
    }
  }

  // --- Финиш ---------------------------------------------------------------
  function confettiMarkup() {
    const colors = ['#FF6A55', '#FFC83D', '#1FB6A6', '#3F78E0', '#FF73A8', '#9BCB3C', '#FFFDF6'];
    const pieces = [];
    for (let i = 0; i < 32; i += 1) {
      const left = Math.round((i / 32) * 100 + (i % 5) * 1.6);
      const delay = ((i * 37) % 90) / 100;
      const duration = 2.4 + ((i * 53) % 130) / 100;
      const rotate = ((i * 71) % 360) - 180;
      const width = 8 + (i % 4) * 3;
      const height = 10 + (i % 3) * 5;
      const drift = ((i % 7) - 3) * 26 + (i % 2 === 0 ? 18 : -18);
      pieces.push(
        `<i class="confetti-piece" style="--x:${left}%;--delay:${delay}s;--dur:${duration}s;--rot:${rotate}deg;--drift:${drift}px;--c:${colors[i % colors.length]};--w:${width}px;--h:${height}px;--round:${i % 4 === 0 ? '50%' : '3px'}"></i>`
      );
    }
    return pieces.join('');
  }

  function openFinish() {
    if (finishOpen) return;
    window.clearTimeout(clickBadgeTimer);
    clickBadge.classList.remove('is-showing');
    if (viewer) viewer.finishNow();
    finishOpen = true;
    lastFocused = document.activeElement;
    window.clearTimeout(overlayHideTimer);

    const finishMessage =
      model.finishMessage || `Ты собрал модель «${model.name}» от первого до последнего шага. Отличная работа!`;
    const stepsWord = formatStepWord(totalSteps);
    const piecesWord = formatPieceWord(totalPieces);

    overlayEl.innerHTML = `
      <div class="finish-overlay" data-theme="${escapeHtml(model.theme)}" role="dialog" aria-modal="true" aria-labelledby="finish-title" aria-describedby="finish-desc">
        <div class="finish-backdrop" data-action="close-finish"></div>
        <div class="confetti" aria-hidden="true">${confettiMarkup()}</div>
        <div class="finish-card" tabindex="-1">
          <button class="finish-close" type="button" data-action="close-finish" aria-label="Закрыть окно">${icon('close')}</button>
          <div class="finish-art">
            ${themeDoodle(model.theme)}
            <span class="finish-art-stars" aria-hidden="true">${icon('star')}${icon('star')}${icon('star')}</span>
            ${
              cover
                ? `<img class="finish-cover" src="${escapeHtml(cover)}" alt="Готовая модель «${escapeHtml(model.name)}»" />`
                : `<div class="finish-cover-fallback" aria-hidden="true"><span>${icon('sparkles')}</span><b>${escapeHtml(model.name)}</b></div>`
            }
            <span class="finish-art-badge">${icon('check')} Модель собрана!</span>
          </div>
          <div class="finish-body">
            <span class="eyebrow">Ура! Всё готово</span>
            <h2 id="finish-title">Модель <br /><span>«${escapeHtml(model.name)}»</span> <br />собрана!</h2>
            <p id="finish-desc">${escapeHtml(finishMessage)}</p>
            <div class="finish-stats">
              <div><b>${totalSteps}</b><span>${stepsWord}</span></div>
              <div><b>${totalPieces}</b><span>${piecesWord}</span></div>
              <div><b>${totalStuds}</b><span>${plural(totalStuds, 'штырёк', 'штырька', 'штырьков')}</span></div>
            </div>
            <div class="finish-actions">
              <button class="btn btn-primary btn-lg" type="button" data-action="restart-model">
                ${icon('replay')} Собрать ещё раз
              </button>
              <a class="btn btn-ghost btn-lg" href="#/">
                В картотеку ${icon('arrowRight')}
              </a>
            </div>
            <button class="finish-stay" type="button" data-action="close-finish">Остаться и рассмотреть модель</button>
          </div>
        </div>
      </div>`;

    overlayEl.addEventListener('click', onOverlayClick);
    document.body.classList.add('modal-open');
    requestAnimationFrame(() => {
      overlayEl.querySelector('.finish-overlay')?.classList.add('is-open');
      overlayEl.querySelector('[data-action="restart-model"]')?.focus({ preventScroll: true });
    });
  }

  function closeFinish({ restoreFocus = true, instant = false } = {}) {
    if (!finishOpen) {
      if (instant) {
        window.clearTimeout(overlayHideTimer);
        overlayEl.innerHTML = '';
        document.body.classList.remove('modal-open');
      }
      return;
    }
    finishOpen = false;
    overlayEl.removeEventListener('click', onOverlayClick);
    const overlay = overlayEl.querySelector('.finish-overlay');
    overlay?.classList.remove('is-open');
    document.body.classList.remove('modal-open');
    const clear = () => {
      overlayEl.innerHTML = '';
    };
    if (instant || reduceMotion) clear();
    else overlayHideTimer = window.setTimeout(clear, 260);
    if (restoreFocus && lastFocused instanceof HTMLElement && lastFocused.isConnected) {
      lastFocused.focus({ preventScroll: true });
    }
  }

  function restartModel() {
    closeFinish({ restoreFocus: false, instant: true });
    if (currentStep === 0) {
      replay();
    } else {
      ctx.navigate(hashFor(0));
    }
    window.scrollTo({ top: 0, behavior: reduceMotion ? 'auto' : 'smooth' });
  }

  function onOverlayClick(event) {
    const action = event.target.closest('[data-action]');
    if (!action) return;
    if (action.dataset.action === 'close-finish') {
      event.preventDefault();
      closeFinish();
    } else if (action.dataset.action === 'restart-model') {
      event.preventDefault();
      restartModel();
    }
  }

  // --- События --------------------------------------------------------------
  function onClick(event) {
    const actionEl = event.target.closest('[data-action]');
    if (actionEl && root.contains(actionEl)) {
      const action = actionEl.dataset.action;
      if (action === 'prev') goPrev();
      else if (action === 'next') goNext();
      else if (action === 'replay') replay();
      else if (action === 'reset') viewer?.resetCamera(true);
      return;
    }
    const stepButton = event.target.closest('[data-step]');
    if (stepButton && root.contains(stepButton)) {
      const index = Number.parseInt(stepButton.dataset.step, 10);
      if (Number.isFinite(index)) goToStep(index);
    }
  }

  function onKeydown(event) {
    if (finishOpen) {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeFinish();
        return;
      }
      if (event.key === 'Tab') {
        const focusables = [...overlayEl.querySelectorAll('button, a[href]')].filter(
          (el) => !el.disabled && el.offsetParent !== null
        );
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
      return;
    }
    const target = event.target;
    const tag = target?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) return;
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      goNext();
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      goPrev();
    }
  }

  root.addEventListener('click', onClick);
  window.addEventListener('keydown', onKeydown);

  // Первый шаг: если в адресе указан номер больше последнего — исправляем на последний.
  const startStep = Math.max(0, Math.min(totalSteps - 1, initialStep));
  if (initialStep !== startStep) {
    window.history.replaceState(null, '', hashFor(startStep));
  }
  showStep(startStep, { animate: !reduceMotion });

  return {
    type: 'step',
    modelId: model.id,
    showStep(index) {
      showStep(index, { animate: !reduceMotion });
    },
    dispose() {
      window.clearTimeout(clickBadgeTimer);
      window.clearTimeout(overlayHideTimer);
      root.removeEventListener('click', onClick);
      window.removeEventListener('keydown', onKeydown);
      overlayEl.removeEventListener('click', onOverlayClick);
      overlayEl.innerHTML = '';
      document.body.classList.remove('modal-open');
      if (viewer) viewer.dispose();
      viewer = null;
    }
  };
}
