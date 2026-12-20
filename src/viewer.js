import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  BrickFactory,
  frameCamera,
  modelFitPoints,
  placementFor,
  setupScene
} from './bricks3d.js';

const VIEW_DIRECTION = new THREE.Vector3(0.92, 0.7, 1.14);
const BASE_DURATION = 0.46;
const BRICK_DURATION = 0.64;
const LAND_POINT = 0.8;
const SETTLE_DURATION = 0.2;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function easeOutCubic(t) {
  return 1 - Math.pow(1 - t, 3);
}

function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function disposeObject(root) {
  root.traverse((object) => {
    if (object.isMesh || object.isLineSegments) {
      // Геометрии и материалы принадлежат фабрике и переиспользуются.
      object.onBeforeRender = null;
    }
  });
}

/**
 * Большая интерактивная 3D-сцена шага:
 * - анимирует появление каждой новой детали и «щелчок» соединения;
 * - показывает полупрозрачную цель, штырьки-опоры, стрелку и подпись «Сюда!»;
 * - позволяет вращать и масштабировать модель (OrbitControls).
 */
export class StepViewer {
  constructor(canvas, { targetLabel = null, onState = () => {}, onLand = () => {} } = {}) {
    this.canvas = canvas;
    this.targetLabel = targetLabel;
    this.onState = onState;
    this.onLand = onLand;
    this.container = canvas.parentElement;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance'
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setClearColor(0x000000, 0);

    const { scene, environment } = setupScene(this.renderer, { transparent: true, shadowOpacity: 0.18 });
    this.scene = scene;
    this.environment = environment;

    this.camera = new THREE.PerspectiveCamera(34, 1, 0.1, 220);
    this.factory = new BrickFactory();
    this.root = new THREE.Group();
    this.scene.add(this.root);

    // Мини-«прогрев» шейдеров на первом кадре: обычная деталь с тенью и
    // материалы искр. Иначе на медленном GPU компиляция происходит в середине
    // анимации и часть полёта детали пропускается.
    this.warmup = this.createWarmup();
    this.scene.add(this.warmup);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.085;
    this.controls.enablePan = false;
    this.controls.rotateSpeed = 0.72;
    this.controls.zoomSpeed = 0.7;
    this.controls.minPolarAngle = 0.42;
    this.controls.maxPolarAngle = 1.43;
    this.controls.minDistance = 6;
    this.controls.maxDistance = 46;
    this.controls.addEventListener('start', () => {
      this.hasUserMoved = true;
      this.cameraTween = null;
    });

    this.model = null;
    this.geometry = null;
    this.stepIndex = 0;
    this.entries = [];
    this.fx = [];
    this.anim = null;
    this.cameraTween = null;
    this.hasUserMoved = false;
    this.raf = 0;
    this.lastFrame = performance.now() / 1000;
    this.disposed = false;
    this.targetWorld = new THREE.Vector3();

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(this.container);

    this.loop = this.loop.bind(this);
    this.handleResize();
    this.raf = requestAnimationFrame(this.loop);
  }

  createWarmup() {
    const group = new THREE.Group();
    const brick = this.factory.createBrick(
      { kind: 'brick', color: 'orange', x: 0, z: 0, y: 1, w: 1, d: 1 },
      { width: 8, depth: 8 },
      'solid'
    );
    brick.scale.setScalar(0.01);
    brick.position.set(0, 0.8, 0);
    brick.name = 'shader-warmup-brick';
    group.add(brick);

    const ring = new THREE.Mesh(this.factory.fxGeometries.ring, this.factory.fxMaterials.ring);
    ring.rotation.x = -Math.PI / 2;
    ring.scale.setScalar(0.01);
    ring.position.set(0.03, 0.8, 0);
    group.add(ring);

    const star = new THREE.Mesh(this.factory.fxGeometries.star, this.factory.fxMaterials.yellow);
    star.scale.setScalar(0.01);
    star.position.set(-0.03, 0.8, 0);
    group.add(star);

    const bit = new THREE.Mesh(this.factory.fxGeometries.bit, this.factory.fxMaterials.coral);
    bit.scale.setScalar(0.01);
    bit.position.set(0, 0.8, 0.03);
    group.add(bit);
    return group;
  }

