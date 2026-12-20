import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { PALETTE } from './geometry.js';
import { WHEEL_SHAPES, getPartGeometry, partHeight } from './part-geometry.js';
import { buildInventoryPart } from './part-meshes.js';

export const BRICK_HEIGHT = 1.2;
export const BASE_HEIGHT = 0.4;
export const STUD_HEIGHT = 0.23;
export const STUD_RADIUS = 0.3;

/** Тёплый фон и акценты для 3D-сцены и интерфейса. */
export const CUE_COLORS = {
  coral: 0xff5d4a,
  yellow: 0xffd23f,
  ink: 0x24335e,
  white: 0xfffdf6
};

/**
 * Физические размеры и положение детали в мире.
 * Слой 0 — тонкая основа, кирпичик уровня 1 стоит прямо на ней.
 */
export function placementFor(brick, grid) {
  // Центр относительно середины поля, размеры в шагах шипов.
  if (brick.pose) {
    const { x, y, z, h, turn, w, d } = brick.pose;
    const def = getPartGeometry(brick.partNumber);
    return {
      cx: x, cy: y, cz: z, h, bottom: y - h / 2, top: y + h / 2, isBase: false,
      w: w ?? (turn % 2 ? def.d : def.w),
      d: d ?? (turn % 2 ? def.w : def.d)
    };
  }
  const isBase = brick.kind === 'base';
  const h = isBase ? BASE_HEIGHT : BRICK_HEIGHT;
  const bottom = isBase ? 0 : (grid.baseplate === false ? 0 : BASE_HEIGHT) + (brick.y - 1) * BRICK_HEIGHT;
  return {
    w: brick.w,
    d: brick.d,
    h,
    isBase,
    cx: brick.x + brick.w / 2 - grid.width / 2,
    cz: brick.z + brick.d / 2 - grid.depth / 2,
    bottom,
    cy: bottom + h / 2,
    top: bottom + h
  };
}

export function cellCenterWorld(x, z, grid, y = 0) {
  return new THREE.Vector3(x + 0.5 - grid.width / 2, y, z + 0.5 - grid.depth / 2);
}