  handleResize() {
    if (this.disposed) return;
    const width = this.container.clientWidth;
    const height = this.container.clientHeight;
    if (!width || !height) return;
    this.width = width;
    this.height = height;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    if (this.model && !this.hasUserMoved && !this.anim) {
      this.cameraTween = null;
      this.applyFit(false);
    }
  }

  setModel(model, geometry) {
    this.model = model;
    this.geometry = geometry;
    this.fit = modelFitPoints(model, geometry);
    this.fittedStep = null;
    this.maxDistance = Math.max(34, Math.max(model.grid.width, model.grid.depth) * 5);
    this.controls.maxDistance = this.maxDistance;
    this.hasUserMoved = false;
    this.cameraTween = null;
    this.clearRoot();
    this.clearFx();
    this.entries = [];
    this.anim = null;
    this.applyFit(false);
    this.setTargetVisible(false);
  }

  applyFit(animate = false) {
    if (!this.model || !this.width || !this.height) return;
    const marginX = this.width < 640 ? 0.94 : 0.8;
    const marginY = this.height < 480 ? 0.86 : 0.84;
    const startPos = this.camera.position.clone();
    const startTarget = this.controls.target.clone();
    const { target } = frameCamera(this.camera, this.fit, VIEW_DIRECTION, { marginX, marginY });
    const endPos = this.camera.position.clone();
    this.controls.target.copy(target);
    this.controls.minDistance = Math.max(5, target.y * 0.9);
    if (animate) {
      this.camera.position.copy(startPos);
      this.controls.target.copy(startTarget);
      this.cameraTween = {
        start: performance.now() / 1000,
        duration: 0.45,
        fromPos: startPos,
        toPos: endPos,
        fromTarget: startTarget,
        toTarget: target.clone()
      };
    } else {
      this.controls.update();
    }
  }

  resetCamera(animate = true) {
    this.hasUserMoved = false;
    this.applyFit(animate);
  }

  clearRoot() {
    disposeObject(this.root);
    this.root.clear();
    this.entries = [];
  }

  clearFx() {
    for (const effect of this.fx) {
      if (effect.mesh.parent) effect.mesh.parent.remove(effect.mesh);
      if (effect.ownedMaterial) effect.ownedMaterial.dispose();
    }
    this.fx = [];
  }

  setTargetVisible(visible, text = 'Сюда!') {
    if (!this.targetLabel) return;
    this.targetLabel.classList.toggle('is-visible', visible);
    if (text && this.targetLabel.textContent !== text) this.targetLabel.textContent = text;
  }

  /**
   * Показывает шаг: уже собранные детали остаются, новые детали вылетают
   * на свои места по очереди. Каждая новая деталь имеет реальную опору.
   */
  showStep(stepIndex, { animate = true } = {}) {
    if (!this.model || !this.geometry) return;
    const isNewStep = this.fittedStep !== stepIndex;
    this.stepIndex = stepIndex;
    this.anim = null;
    this.cameraTween = null;
    this.clearRoot();
    this.clearFx();

    // Камера подстраивается под высоту уже собранной части: первые шаги крупнее,
    // а по мере роста модели сцена плавно отъезжает.
    if (isNewStep) {
      this.fit = modelFitPoints(this.model, this.geometry, { upToStep: stepIndex, headroom: 1.25 });
      this.hasUserMoved = false;
      this.applyFit(this.fittedStep !== null);
      this.fittedStep = stepIndex;
    }

    // Ранее собранные детали.
    for (const item of this.geometry.placements) {
      if (item.stepIndex < stepIndex) {
        this.root.add(this.factory.createBrick(item.brick, this.model.grid, 'solid'));
      }
    }

    const stepGeometry = this.geometry.steps[stepIndex];
    const total = stepGeometry.bricks.length;
    const entries = [];
    let cursor = 0.26;

    stepGeometry.bricks.forEach((detail, index) => {
      const placement = placementFor(detail.brick, this.model.grid);
      const isBase = detail.brick.kind === 'base';
      const solid = this.factory.createBrick(detail.brick, this.model.grid, 'solid');
      const ghost = this.factory.createBrick(detail.brick, this.model.grid, 'ghost');
      const cue = this.factory.createCue(detail.brick, this.model.grid, detail.supportCells);
      const arrow = this.factory.createArrow();
      arrow.position.set(placement.cx, placement.top + 0.95, placement.cz);
      ghost.position.set(placement.cx, placement.cy, placement.cz);
      solid.position.set(placement.cx, placement.cy, placement.cz);

      const start = cursor;
      const duration = isBase ? BASE_DURATION : BRICK_DURATION;
      const end = start + duration;
      cursor = end + (isBase ? 0.16 : 0.09);

      const side = index % 2 === 0 ? 1 : -1;
      const entry = {
        detail,
        index,
        isBase,
        baseRotationY: solid.rotation.y,
        placement,
        solid,
        ghost,
        cue,
        arrow,
        start,
        end,
        total,
        landed: false,
        landedAt: null,
        flying: false,
        startOffset: {
          x: isBase ? 0 : side * 0.62,
          y: isBase ? 1.35 : 2.65 + (index % 3) * 0.2,
          z: isBase ? 0 : 0.48
        },
        tilt: isBase ? 0 : side * 0.4
      };
      entries.push(entry);
      this.root.add(ghost, cue, arrow, solid);
      solid.visible = !animate;
    });

    this.entries = entries;

    if (!animate) {
      this.completeAll(true);
      return;
    }

    // Таймер стартует после первого отрисованного кадра (см. loop): на слабых
    // устройствах компиляция шейдеров может занять секунды, и ребёнок не должен
    // пропускать начало анимации из-за подвисшего первого кадра.
    this.anim = {
      startedAt: null,
      pendingStart: true,
      duration: cursor + 0.12,
      placedCount: 0,
      activeIndex: 0
    };
    this.setTargetVisible(true);
    this.onState({ phase: 'playing', placedCount: 0, total, stepIndex });
  }

  restart() {
    if (!this.model) return;
    this.showStep(this.stepIndex, { animate: true });
  }

  finishNow() {
    if (!this.model) return;
    this.completeAll(false);
  }

  completeAll(instant = false) {
    this.anim = null;
    this.cameraTween = this.cameraTween || null;
    for (const entry of this.entries) {
      if (!entry.landed) {
        entry.landed = true;
        if (!instant) this.spawnSpark(entry);
      }
      entry.landedAt = null;
      entry.solid.visible = true;
      entry.solid.position.set(entry.placement.cx, entry.placement.cy, entry.placement.cz);
      entry.solid.rotation.set(0, entry.baseRotationY || 0, 0);
      entry.solid.scale.set(1, 1, 1);
      entry.ghost.visible = false;
      entry.cue.visible = false;
      entry.arrow.visible = false;
    }
    this.setTargetVisible(false);
    const total = this.entries.length;
    this.onState({ phase: 'done', placedCount: total, total, stepIndex: this.stepIndex, instant });
  }