function createStudGeometry() {
  const points = [
    new THREE.Vector2(STUD_RADIUS, 0),
    new THREE.Vector2(STUD_RADIUS, STUD_HEIGHT * 0.64),
    new THREE.Vector2(STUD_RADIUS * 0.94, STUD_HEIGHT * 0.84),
    new THREE.Vector2(STUD_RADIUS * 0.82, STUD_HEIGHT * 0.96),
    new THREE.Vector2(STUD_RADIUS * 0.64, STUD_HEIGHT),
    new THREE.Vector2(0, STUD_HEIGHT)
  ];
  const geometry = new THREE.LatheGeometry(points, 28);
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * Фабрика геометрий и материалов: кэширует их на одну сцену.
 */
export class BrickFactory {
  constructor() {
    this.bodyGeometryCache = new Map();
    this.lineGeometryCache = new Map();
    this.materialCache = new Map();
    this.partGeometryCache = new Map();
    this.cueGeometryCache = new Map();
    this.studGeometry = createStudGeometry();
    this.ringGeometry = new THREE.TorusGeometry(0.29, 0.055, 8, 28);
    this.arrowGeometries = {
      shaft: new THREE.CylinderGeometry(0.085, 0.085, 0.44, 18),
      cone: new THREE.ConeGeometry(0.27, 0.44, 24),
      cap: new THREE.SphereGeometry(0.12, 16, 12)
    };
    this.fxGeometries = {
      ring: new THREE.RingGeometry(0.42, 0.56, 36),
      bit: new THREE.BoxGeometry(0.17, 0.17, 0.17),
      star: new THREE.OctahedronGeometry(0.16, 0)
    };
    this.fxMaterials = {
      ring: new THREE.MeshBasicMaterial({
        color: CUE_COLORS.yellow,
        transparent: true,
        opacity: 0.95,
        side: THREE.DoubleSide,
        depthWrite: false
      }),
      yellow: new THREE.MeshBasicMaterial({ color: CUE_COLORS.yellow }),
      coral: new THREE.MeshBasicMaterial({ color: 0xff6b57 }),
      white: new THREE.MeshBasicMaterial({ color: 0xfffdf6 }),
      sky: new THREE.MeshBasicMaterial({ color: 0x6fc9f5 }),
      teal: new THREE.MeshBasicMaterial({ color: 0x2bc4b6 })
    };
    this.materials = {
      ghostEdge: new THREE.LineBasicMaterial({ color: CUE_COLORS.ink, transparent: true, opacity: 0.62 }),
      ghostEdgeSoft: new THREE.LineBasicMaterial({ color: CUE_COLORS.white, transparent: true, opacity: 0.85 }),
      cueFill: new THREE.MeshBasicMaterial({
        color: CUE_COLORS.coral,
        transparent: true,
        opacity: 0.24,
        depthWrite: false,
        side: THREE.DoubleSide
      }),
      cueLine: new THREE.LineBasicMaterial({ color: CUE_COLORS.coral, transparent: true, opacity: 0.95 }),
      ring: new THREE.MeshBasicMaterial({ color: CUE_COLORS.yellow }),
      arrow: new THREE.MeshBasicMaterial({ color: CUE_COLORS.coral }),
      arrowLight: new THREE.MeshBasicMaterial({ color: 0xfff3df })
    };
  }

  bodyGeometry(w, h, d, includeBaseGap = false) {
    const gap = includeBaseGap ? 0.07 : 0.035;
    const key = `${w.toFixed(2)}x${h.toFixed(2)}x${d.toFixed(2)}:${gap}`;
    if (!this.bodyGeometryCache.has(key)) {
      const radius = includeBaseGap ? 0.11 : 0.085;
      const geometry = new RoundedBoxGeometry(Math.max(w - gap, 0.16), h, Math.max(d - gap, 0.16), 3, radius);
      this.bodyGeometryCache.set(key, geometry);
    }
    return this.bodyGeometryCache.get(key);
  }

  edgeGeometry(w, h, d) {
    const key = `${w.toFixed(2)}x${h.toFixed(2)}x${d.toFixed(2)}`;
    if (!this.lineGeometryCache.has(key)) {
      const geometry = new THREE.EdgesGeometry(new THREE.BoxGeometry(w - 0.02, h + 0.01, d - 0.02), 20);
      this.lineGeometryCache.set(key, geometry);
    }
    return this.lineGeometryCache.get(key);
  }

  material(colorRef, variant = 'solid', transparent = false) {
    const hex =
      typeof colorRef === 'string' && colorRef.startsWith('#')
        ? colorRef
        : PALETTE[colorRef]?.hex || '#FF8B3D';
    const key = `${hex}:${variant}:${transparent ? 1 : 0}`;
    if (!this.materialCache.has(key)) {
      let material;
      if (variant === 'ghost') {
        material = new THREE.MeshStandardMaterial({
          color: hex,
          roughness: 0.42,
          metalness: 0,
          transparent: true,
          opacity: 0.34,
          depthWrite: false,
          envMapIntensity: 0.35
        });
      } else if (variant === 'ghostStud') {
        material = new THREE.MeshStandardMaterial({
          color: hex,
          roughness: 0.38,
          metalness: 0,
          transparent: true,
          opacity: 0.58,
          depthWrite: false,
          envMapIntensity: 0.35
        });
      } else if (transparent) {
        material = new THREE.MeshStandardMaterial({
          color: hex,
          roughness: 0.18,
          metalness: 0,
          transparent: true,
          opacity: 0.66,
          envMapIntensity: 0.95
        });
      } else {
        material = new THREE.MeshStandardMaterial({
          color: hex,
          roughness: 0.34,
          metalness: 0.02,
          envMapIntensity: 0.72
        });
      }
      this.materialCache.set(key, material);
    }
    return this.materialCache.get(key);
  }

  /** Группа детали с началом координат в её геометрическом центре. */
  createBrick(brick, grid, variant = 'solid') {
    if (brick.partId) return this.createInventoryPart(brick, grid, variant);
    const p = placementFor(brick, grid);
    const group = new THREE.Group();
    group.name = `brick-${brick.kind}-${brick.color}`;

    const isGhost = variant === 'ghost';
    const body = new THREE.Mesh(
      this.bodyGeometry(p.w, p.h, p.d, p.isBase),
      this.material(brick.color, isGhost ? 'ghost' : 'solid')
    );
    body.castShadow = !isGhost;
    body.receiveShadow = !isGhost;
    group.add(body);

    // Штырьки сверху: по одному на каждую клетку детали.
    const count = brick.w * brick.d;
    const studs = new THREE.InstancedMesh(
      this.studGeometry,
      this.material(brick.color, isGhost ? 'ghostStud' : 'solid'),
      count
    );
    const matrix = new THREE.Matrix4();
    let index = 0;
    for (let ix = 0; ix < brick.w; ix += 1) {
      for (let iz = 0; iz < brick.d; iz += 1) {
        const lx = ix - (brick.w - 1) / 2;
        const lz = iz - (brick.d - 1) / 2;
        matrix.makeTranslation(lx, p.h / 2, lz);
        studs.setMatrixAt(index, matrix);
        index += 1;
      }
    }
    studs.instanceMatrix.needsUpdate = true;
    studs.castShadow = !isGhost;
    studs.frustumCulled = false;
    group.add(studs);

    if (isGhost) {
      const edges = new THREE.LineSegments(this.edgeGeometry(p.w, p.h, p.d), this.materials.ghostEdge);
      edges.renderOrder = 3;
      group.add(edges);
    }

    group.position.set(p.cx, p.cy, p.cz);
    group.userData = { brick, placement: p, body, studs, variant };
    return group;
  }

  createInventoryPart(brick, grid, variant = 'solid') {
    const def = getPartGeometry(brick.partNumber);
    const p = placementFor(brick, grid);
    const group = new THREE.Group();
    group.name = `part-${brick.partNumber}-${brick.colorName || brick.colorId || ''}`;
    group.position.set(p.cx, p.cy, p.cz);
    group.rotation.y = ((brick.pose?.turn ?? brick.rot ?? 0) % 4) * (Math.PI / 2);
    if (!def) {
      // Без описания геометрии показываем хотя бы цветной параллелепипед.
      const body = new THREE.Mesh(
        this.bodyGeometry(p.w, p.h, p.d),
        this.material(brick.colorHex || '#FF8B3D', variant === 'ghost' ? 'ghost' : 'solid', Boolean(brick.transparent))
      );
      body.castShadow = variant !== 'ghost';
      body.receiveShadow = variant !== 'ghost';
      group.add(body);
      group.userData = { brick, placement: p, body, variant };
      return group;
    }
    buildInventoryPart(this, group, brick, def, {
      placement: p,
      logicalH: p.h,
      variant,
      cache: this.partGeometryCache
    });
    if (variant === 'ghost') {
      const vh = brick.pose ? p.h : Math.max(0.16, partHeight(def) * p.h);
      const edges = new THREE.LineSegments(this.edgeGeometry(brick.pose?.w ?? def.w, vh, brick.pose?.d ?? def.d), this.materials.ghostEdge);
      edges.position.y = -p.h / 2 + vh / 2;
      edges.renderOrder = 3;
      group.add(edges);
    }
    group.userData = { brick, placement: p, variant, definition: def };
    return group;
  }

  cueGeometry(w, d) {
    const key = `${w.toFixed(2)}x${d.toFixed(2)}`;
    if (!this.cueGeometryCache.has(key)) {
      this.cueGeometryCache.set(key, new THREE.PlaneGeometry(w + 0.42, d + 0.42));
    }
    return this.cueGeometryCache.get(key);
  }

  createCue(brick, grid, supportCells = []) {
    const p = placementFor(brick, grid);
    const group = new THREE.Group();
    group.name = 'target-cue';

    // Мягкий «коврик» цели под будущей деталью.
    const halo = new THREE.Mesh(this.cueGeometry(p.w, p.d), this.materials.cueFill);
    halo.rotation.x = -Math.PI / 2;
    halo.position.set(p.cx, p.bottom + 0.018, p.cz);
    halo.renderOrder = 2;
    group.add(halo);

    // Подсветка штырьков, с которыми произойдёт соединение.
    const rings = [];
    for (const cell of brick.pose ? [] : supportCells) {
      const ring = new THREE.Mesh(this.ringGeometry, this.materials.ring);
      ring.rotation.x = Math.PI / 2;
      const c = cellCenterWorld(cell.x, cell.z, grid, p.bottom + 0.035);
      ring.position.copy(c);
      ring.renderOrder = 4;
      group.add(ring);
      rings.push(ring);
    }

    group.userData = { halo, rings, haloMaterial: this.materials.cueFill, baseOpacity: this.materials.cueFill.opacity };
    return group;
  }

  createArrow() {
    const group = new THREE.Group();
    const shaft = new THREE.Mesh(this.arrowGeometries.shaft, this.materials.arrow);
    shaft.position.y = 0.48;
    const cone = new THREE.Mesh(this.arrowGeometries.cone, this.materials.arrow);
    cone.rotation.z = Math.PI;
    cone.position.y = 0.08;
    const cap = new THREE.Mesh(this.arrowGeometries.cap, this.materials.arrowLight);
    cap.position.y = 0.72;
    group.add(shaft, cone, cap);
    group.userData = { shaft, cone, cap };
    return group;
  }

  dispose() {
    for (const geometry of this.bodyGeometryCache.values()) geometry.dispose();
    for (const geometry of this.lineGeometryCache.values()) geometry.dispose();
    for (const geometry of this.partGeometryCache.values()) geometry.dispose();
    for (const geometry of this.cueGeometryCache.values()) geometry.dispose();
    for (const material of this.materialCache.values()) material.dispose();
    this.studGeometry.dispose();
    this.ringGeometry.dispose();
    for (const geometry of Object.values(this.arrowGeometries)) geometry.dispose();
    for (const geometry of Object.values(this.fxGeometries)) geometry.dispose();
    for (const material of Object.values(this.fxMaterials)) material.dispose();
    for (const material of Object.values(this.materials)) {
      if (material && typeof material.dispose === 'function') material.dispose();
    }
  }
}

/**
 * Общая настройка сцены: свет, окружение, тени и мягкая тень на «полу».
 */
export function setupScene(renderer, { transparent = true, shadowOpacity = 0.17 } = {}) {
  const scene = new THREE.Scene();
  if (!transparent) scene.background = new THREE.Color(0xfff4df);

  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new RoomEnvironment();
  const envTarget = pmrem.fromScene(envScene, 0.04);
  scene.environment = envTarget.texture;
  scene.environmentIntensity = 0.5;
  envScene.dispose?.();
  pmrem.dispose();

  const hemi = new THREE.HemisphereLight(0xfff6e5, 0x998a78, 1.35);
  scene.add(hemi);

  const key = new THREE.DirectionalLight(0xfff1d8, 2.65);
  key.position.set(8.5, 14, 10.5);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.camera.left = -9;
  key.shadow.camera.right = 9;
  key.shadow.camera.top = 11;
  key.shadow.camera.bottom = -7;
  key.shadow.camera.near = 2;
  key.shadow.camera.far = 40;
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.035;
  key.shadow.radius = 3.5;
  scene.add(key);

  const fill = new THREE.DirectionalLight(0xbfe0ff, 0.7);
  fill.position.set(-9, 6, -7);
  scene.add(fill);

  const rim = new THREE.DirectionalLight(0xffd6b0, 0.45);
  rim.position.set(-4, 9, 9);
  scene.add(rim);

  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(90, 90),
    new THREE.ShadowMaterial({ color: 0x1a2947, opacity: shadowOpacity })
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = 0.002;
  ground.receiveShadow = true;
  scene.add(ground);

  return { scene, lights: { hemi, key, fill, rim }, ground, environment: envTarget };
}

/** Визуальная высота детали над её логическим низом в мировых единицах. */
export function partVisualHeight(brick) {
  if (!brick?.partId) return BRICK_HEIGHT;
  const def = getPartGeometry(brick.partNumber);
  if (!def) return BRICK_HEIGHT;
  if (WHEEL_SHAPES.has(def.shape)) {
    const radius = Math.min(def.d / 2 - 0.06, 2.0);
    return radius * 2;
  }
  return partHeight(def) * BRICK_HEIGHT;
}

/**
 * Точки реальных деталей (углы кирпичиков и верхушек штырьков) для точной
 * подгонки камеры. В отличие от габаритного параллелепипеда, не оставляют
 * пустых полей вокруг узкой верхушки модели.
 */
export function modelFitPoints(model, geometry, { upToStep = Infinity, headroom = 0.25 } = {}) {
  const points = [];
  let minY = 0;
  let maxY = 0;
  for (const item of geometry.placements) {
    if (item.stepIndex > upToStep) continue;
    const p = placementFor(item.brick, model.grid);
    const visualHeight = item.brick.partId && !item.brick.pose
      ? Math.max(p.h + STUD_HEIGHT, partVisualHeight(item.brick))
      : p.h + STUD_HEIGHT;
    const top = p.bottom + visualHeight;
    maxY = Math.max(maxY, top);
    const hx = p.w / 2 + 0.06;
    const hz = p.d / 2 + 0.06;
    for (const sy of [p.bottom, top]) {
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          // Запас сверху нужен, чтобы летящая деталь не обрезалась краем кадра.
          const y = sy === top ? top + headroom : sy;
          points.push(new THREE.Vector3(p.cx + sx * hx, y, p.cz + sz * hz));
        }
      }
    }
  }
  if (points.length === 0) {
    points.push(new THREE.Vector3(-1, 0, -1), new THREE.Vector3(1, 2, 1));
  }
  const targetY = (minY + maxY + headroom) / 2 - 0.08;
  const center = new THREE.Box3().setFromPoints(points).getCenter(new THREE.Vector3());
  return { points, targetY, targetX: center.x, targetZ: center.z };
}