  spawnSpark(entry) {
    const now = performance.now() / 1000;
    const p = entry.placement;
    const ringMat = this.factory.fxMaterials.ring.clone();
    ringMat.color.setHex(entry.isBase ? 0xfffdf6 : 0xffd23f);
    const ring = new THREE.Mesh(this.factory.fxGeometries.ring, ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(p.cx, p.top + 0.07, p.cz);
    ring.renderOrder = 6;
    this.root.add(ring);
    this.fx.push({
      type: 'ring',
      mesh: ring,
      ownedMaterial: ringMat,
      start: now,
      duration: 0.58,
      maxScale: Math.max(1.2, (p.w + p.d) * 0.28)
    });

    const colorKeys = ['yellow', 'coral', 'white', 'sky'];
    if (entry.detail.brick.kind === 'brick' && entry.detail.supportCells.length >= 6) colorKeys.push('teal');
    const bits = entry.isBase ? 7 : 9;
    for (let i = 0; i < bits; i += 1) {
      const angle = (i / bits) * Math.PI * 2 + Math.random() * 0.5;
      const radius = 0.25 + Math.random() * Math.min(1.1, Math.max(p.w, p.d) * 0.28);
      const useStar = i % 3 === 0;
      const mesh = new THREE.Mesh(
        useStar ? this.factory.fxGeometries.star : this.factory.fxGeometries.bit,
        this.factory.fxMaterials[colorKeys[i % colorKeys.length]]
      );
      mesh.position.set(p.cx + Math.cos(angle) * radius, p.top + 0.2, p.cz + Math.sin(angle) * radius);
      mesh.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
      this.root.add(mesh);
      this.fx.push({
        type: 'bit',
        mesh,
        start: now,
        duration: 0.62 + Math.random() * 0.22,
        velocity: new THREE.Vector3(
          Math.cos(angle) * (1.2 + Math.random() * 1.8),
          2.2 + Math.random() * 2.2,
          Math.sin(angle) * (1.2 + Math.random() * 1.8)
        ),
        spin: new THREE.Vector3((Math.random() - 0.5) * 9, (Math.random() - 0.5) * 9, (Math.random() - 0.5) * 9)
      });
    }
  }

  updateFx(now, dt) {
    for (let i = this.fx.length - 1; i >= 0; i -= 1) {
      const effect = this.fx[i];
      const k = (now - effect.start) / effect.duration;
      if (k >= 1) {
        if (effect.mesh.parent) effect.mesh.parent.remove(effect.mesh);
        if (effect.ownedMaterial) effect.ownedMaterial.dispose();
        this.fx.splice(i, 1);
        continue;
      }
      if (effect.type === 'ring') {
        const scale = 0.8 + k * effect.maxScale;
        effect.mesh.scale.set(scale, scale, scale);
        effect.ownedMaterial.opacity = 0.92 * Math.pow(1 - k, 1.4);
      } else {
        effect.velocity.y -= 9 * dt;
        effect.mesh.position.addScaledVector(effect.velocity, dt);
        effect.mesh.rotation.x += effect.spin.x * dt;
        effect.mesh.rotation.y += effect.spin.y * dt;
        effect.mesh.rotation.z += effect.spin.z * dt;
        const scale = Math.max(0.001, 1 - k * k);
        effect.mesh.scale.setScalar(scale);
      }
    }
  }

  /** Запускает «полёт» детали и в нужный момент фиксирует щелчок. */
  applyEntryState(entry, t, now) {
    const { placement } = entry;
    const local = (t - entry.start) / (entry.end - entry.start);

    if (local < 0) {
      entry.solid.visible = false;
      entry.ghost.visible = true;
      entry.cue.visible = true;
      entry.arrow.visible = true;
      entry.flying = false;
      return;
    }

    entry.ghost.visible = true;
    entry.cue.visible = true;
    entry.arrow.visible = true;
    entry.ghost.position.set(placement.cx, placement.cy, placement.cz);
    entry.solid.visible = true;
    entry.flying = true;

    if (entry.isBase) {
      entry.solid.position.set(placement.cx, placement.cy, placement.cz);
      const k = clamp(local, 0, 1);
      const e = easeOutCubic(k);
      entry.solid.position.y = placement.cy + (1 - e) * entry.startOffset.y;
      const scale = 0.94 + 0.06 * e;
      entry.solid.scale.set(scale, scale, scale);
      entry.solid.rotation.set(0, entry.baseRotationY || 0, 0);
    } else {
      const k = clamp(local, 0, 1);
      if (k < LAND_POINT) {
        const u = k / LAND_POINT;
        const e = u * u * u;
        const back = 1 - e;
        entry.solid.position.set(
          placement.cx + entry.startOffset.x * back,
          placement.cy + entry.startOffset.y * back,
          placement.cz + entry.startOffset.z * back
        );
        entry.solid.rotation.set(
          0.1 * back,
          (entry.baseRotationY || 0) + entry.tilt * back,
          -entry.tilt * 0.35 * back
        );
        entry.solid.scale.set(1, 1, 1);
      } else {
        const q = (k - LAND_POINT) / (1 - LAND_POINT);
        const bounce = Math.sin(q * Math.PI) * (1 - q * 0.55);
        entry.solid.position.set(placement.cx, placement.cy + bounce * 0.075, placement.cz);
        entry.solid.rotation.set(0, entry.baseRotationY || 0, 0);
        entry.solid.scale.set(1 + bounce * 0.045, 1 - bounce * 0.07, 1 + bounce * 0.045);
      }
    }

    // Момент щелчка: деталь окончательно встала на штырьки.
    const landMoment = entry.isBase ? 1 : LAND_POINT;
    if (local >= landMoment && !entry.landed) {
      entry.landed = true;
      entry.flying = false;
      entry.landedAt = now;
      entry.solid.position.set(placement.cx, placement.cy, placement.cz);
      entry.solid.rotation.set(0, entry.baseRotationY || 0, 0);
      entry.solid.scale.set(1, 1, 1);
      entry.ghost.visible = false;
      entry.cue.visible = false;
      entry.arrow.visible = false;
      this.spawnSpark(entry);
      this.anim.placedCount += 1;
      this.onLand({
        stepIndex: this.stepIndex,
        index: entry.index,
        total: entry.total,
        placedCount: this.anim.placedCount,
        brick: entry.detail.brick,
        studs: entry.detail.supportCells.length
      });
      this.onState({
        phase: 'playing',
        placedCount: this.anim.placedCount,
        total: entry.total,
        stepIndex: this.stepIndex
      });
    }
  }

  updateAnimation(now, dt) {
    if (!this.anim || this.anim.startedAt === null) {
      // После завершения анимации искры и кольца ещё немного живут.
      return;
    }
    const t = now - this.anim.startedAt;
    let activeIndex = this.anim.activeIndex;

    for (const entry of this.entries) {
      if (entry.landed) {
        // Короткий пружинистый «отскок» после щелчка.
        if (entry.landedAt !== null && !entry.isBase) {
          const q = (now - entry.landedAt) / SETTLE_DURATION;
          if (q < 1) {
            const bounce = Math.sin(q * Math.PI) * (1 - q * 0.55);
            entry.solid.position.set(entry.placement.cx, entry.placement.cy + bounce * 0.075, entry.placement.cz);
            entry.solid.scale.set(1 + bounce * 0.045, 1 - bounce * 0.07, 1 + bounce * 0.045);
          } else {
            entry.solid.position.set(entry.placement.cx, entry.placement.cy, entry.placement.cz);
            entry.solid.scale.set(1, 1, 1);
            entry.landedAt = null;
          }
        }
        continue;
      }
      this.applyEntryState(entry, t, now);
      if (!entry.landed) activeIndex = Math.min(activeIndex, entry.index);
    }

    // Активная цель — первая ещё не приземлившаяся деталь.
    const nextActive = this.entries.find((entry) => !entry.landed);
    if (nextActive) activeIndex = nextActive.index;
    this.anim.activeIndex = activeIndex;

    // Пульсация целей, парение стрелок и призраков.
    for (const entry of this.entries) {
      if (entry.landed) continue;
      const phase = entry.index * 0.85;
      entry.ghost.position.y = entry.placement.cy + Math.sin(now * 3 + phase) * 0.035;
      entry.arrow.position.y = entry.placement.top + 0.95 + Math.sin(now * 3.6 + phase) * 0.1;
      const arrowScale = 1 + Math.sin(now * 4.2 + phase) * 0.04;
      entry.arrow.scale.setScalar(arrowScale);
      const pulse = 0.5 + 0.5 * Math.sin(now * 5 + phase);
      for (const ring of entry.cue.userData.rings) {
        ring.scale.setScalar(0.94 + pulse * 0.12);
      }
    }
    this.factory.materials.cueFill.opacity = 0.2 + 0.12 * (0.5 + 0.5 * Math.sin(now * 4.5));

    // Подпись «Сюда!» следует за активной стрелкой.
    const active = this.entries[this.anim.activeIndex];
    if (active && !active.landed) {
      this.targetWorld.set(active.placement.cx, active.placement.top + 1.98, active.placement.cz);
      this.targetWorld.project(this.camera);
      const x = clamp((this.targetWorld.x * 0.5 + 0.5) * this.width, 78, this.width - 78);
      const y = clamp((-this.targetWorld.y * 0.5 + 0.5) * this.height, 72, this.height - 24);
      if (this.targetLabel) {
        this.targetLabel.style.left = `${x}px`;
        this.targetLabel.style.top = `${y}px`;
      }
      this.setTargetVisible(true, active.isBase ? 'Ставим основу' : 'Сюда!');
    } else {
      this.setTargetVisible(false);
    }

    if (t >= this.anim.duration) {
      const total = this.entries.length;
      this.anim = null;
      this.setTargetVisible(false);
      this.onState({ phase: 'done', placedCount: total, total, stepIndex: this.stepIndex });
    }
  }

  updateCameraTween(now) {
    if (!this.cameraTween) return;
    const k = clamp((now - this.cameraTween.start) / this.cameraTween.duration, 0, 1);
    const e = easeInOutCubic(k);
    this.camera.position.lerpVectors(this.cameraTween.fromPos, this.cameraTween.toPos, e);
    this.controls.target.lerpVectors(this.cameraTween.fromTarget, this.cameraTween.toTarget, e);
    if (k >= 1) this.cameraTween = null;
  }

  loop() {
    if (this.disposed) return;
    const now = performance.now() / 1000;
    const dt = Math.min(0.05, now - this.lastFrame);
    this.lastFrame = now;

    this.updateCameraTween(now);
    this.controls.update();
    this.updateAnimation(now, dt);
    this.updateFx(now, dt);
    this.renderer.render(this.scene, this.camera);
    if (this.warmup) {
      this.scene.remove(this.warmup);
      this.warmup = null;
    }
    if (this.anim?.pendingStart) {
      // Первый кадр (включая компиляцию шейдеров) готов — запускаем таймер.
      this.anim.startedAt = performance.now() / 1000;
      this.anim.pendingStart = false;
    }
    this.raf = requestAnimationFrame(this.loop);
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.resizeObserver?.disconnect();
    this.clearFx();
    this.clearRoot();
    this.controls?.dispose();
    this.factory?.dispose();
    this.environment?.dispose?.();
    this.renderer?.dispose();
    try {
      this.renderer?.forceContextLoss?.();
    } catch {
      // Контекст мог быть уже потерян браузером.
    }
  }
}

/**
 * Лёгкий статичный 3D-рендер модели: обложки картотеки, превью в мастере,
 * а также запасной вариант для моделей без готовой картинки.
 */
export class PreviewViewer {
  constructor(
    canvas,
    {
      fov = 27,
      direction = new THREE.Vector3(0.9, 0.66, 1.2),
      marginX = 0.9,
      marginY = 0.9,
      shadowOpacity = 0.14,
      targetShift = 0
    } = {}
  ) {
    this.canvas = canvas;
    this.container = canvas.parentElement;
    this.options = { fov, direction, marginX, marginY, targetShift };
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setClearColor(0x000000, 0);
    const { scene, environment } = setupScene(this.renderer, { transparent: true, shadowOpacity });
    this.scene = scene;
    this.environment = environment;
    this.camera = new THREE.PerspectiveCamera(fov, 1, 0.1, 220);
    this.factory = new BrickFactory();
    this.root = new THREE.Group();
    this.scene.add(this.root);
    this.current = null;
    this.width = 0;
    this.height = 0;
    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(this.container);
    this.handleResize();
  }

  handleResize() {
    const width = this.container.clientWidth;
    const height = this.container.clientHeight;
    if (!width || !height) return;
    this.width = width;
    this.height = height;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    if (this.current) {
      this.fit();
      this.render();
    }
  }

  setModel(model, geometry) {
    this.current = { model, geometry };
    this.root.clear();
    for (const item of geometry.placements) {
      this.root.add(this.factory.createBrick(item.brick, model.grid, 'solid'));
    }
    this.fit();
    this.render();
  }

  clear() {
    this.current = null;
    this.root.clear();
    this.render();
  }

  fit() {
    if (!this.current || !this.width || !this.height) return;
    const fit = modelFitPoints(this.current.model, this.current.geometry, { headroom: 0.2 });
    fit.targetY += this.options.targetShift;
    frameCamera(this.camera, fit, this.options.direction, {
      marginX: this.options.marginX,
      marginY: this.options.marginY
    });
  }

  render() {
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    this.resizeObserver?.disconnect();
    this.root.clear();
    this.factory?.dispose();
    this.environment?.dispose?.();
    this.renderer?.dispose();
    try {
      this.renderer?.forceContextLoss?.();
    } catch {
      // ignore
    }
  }
}