/**
 * Подбирает положение камеры так, чтобы модель плотно и целиком помещалась в кадр
 * при любом соотношении сторон (включая узкий мобильный экран).
 * Принимает результат modelFitPoints ({ points, targetY }) или старый bounds.
 */
export function frameCamera(
  camera,
  fit,
  direction = new THREE.Vector3(0.92, 0.7, 1.14),
  { marginX = 0.9, marginY = 0.86, targetY = null } = {}
) {
  const dir = direction.clone().normalize();
  let corners = fit.points;
  let defaultTargetY;
  if (!corners) {
    defaultTargetY = fit.height / 2 - 0.1;
    corners = [];
    for (const sx of [-1, 1]) {
      for (const sy of [0, 1]) {
        for (const sz of [-1, 1]) {
          corners.push(new THREE.Vector3((sx * fit.width) / 2, sy * fit.height, (sz * fit.depth) / 2));
        }
      }
    }
  }
  const projected = new THREE.Vector3();
  const upVector = new THREE.Vector3();

  const fitForTarget = (targetValue) => {
    const aim = new THREE.Vector3(fit.targetX ?? 0, targetValue, fit.targetZ ?? 0);
    const evaluate = (distance) => {
      camera.position.copy(aim).addScaledVector(dir, distance);
      camera.lookAt(aim);
      camera.updateMatrixWorld();
      camera.updateProjectionMatrix();
      let maxRatio = 0;
      for (const corner of corners) {
        projected.copy(corner).project(camera);
        maxRatio = Math.max(maxRatio, Math.abs(projected.x) / marginX, Math.abs(projected.y) / marginY);
      }
      return maxRatio;
    };
    let low = 4;
    let high = 400;
    for (let i = 0; i < 25; i += 1) {
      const mid = (low + high) / 2;
      if (evaluate(mid) > 1) low = mid;
      else high = mid;
    }
    camera.position.copy(aim).addScaledVector(dir, high * 1.002);
    camera.lookAt(aim);
    camera.updateMatrixWorld();
    camera.updateProjectionMatrix();
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const corner of corners) {
      projected.copy(corner).project(camera);
      minX = Math.min(minX, projected.x);
      maxX = Math.max(maxX, projected.x);
      minY = Math.min(minY, projected.y);
      maxY = Math.max(maxY, projected.y);
    }
    upVector.setFromMatrixColumn(camera.matrixWorld, 1);
    return { distance: high, centerY: (minY + maxY) / 2, upY: upVector.y };
  };

  // Подбираем высоту точки взгляда так, чтобы модель оказалась по центру кадра,
  // а не «съезжала» вниз из-за перспективы ближних углов основы.
  let currentTargetY = targetY ?? fit.targetY ?? defaultTargetY;
  let fitResult = fitForTarget(currentTargetY);
  for (let iteration = 0; iteration < 5; iteration += 1) {
    if (Math.abs(fitResult.centerY) < 0.008) break;
    const tanHalfFov = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
    const delta = (fitResult.centerY * fitResult.distance * tanHalfFov) / Math.max(0.3, fitResult.upY);
    currentTargetY += Math.max(-fitResult.distance * 0.25, Math.min(fitResult.distance * 0.25, delta));
    fitResult = fitForTarget(currentTargetY);
  }

  const target = new THREE.Vector3(fit.targetX ?? 0, currentTargetY, fit.targetZ ?? 0);
  const distance = fitResult.distance;
  camera.position.copy(target).addScaledVector(dir, distance);
  camera.near = 0.1;
  camera.far = Math.max(400, distance + 70);
  camera.lookAt(target);
  camera.updateMatrixWorld();
  camera.updateProjectionMatrix();
  return { distance, target };
}

/**
 * Габариты модели для камеры. Можно ограничить уже собранными шагами
 * (upToStep) и добавить запас сверху (headroom) для летящих деталей.
 */
export function modelBounds(model, geometry, { upToStep = Infinity, headroom = 0.25 } = {}) {
  let maxTopLevel = 1;
  for (const item of geometry.placements) {
    if (item.stepIndex > upToStep) continue;
    maxTopLevel = Math.max(maxTopLevel, item.brick.y + 1);
  }
  const height = BASE_HEIGHT + (maxTopLevel - 1) * BRICK_HEIGHT + STUD_HEIGHT + headroom;
  return {
    width: model.grid.width + 0.3,
    depth: model.grid.depth + 0.3,
    height,
    topLevel: maxTopLevel
  };
}
