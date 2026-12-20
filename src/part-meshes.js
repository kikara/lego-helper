/**
 * LEGO Helper — объёмные модели деталей набора 45300.
 *
 * Модуль строит узнаваемые упрощённые меши из примитивов Three.js по
 * описанию из part-geometry.js. Все размеры привязаны к сетке мастера:
 * след детали совпадает с w×d клетками, а высота — доля слоя кирпичика.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { partHeight } from './part-geometry.js';

const FIXED = {
  dark: '#1F2940',
  ink: '#24335E',
  black: '#05131D',
  white: '#FFFDF6',
  green: '#2FA35F',
  yellow: '#FFC83D',
  red: '#E8503A',
  gray: '#8E9BB0',
  orange: '#FE8A18',
  teal: '#1CA7A2'
};

function createShapeFromXZ(points) {
  const shape = new THREE.Shape();
  points.forEach(([x, z], index) => {
    if (index === 0) shape.moveTo(x, -z);
    else shape.lineTo(x, -z);
  });
  shape.closePath();
  return shape;
}

/**
 * Строит деталь внутри готовой группы (начало координат — центр слоя,
 * низ слоя на local y = -logicalH / 2).
 */
export function buildInventoryPart(factory, group, brick, def, { placement, logicalH, variant = 'solid', cache }) {
  const isGhost = variant === 'ghost';
  const baseY = -logicalH / 2;
  const vh = brick.pose ? logicalH : Math.max(0.16, partHeight(def) * logicalH);
  const w = def.w;
  const d = def.d;
  const transparent = Boolean(brick.transparent);
  const partMat = factory.material(brick.colorHex, isGhost ? 'ghost' : 'solid', transparent);
  const studMat = factory.material(brick.colorHex, isGhost ? 'ghostStud' : 'solid', transparent);
  const accentMat = (hex = FIXED.dark) => factory.material(hex, isGhost ? 'ghost' : 'solid');
  const darkMat = accentMat(FIXED.dark);

  const geom = (key, make) => {
    if (!cache.has(key)) cache.set(key, make());
    return cache.get(key);
  };
  const mesh = (geometry, material, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) => {
    const object = new THREE.Mesh(geometry, material);
    object.position.set(x, y, z);
    if (rx || ry || rz) object.rotation.set(rx, ry, rz);
    object.castShadow = !isGhost;
    object.receiveShadow = !isGhost;
    group.add(object);
    return object;
  };
  const boxGeom = (bw, bh, bd) => factory.bodyGeometry(bw, bh, bd);
  const roundedGeom = (bw, bh, bd, radius = 0.12) =>
    geom(`rbox:${bw.toFixed(3)}:${bh.toFixed(3)}:${bd.toFixed(3)}:${radius}`, () =>
      new RoundedBoxGeometry(Math.max(bw - 0.035, 0.14), bh, Math.max(bd - 0.035, 0.14), 3, radius)
    );
  const cylinderGeom = (rTop, rBottom, height, segments = 24) =>
    geom(`cyl:${rTop.toFixed(3)}:${rBottom.toFixed(3)}:${height.toFixed(3)}:${segments}`, () =>
      new THREE.CylinderGeometry(rTop, rBottom, height, segments)
    );
  const torusGeom = (radius, tube, radial = 8, tubular = 28) =>
    geom(`torus:${radius.toFixed(3)}:${tube.toFixed(3)}:${radial}:${tubular}`, () =>
      new THREE.TorusGeometry(radius, tube, radial, tubular)
    );
  const sphereGeom = (radius, widthSeg = 18, heightSeg = 12) =>
    geom(`sphere:${radius.toFixed(3)}:${widthSeg}:${heightSeg}`, () =>
      new THREE.SphereGeometry(radius, widthSeg, heightSeg)
    );
  const coneGeom = (radius, height, segments = 12) =>
    geom(`cone:${radius.toFixed(3)}:${height.toFixed(3)}:${segments}`, () =>
      new THREE.ConeGeometry(radius, height, segments)
    );

  const gridPositions = (cols = w, rows = d) => {
    const positions = [];
    for (let ix = 0; ix < cols; ix += 1) {
      for (let iz = 0; iz < rows; iz += 1) {
        positions.push({ x: ix - (cols - 1) / 2, z: iz - (rows - 1) / 2 });
      }
    }
    return positions;
  };
  const addStuds = (positions, material = studMat, topY = baseY + vh) => {
    if (!positions.length) return;
    const instanced = new THREE.InstancedMesh(factory.studGeometry, material, positions.length);
    const matrix = new THREE.Matrix4();
    positions.forEach((pos, index) => {
      matrix.makeTranslation(pos.x, topY, pos.z);
      instanced.setMatrixAt(index, matrix);
    });
    instanced.instanceMatrix.needsUpdate = true;
    instanced.castShadow = !isGhost;
    instanced.frustumCulled = false;
    group.add(instanced);
  };
  const addAxleHole = (x = 0, y = baseY + vh + 0.012, z = 0, size = 0.32) => {
    mesh(cylinderGeom(size * 0.85, size * 0.85, 0.035, 20), darkMat, x, y, z);
    mesh(boxGeom(size * 1.35, 0.045, size * 0.36), darkMat, x, y + 0.004, z);
    mesh(boxGeom(size * 0.36, 0.045, size * 1.35), darkMat, x, y + 0.004, z);
  };
  const holePositions = (length, count, axis = 'z', other = 0) => {
    const positions = [];
    if (count <= 0) return positions;
    if (count === 1) return [{ a: other, b: 0 }];
    for (let i = 0; i < count; i += 1) {
      const t = i / (count - 1);
      positions.push({ a: other, b: -length / 2 + 0.5 + t * (length - 1) });
    }
    return positions;
  };

  const profileExtrude = (buildShape, width, key) =>
    geom(key, () => {
      const geometry = new THREE.ExtrudeGeometry(buildShape(), {
        depth: Math.max(width - 0.04, 0.2),
        bevelEnabled: false,
        steps: 1,
        curveSegments: 18
      });
      geometry.translate(0, 0, -(width - 0.04) / 2);
      geometry.rotateY(-Math.PI / 2);
      geometry.translate(0, baseY, 0);
      geometry.computeVertexNormals();
      return geometry;
    });
  const flatExtrude = (shape, thickness, key) =>
    geom(key, () => {
      const geometry = new THREE.ExtrudeGeometry(shape, {
        depth: thickness,
        bevelEnabled: false,
        steps: 1,
        curveSegments: 24
      });
      geometry.rotateX(-Math.PI / 2);
      geometry.translate(0, baseY, 0);
      geometry.computeVertexNormals();
      return geometry;
    });

  const shape = def.shape;

  if (shape === 'brick') {
    mesh(boxGeom(w, vh, d), partMat, 0, baseY + vh / 2, 0);
    addStuds(gridPositions());
    if (def.variant === 'side-stud') {
      mesh(factory.studGeometry, studMat, w / 2 - 0.02, baseY + vh / 2, 0, 0, 0, -Math.PI / 2);
    } else if (def.variant === 'pin-hole') {
      mesh(cylinderGeom(0.22, 0.22, 0.04, 18), darkMat, 0, baseY + vh / 2, d / 2 - 0.48, Math.PI / 2, 0, 0);
      mesh(cylinderGeom(0.22, 0.22, 0.04, 18), darkMat, 0, baseY + vh / 2, -(d / 2 - 0.48), Math.PI / 2, 0, 0);
    }
    return;
  }

  if (shape === 'plate') {
    if (def.variant === 'rounded-end') {
      const radius = d / 2 - 0.04;
      const boxW = Math.max(w - d / 2 - 0.04, 0.3);
      mesh(boxGeom(boxW, vh, d), partMat, -w / 2 + boxW / 2, baseY + vh / 2, 0);
      mesh(cylinderGeom(radius, radius, vh, 24), partMat, -w / 2 + boxW, baseY + vh / 2, 0);
      const studs = gridPositions().filter((pos) => !(pos.x > w / 2 - 1 && Math.abs(pos.z) < 0.1));
      addStuds(studs);
      mesh(cylinderGeom(0.22, 0.22, 0.035, 18), darkMat, w / 2 - 0.55, baseY + vh + 0.01, 0);
    } else {
      mesh(boxGeom(w, vh, d), partMat, 0, baseY + vh / 2, 0);
      addStuds(gridPositions());
    }
    return;
  }

  if (shape === 'tile' || shape === 'round-tile') {
    if (shape === 'tile') {
      mesh(boxGeom(w, vh, d), partMat, 0, baseY + vh / 2, 0);
    } else {
      const radius = Math.min(w, d) / 2 - 0.04;
      mesh(cylinderGeom(radius, radius, vh, 28), partMat, 0, baseY + vh / 2, 0);
      if (def.variant === 'eye') {
        const eyeRadius = Math.min(w, d) >= 2 ? 0.3 : 0.17;
        const offset = Math.min(w, d) >= 2 ? 0.28 : 0.08;
        mesh(cylinderGeom(eyeRadius, eyeRadius, 0.025, 20), accentMat(FIXED.black), offset, baseY + vh + 0.012, -offset);
        mesh(sphereGeom(eyeRadius * 0.34, 10, 8), accentMat(FIXED.white), offset - eyeRadius * 0.25, baseY + vh + 0.028, -offset + eyeRadius * 0.18);
      } else if (def.variant === 'hole') {
        mesh(cylinderGeom(0.3, 0.3, 0.04, 20), darkMat, 0, baseY + vh + 0.01, 0);
      }
    }
    return;
  }

  if (shape === 'round-brick' || shape === 'round-plate') {
    const radius = Math.min(w, d) / 2 - 0.04;
    if (shape === 'round-plate' && def.variant === 'rounded-bottom') {
      mesh(cylinderGeom(radius, radius * 0.68, vh, 28), partMat, 0, baseY + vh / 2, 0);
    } else {
      mesh(cylinderGeom(radius, radius, vh, 28), partMat, 0, baseY + vh / 2, 0);
    }
    if (def.variant === 'axle-hole') {
      addAxleHole(0, baseY + vh + 0.012, 0, 0.36);
    } else if (def.variant === 'pin-hole') {
      mesh(cylinderGeom(0.34, 0.34, 0.035, 20), darkMat, 0, baseY + vh + 0.01, 0);
    } else if (def.variant === 'jumper') {
      addStuds([{ x: 0, z: 0 }]);
    } else if (def.studs !== false) {
      if (w === 1 && d === 1) addStuds([{ x: 0, z: 0 }]);
      else addStuds(gridPositions());
    }
    return;
  }

  if (shape === 'slope' || shape === 'inverted-slope') {
    const geometry = profileExtrude(
      () => {
        const s = new THREE.Shape();
        const half = d / 2 - 0.02;
        if (shape === 'slope') {
          s.moveTo(-half, 0);
          s.lineTo(half, 0);
          s.lineTo(half, 0.19);
          s.lineTo(-half + 0.96, vh);
          s.lineTo(-half, vh);
        } else {
          s.moveTo(-half, 0);
          s.lineTo(-half + 0.96, 0);
          s.lineTo(half, vh * 0.82);
          s.lineTo(half, vh);
          s.lineTo(-half, vh);
        }
        s.closePath();
        return s;
      },
      w,
      `slope:${shape}:${w}:${d}:${vh.toFixed(3)}`
    );
    mesh(geometry, partMat);
    if (def.studs !== false) {
      if (shape === 'slope') {
        const row = [];
        for (let ix = 0; ix < w; ix += 1) row.push({ x: ix - (w - 1) / 2, z: -(d - 1) / 2 });
        addStuds(row, studMat, baseY + vh);
      } else {
        addStuds(gridPositions(), studMat, baseY + vh);
      }
    }
    return;
  }

  if (shape === 'curved' || shape === 'double-curved') {
    const geometry = profileExtrude(
      () => {
        const s = new THREE.Shape();
        const half = d / 2 - 0.02;
        if (shape === 'curved') {
          s.moveTo(-half, 0);
          s.lineTo(half, 0);
          s.quadraticCurveTo(half, vh, -half, vh);
        } else {
          s.moveTo(-half, 0);
          s.lineTo(half, 0);
          s.quadraticCurveTo(half, vh * 0.78, 0, vh);
          s.quadraticCurveTo(-half, vh * 0.78, -half, 0);
        }
        s.closePath();
        return s;
      },
      w,
      `curved:${shape}:${w}:${d}:${vh.toFixed(3)}`
    );
    mesh(geometry, partMat);
    return;
  }

  if (shape === 'technic-brick' || shape === 'technic-beam') {
    const isBeam = shape === 'technic-beam';
    mesh(isBeam ? roundedGeom(w, vh, d, 0.14) : boxGeom(w, vh, d), partMat, 0, baseY + vh / 2, 0);
    if (!isBeam) addStuds(gridPositions());
    const holes = def.holes || Math.max(1, Math.round(d - 1));
    const positions = holePositions(d - 1, holes);
    for (const { b } of positions) {
      for (const side of [-1, 1]) {
        mesh(
          cylinderGeom(0.23, 0.23, 0.045, 18),
          darkMat,
          side * (w / 2 - 0.005),
          baseY + vh / 2,
          b,
          0,
          0,
          Math.PI / 2
        );
      }
    }
    if (def.variant === 'axle-hole') {
      addAxleHole(0, baseY + vh + 0.012, 0, 0.3);
    }
    return;
  }

  if (shape === 'technic-plate') {
    if (brick.pose) addStuds(gridPositions());
    mesh(boxGeom(w, vh, d), partMat, 0, baseY + vh / 2, 0);
    const holes = def.holes || Math.max(1, Math.round(d - 1));
    const positions = holePositions(d - 1, holes);
    for (const { b } of positions) {
      mesh(cylinderGeom(0.25, 0.25, 0.035, 18), darkMat, 0, baseY + vh + 0.008, b);
      mesh(torusGeom(0.25, 0.035, 6, 20), partMat, 0, baseY + vh + 0.015, b, Math.PI / 2, 0, 0);
    }
    return;
  }

  if (shape === 'l-beam') {
    const armW = 0.86;
    const armH = vh;
    mesh(roundedGeom(1, armH, d, 0.12), partMat, -(w - 1) / 2, baseY + armH / 2, 0);
    mesh(roundedGeom(w, armH, 1, 0.12), partMat, 0, baseY + armH / 2, (d - 1) / 2);
    const holeCount = def.holes || Math.min(d, w);
    for (let i = 0; i < holeCount; i += 1) {
      const z = -(d - 1) / 2 + (i * (d - 1)) / Math.max(1, holeCount - 1);
      mesh(cylinderGeom(0.23, 0.23, 0.035, 18), darkMat, -(w - 1) / 2, baseY + armH + 0.012, z);
    }
    for (let i = 0; i < w; i += 1) {
      mesh(cylinderGeom(0.23, 0.23, 0.035, 18), darkMat, i - (w - 1) / 2, baseY + armH + 0.012, (d - 1) / 2);
    }
    return;
  }

  // Поперечные соединения Technic. Центр детали совпадает с осью.
  if (brick.pose && (shape === 'bush' || shape === 'connector')) {
    const length = brick.pose.w;
    mesh(cylinderGeom(vh / 2, vh / 2, length, 28), partMat, 0, 0, 0, 0, 0, Math.PI / 2);
    return;
  }

  if (shape === 'axle') {
    const length = Math.max(d - 0.12, 0.4);
    const centerY = baseY + vh / 2;
    mesh(boxGeom(0.18, 0.34, length), partMat, 0, centerY, 0);
    mesh(boxGeom(0.34, 0.18, length), partMat, 0, centerY, 0);
    if (def.variant === 'stop') {
      mesh(cylinderGeom(0.3, 0.3, 0.14, 18), partMat, 0, centerY, -length / 2 + 0.35, Math.PI / 2, 0, 0);
    }
    return;
  }

  if (shape === 'pin') {
    const length = Math.max(d - 0.12, 0.4);
    const centerY = baseY + vh / 2;
    mesh(cylinderGeom(0.17, 0.17, length, 18), partMat, 0, centerY, 0, Math.PI / 2, 0, 0);
    for (const z of [-length / 2 + 0.16, length / 2 - 0.16]) {
      mesh(cylinderGeom(0.25, 0.25, 0.1, 18), partMat, 0, centerY, z, Math.PI / 2, 0, 0);
    }
    if (def.variant === 'axle-pin') {
      mesh(boxGeom(0.18, 0.34, length * 0.45), partMat, 0, centerY, -length * 0.25);
      mesh(boxGeom(0.34, 0.18, length * 0.45), partMat, 0, centerY, -length * 0.25);
    }
    return;
  }

  if (shape === 'bush') {
    mesh(cylinderGeom(0.34, 0.34, vh, 22), partMat, 0, baseY + vh / 2, 0);
    mesh(cylinderGeom(0.4, 0.4, Math.min(0.1, vh * 0.25), 22), partMat, 0, baseY + 0.05, 0);
    addAxleHole(0, baseY + vh + 0.012, 0, 0.3);
    return;
  }

  if (shape === 'connector') {
    if (def.variant === 'flexible') {
      const centerY = baseY + vh / 2;
      for (const z of [-0.45, 0.45]) {
        mesh(cylinderGeom(0.31, 0.31, vh * 0.8, 20), partMat, 0, centerY, z);
        mesh(cylinderGeom(0.16, 0.16, vh * 0.82, 16), darkMat, 0, centerY, z);
      }
      mesh(boxGeom(0.2, vh * 0.25, 0.7), partMat, 0, centerY, 0);
    } else if (def.variant === 'round-slotted') {
      mesh(cylinderGeom(0.42, 0.42, vh, 22), partMat, 0, baseY + vh / 2, 0);
      mesh(cylinderGeom(0.26, 0.26, vh + 0.03, 18), darkMat, 0, baseY + vh / 2 + 0.012, 0);
      mesh(boxGeom(0.82, 0.04, 0.12), darkMat, 0, baseY + vh + 0.005, 0);
    } else {
      const centerY = baseY + vh / 2;
      mesh(cylinderGeom(0.4, 0.4, vh, 22), partMat, 0, centerY, 0);
      mesh(cylinderGeom(0.22, 0.22, vh + 0.02, 16), darkMat, 0, centerY + 0.01, 0);
      if (def.variant === 'angled-1' || def.variant === 'angled-3' || def.variant === 'angled-4') {
        const angle =
          def.variant === 'angled-1' ? Math.PI / 4 : def.variant === 'angled-3' ? (Math.PI * 3) / 4 : (Math.PI * 7) / 8;
        const arm = mesh(boxGeom(0.26, 0.26, 0.52), partMat, Math.sin(angle) * 0.24, centerY + 0.02, Math.cos(angle) * 0.24, 0, angle, 0);
        arm.userData.connectorArm = true;
      }
    }
    return;
  }

  if (shape === 'connector-plate') {
    mesh(boxGeom(w, vh, d), partMat, 0, baseY + vh / 2, 0);
    for (const z of [-0.48, 0.48]) {
      mesh(cylinderGeom(0.23, 0.23, 0.035, 18), darkMat, 0, baseY + vh + 0.01, z);
    }
    return;
  }

  if (shape === 'gear') {
    const teeth = def.teeth || 12;
    const outer = Math.min(w, d) / 2 - 0.06;
    const root = outer * 0.78;
    const gearShape = new THREE.Shape();
    const pointCount = teeth * 4;
    for (let i = 0; i < pointCount; i += 1) {
      const angle = (i / pointCount) * Math.PI * 2;
      const radius = i % 4 === 1 || i % 4 === 2 ? outer : root;
      const x = Math.cos(angle) * radius;
      const y = Math.sin(angle) * radius;
      if (i === 0) gearShape.moveTo(x, y);
      else gearShape.lineTo(x, y);
    }
    gearShape.closePath();
    const key = `gear:${teeth}:${w}:${d}:${vh.toFixed(3)}`;
    mesh(flatExtrude(gearShape, vh, key), partMat);
    if (def.variant === 'bevel' || def.variant === 'double-bevel') {
      mesh(torusGeom(outer * 0.42, outer * 0.12, 8, 24), partMat, 0, baseY + vh + 0.02, 0, Math.PI / 2, 0, 0);
    }
    addAxleHole(0, baseY + vh + 0.03, 0, Math.max(0.26, outer * 0.32));
    return;
  }

  if (shape === 'gear-rack') {
    mesh(boxGeom(0.58, vh, d, 0.08), partMat, -0.14, baseY + vh / 2, 0);
    const count = Math.max(4, Math.round(d * 1.15));
    for (let i = 0; i < count; i += 1) {
      const z = -d / 2 + 0.3 + (i * (d - 0.55)) / Math.max(1, count - 1);
      mesh(boxGeom(0.34, vh, 0.22), partMat, 0.3, baseY + vh / 2, z);
    }
    return;
  }

  if (shape === 'worm-gear') {
    const centerY = baseY + vh / 2;
    mesh(cylinderGeom(0.32, 0.32, d - 0.12, 22), partMat, 0, centerY, 0, Math.PI / 2, 0, 0);
    const rings = 5;
    for (let i = 0; i < rings; i += 1) {
      const z = -d / 2 + 0.25 + (i * (d - 0.5)) / Math.max(1, rings - 1);
      mesh(torusGeom(0.34, 0.06, 7, 22), partMat, 0, centerY, z);
    }
    return;
  }

  if (brick.pose && shape === 'belt') {
    // Две прямые касательные и две полуокружности в плоскости шкивов.
    const radius = brick.pose.radius;
    const dy = vh / 2 - radius;
    const dz = brick.pose.d / 2 - radius;
    const angle = Math.atan2(dy, -dz);
    const points = [];
    for (const sign of [1, -1]) {
      const start = angle + (sign === 1 ? -1 : 1) * Math.PI / 2;
      for (let i = 0; i <= 32; i++) {
        const a = start + i * Math.PI / 32;
        points.push(new THREE.Vector3(0, sign * dy + radius * Math.sin(a), -sign * dz + radius * Math.cos(a)));
      }
    }
    const path = new THREE.CatmullRomCurve3(points, true);
    mesh(geom(`belt:${dy}:${dz}:${radius}`, () => new THREE.TubeGeometry(path, 160, 0.075, 8, true)), partMat);
    return;
  }

  if (brick.pose && ['wheel', 'tire', 'pulley'].includes(shape)) {
    const radius = vh / 2;
    const width = brick.pose.w;
    if (shape === 'tire') {
      const tube = radius - brick.pose.innerRadius;
      const tire = mesh(torusGeom(radius - tube / 2, tube / 2, 20, 56), partMat, 0, 0, 0, 0, Math.PI / 2);
      tire.scale.z = width / tube;
      return;
    }
    const pulley = shape === 'pulley';
    const disk = (r, length, x, material) =>
      mesh(cylinderGeom(r, r, length, 48), material, x, 0, 0, 0, 0, Math.PI / 2);
    disk(pulley ? radius - 0.15 : radius, width, 0, partMat);
    for (const side of [-1, 1]) {
      const x = side * (width / 2 - 0.06);
      if (pulley) disk(radius, 0.12, x, partMat);
      else mesh(torusGeom(radius * 0.78, 0.12, 12, 36), partMat, x, 0, 0, 0, Math.PI / 2);
    }
    disk(0.23, width + 0.02, 0, darkMat);
    return;
  }

  if (shape === 'wheel' || shape === 'tire' || shape === 'pulley') {
    const radius = Math.min(d / 2 - 0.06, 2.0);
    const centerY = baseY + radius;
    if (shape === 'tire') {
      const tube = Math.min(0.3, radius * 0.27);
      const R = Math.max(0.18, radius - tube);
      mesh(torusGeom(R, tube, 10, 36), partMat, 0, centerY, 0, 0, Math.PI / 2, 0);
      return;
    }
    const thickness = Math.max(0.36, w * 0.58);
    if (shape === 'pulley') {
      mesh(cylinderGeom(radius * 0.78, radius * 0.78, thickness + 0.06, 32), partMat, 0, centerY, 0, 0, 0, Math.PI / 2);
      for (const x of [-thickness / 2, thickness / 2]) {
        mesh(cylinderGeom(radius, radius, 0.16, 32), partMat, x, centerY, 0, 0, 0, Math.PI / 2);
      }
    } else {
      mesh(cylinderGeom(radius, radius, thickness, 32), partMat, 0, centerY, 0, 0, 0, Math.PI / 2);
      for (const x of [-(thickness / 2 + 0.01), thickness / 2 + 0.01]) {
        mesh(torusGeom(radius * 0.56, 0.07, 7, 28), partMat, x, centerY, 0, 0, Math.PI / 2, 0);
      }
    }
    mesh(cylinderGeom(0.26, 0.26, thickness + 0.08, 18), darkMat, 0, centerY, 0, 0, 0, Math.PI / 2);
    mesh(boxGeom(thickness + 0.08, 0.3, 0.3), darkMat, 0, centerY, 0);
    return;
  }

  if (shape === 'belt') {
    const outer = Math.min(w, d) / 2 - 0.09;
    const tube = Math.min(0.11, outer * 0.22);
    const R = outer - tube;
    mesh(torusGeom(R, tube, 8, 36), partMat, 0, baseY + tube + 0.02, 0, Math.PI / 2, 0, 0);
    return;
  }

  if (shape === 'string') {
    const loops = [
      { r: 0.62, x: 0, z: 0, y: 0.09 },
      { r: 0.52, x: 0.06, z: -0.04, y: 0.17 },
      { r: 0.42, x: -0.04, z: 0.06, y: 0.25 }
    ];
    for (const loop of loops) {
      mesh(torusGeom(loop.r, 0.065, 7, 28), partMat, loop.x, baseY + loop.y, loop.z, Math.PI / 2, 0, 0);
    }
    return;
  }

  if (shape === 'chain') {
    const links = 7;
    for (let i = 0; i < links; i += 1) {
      const t = i / (links - 1);
      const z = -d / 2 + 0.35 + t * (d - 0.7);
      const x = (i % 2 === 0 ? -0.12 : 0.12) + Math.sin(t * Math.PI) * 0.15;
      const link = mesh(
        torusGeom(0.15, 0.05, 6, 14),
        partMat,
        x,
        baseY + 0.09,
        z,
        Math.PI / 2,
        i % 2 === 0 ? 0 : Math.PI / 2,
        0
      );
      link.scale.set(1, 1.25, 1);
    }
    return;
  }

  if (shape === 'reel') {
    const radius = Math.min(w, d) / 2 - 0.08;
    const flange = 0.14;
    mesh(cylinderGeom(radius, radius, flange, 28), partMat, 0, baseY + flange / 2, 0);
    mesh(cylinderGeom(radius, radius, flange, 28), partMat, 0, baseY + vh - flange / 2, 0);
    mesh(cylinderGeom(radius * 0.5, radius * 0.5, Math.max(0.12, vh - flange * 2), 24), partMat, 0, baseY + vh / 2, 0);
    mesh(cylinderGeom(0.22, 0.22, vh + 0.04, 16), darkMat, 0, baseY + vh / 2 + 0.01, 0);
    return;
  }

  if (shape === 'flower') {
    const green = accentMat(FIXED.green);
    const yellow = accentMat(FIXED.yellow);
    const stemH = vh * 0.72;
    mesh(cylinderGeom(0.07, 0.09, stemH, 12), green, 0, baseY + stemH / 2, 0);
    for (const side of [-1, 1]) {
      const leaf = mesh(sphereGeom(0.19, 12, 8), green, side * 0.28, baseY + stemH * 0.42, 0.08 * side);
      leaf.scale.set(1.4, 0.35, 0.8);
      leaf.rotation.z = side * 0.4;
    }
    const topY = baseY + stemH + 0.1;
    for (let i = 0; i < 5; i += 1) {
      const angle = (i / 5) * Math.PI * 2;
      mesh(sphereGeom(0.21, 14, 10), partMat, Math.cos(angle) * 0.34, topY, Math.sin(angle) * 0.34);
    }
    mesh(sphereGeom(0.18, 14, 10), yellow, 0, topY + 0.04, 0);
    return;
  }

  if (shape === 'leaves') {
    for (let i = 0; i < 4; i += 1) {
      const angle = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const leaf = mesh(sphereGeom(0.28, 12, 8), partMat, Math.cos(angle) * 0.42, baseY + 0.16, Math.sin(angle) * 0.42);
      leaf.scale.set(1.45, 0.28, 0.85);
      leaf.rotation.y = -angle;
      leaf.rotation.z = Math.sin(angle) * 0.22;
    }
    return;
  }

  if (shape === 'grass') {
    for (let i = 0; i < 3; i += 1) {
      const angle = (i / 3) * Math.PI * 2;
      const lean = 0.14;
      const blade = mesh(
        coneGeom(0.09, vh, 8),
        partMat,
        Math.cos(angle) * 0.14,
        baseY + vh / 2,
        Math.sin(angle) * 0.14,
        Math.sin(angle) * lean,
        0,
        -Math.cos(angle) * lean
      );
      blade.scale.set(0.75, 1, 0.55);
    }
    return;
  }

  if (shape === 'snowboard') {
    mesh(roundedGeom(w * 0.72, vh, d - 0.1, 0.26), partMat, 0, baseY + vh / 2, 0);
    for (const side of [-1, 1]) {
      const tip = mesh(roundedGeom(w * 0.62, vh * 0.8, 0.42, 0.16), partMat, 0, baseY + vh * 0.6, side * (d / 2 - 0.18));
      tip.rotation.x = side * -0.38;
    }
    return;
  }

  if (shape === 'turntable') {
    const baseH = vh * 0.42;
    const topH = vh * 0.36;
    mesh(roundedGeom(w, baseH, d, 0.12), partMat, 0, baseY + baseH / 2, 0);
    const radius = Math.min(w, d) / 2 - 0.28;
    mesh(cylinderGeom(radius, radius, topH, 32), partMat, 0, baseY + baseH + topH / 2, 0);
    mesh(cylinderGeom(0.24, 0.24, 0.04, 18), darkMat, 0, baseY + baseH + topH + 0.01, 0);
    for (const [sx, sz] of [
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 1]
    ]) {
      mesh(cylinderGeom(0.1, 0.1, 0.04, 12), darkMat, sx * (w / 2 - 0.34), baseY + baseH + 0.01, sz * (d / 2 - 0.34));
    }
    return;
  }

  if (shape === 'lever') {
    const baseH = vh * 0.52;
    mesh(roundedGeom(w * 0.92, baseH, d - 0.1, 0.12), partMat, 0, baseY + baseH / 2, 0);
    const black = accentMat(FIXED.black);
    mesh(cylinderGeom(0.16, 0.16, 0.24, 16), black, 0, baseY + baseH + 0.11, -0.15, Math.PI / 2, 0, 0);
    mesh(roundedGeom(0.2, 0.2, d - 0.25, 0.08), black, 0, baseY + baseH + 0.19, 0, -0.22, 0, 0);
    return;
  }

  if (shape === 'separator') {
    mesh(roundedGeom(w * 0.62, vh, d - 0.75, 0.1), partMat, 0, baseY + vh / 2, -0.2);
    for (const side of [-1, 1]) {
      mesh(roundedGeom(0.16, vh * 0.5, 0.62, 0.05), partMat, side * 0.18, baseY + vh * 0.28, d / 2 - 0.32);
    }
    return;
  }

  if (shape === 'ball-joint') {
    mesh(cylinderGeom(0.28, 0.28, 0.26, 18), partMat, 0, baseY + 0.13, 0);
    mesh(boxGeom(0.34, 0.34, 0.34), partMat, 0, baseY + 0.3, 0);
    const sphere = sphereGeom(0.34, 20, 14);
    mesh(sphere, partMat, 0, baseY + vh - 0.34, 0);
    mesh(cylinderGeom(0.09, 0.09, 0.7, 10), darkMat, 0, baseY + vh - 0.34, 0, Math.PI / 2, 0, 0);
    return;
  }

  if (shape === 'ball-brick') {
    const bodyH = vh * 0.56;
    mesh(boxGeom(w, bodyH, d), partMat, 0, baseY + bodyH / 2, 0);
    if (def.variant === 'double-balls') {
      for (const [sx, sz] of [
        [-1, -1],
        [1, -1],
        [-1, 1],
        [1, 1]
      ]) {
        mesh(sphereGeom(0.21, 14, 10), partMat, sx * 0.45, baseY + bodyH + 0.1, sz * 0.45);
      }
      addAxleHole(0, baseY + bodyH + 0.01, 0, 0.3);
    } else {
      mesh(sphereGeom(0.4, 20, 14), partMat, 0, baseY + bodyH + 0.26, 0);
      for (const side of [-1, 1]) {
        mesh(cylinderGeom(0.2, 0.2, 0.04, 16), darkMat, side * (w / 2 - 0.005), baseY + bodyH / 2, side * 0.3, 0, 0, Math.PI / 2);
      }
      for (const side of [-1, 1]) {
        mesh(cylinderGeom(0.2, 0.2, 0.04, 16), darkMat, side * 0.32, baseY + bodyH + 0.01, side * 0.32);
      }
    }
    return;
  }

  if (shape === 'ball-socket') {
    const bodyH = vh * 0.52;
    mesh(roundedGeom(w, bodyH, d, 0.12), partMat, 0, baseY + bodyH / 2, 0);
    mesh(cylinderGeom(0.62, 0.68, vh * 0.38, 24), partMat, 0, baseY + bodyH + vh * 0.17, 0);
    mesh(cylinderGeom(0.4, 0.4, 0.06, 20), darkMat, 0, baseY + bodyH + vh * 0.36 + 0.01, 0);
    mesh(torusGeom(0.6, 0.07, 7, 28), partMat, 0, baseY + bodyH + vh * 0.36 + 0.04, 0, Math.PI / 2, 0, 0);
    return;
  }

  if (shape === 'gearbox') {
    mesh(roundedGeom(w, vh * 0.98, d, 0.14), partMat, 0, baseY + vh * 0.49, 0);
    const inner = accentMat(FIXED.gray);
    for (const z of [-0.8, 0.75]) {
      mesh(cylinderGeom(0.46, 0.46, 0.26, 20), inner, 0, baseY + vh * 0.52, z, 0, 0, Math.PI / 2);
      mesh(cylinderGeom(0.18, 0.18, 0.34, 14), darkMat, 0, baseY + vh * 0.52, z, 0, 0, Math.PI / 2);
    }
    addAxleHole(0, baseY + vh * 0.98 + 0.01, 0, 0.3);
    return;
  }

  if (shape === 'electronic-hub' || shape === 'electronic-motor' || shape === 'electronic-sensor') {
    const bodyH = brick.pose ? vh : shape === 'electronic-hub' ? vh * 0.92 : vh * 0.88;
    if (brick.pose && shape === 'electronic-hub') {
      mesh(roundedGeom(w, vh - 0.65, d, 0.15), accentMat(FIXED.gray), 0, baseY + (vh - 0.65) / 2);
      mesh(roundedGeom(w, 0.65, d, 0.24), partMat, 0, baseY + vh - 0.325);
      addStuds(gridPositions().filter(({ x, z }) => Math.abs(x) < 1 && Math.abs(z) <= 1.5));
      for (const side of [-1, 1]) {
        for (const z of [-2, -1, 0, 1]) {
          mesh(cylinderGeom(0.22, 0.22, 0.04, 20), darkMat, side * w / 2, -0.15, z, 0, 0, Math.PI / 2);
        }
      }
    } else if (brick.pose && shape === 'electronic-motor') {
      mesh(roundedGeom(w, vh, d / 2, 0.36), partMat, 0, 0, -d / 4);
      mesh(roundedGeom(w, vh, d / 2, 0.36), accentMat(FIXED.gray), 0, 0, d / 4);
      addStuds(gridPositions().filter(({ z }) => z > 0), accentMat(FIXED.gray));
    } else {
      mesh(roundedGeom(w, bodyH, d, shape === 'electronic-hub' ? 0.24 : 0.18), partMat, 0, baseY + bodyH / 2, 0);
      if (brick.pose) addStuds(gridPositions().filter(({ z }) => Math.abs(z) < 1));
    }
    const dark = darkMat;
    if (shape === 'electronic-hub') {
      // Верхняя панель и порты смарт-хаба.
      mesh(roundedGeom(w * 0.56, 0.05, d * 0.36, 0.06), dark, -0.25, baseY + bodyH + 0.015, -d * 0.2);
      for (const side of [-1, 1]) {
        mesh(cylinderGeom(0.22, 0.22, 0.14, 18), dark, side * w * 0.24, baseY + bodyH * 0.46, d / 2 - 0.02, Math.PI / 2, 0, 0);
        mesh(cylinderGeom(0.13, 0.13, 0.16, 14), accentMat(FIXED.gray), side * w * 0.24, baseY + bodyH * 0.46, d / 2, Math.PI / 2, 0, 0);
      }
      mesh(sphereGeom(0.11, 10, 8), accentMat(FIXED.green), w * 0.22, baseY + bodyH + 0.02, -d * 0.28);
      mesh(boxGeom(w * 0.26, 0.04, 0.26), accentMat(FIXED.green), -w * 0.25, baseY + bodyH + 0.02, d * 0.16);
    } else if (shape === 'electronic-motor') {
      const hub = mesh(cylinderGeom(0.44, 0.48, 0.34, 24), partMat, 0, baseY + bodyH * 0.5, d / 2 + 0.04, Math.PI / 2, 0, 0);
      hub.castShadow = !isGhost;
      mesh(cylinderGeom(0.24, 0.24, 0.36, 16), dark, 0, baseY + bodyH * 0.5, d / 2 + 0.06, Math.PI / 2, 0, 0);
      mesh(boxGeom(0.36, 0.12, 0.38), dark, 0, baseY + bodyH * 0.5, d / 2 + 0.07);
      mesh(roundedGeom(w * 0.5, 0.05, d * 0.28, 0.05), dark, 0, baseY + bodyH + 0.015, -d * 0.22);
    } else if (def.variant === 'motion') {
      // Датчик движения: два «глаза»-линзы на передней стороне.
      mesh(roundedGeom(w * 0.74, bodyH * 0.42, 0.08, 0.08), dark, 0, baseY + bodyH * 0.48, d / 2 - 0.005);
      for (const side of [-1, 1]) {
        mesh(cylinderGeom(0.22, 0.22, 0.1, 18), accentMat(FIXED.ink), side * 0.48, baseY + bodyH * 0.48, d / 2 + 0.03, Math.PI / 2, 0, 0);
        mesh(cylinderGeom(0.12, 0.12, 0.11, 14), accentMat(FIXED.teal), side * 0.48, baseY + bodyH * 0.48, d / 2 + 0.045, Math.PI / 2, 0, 0);
      }
      mesh(sphereGeom(0.08, 8, 6), accentMat(FIXED.red), 0, baseY + bodyH + 0.03, d * 0.26);
    } else {
      // Датчик наклона: цветные индикаторы положения.
      mesh(roundedGeom(w * 0.7, bodyH * 0.42, 0.08, 0.08), dark, 0, baseY + bodyH * 0.48, d / 2 - 0.005);
      const colors = [FIXED.teal, FIXED.yellow, FIXED.red];
      colors.forEach((hex, index) => {
        mesh(sphereGeom(0.12, 10, 8), accentMat(hex), (index - 1) * 0.42, baseY + bodyH * 0.62, d / 2 + 0.045);
      });
      mesh(cylinderGeom(0.3, 0.3, 0.06, 20), dark, 0, baseY + bodyH + 0.015, -d * 0.22);
    }
    return;
  }

  if (shape === 'bracket') {
    const plateH = Math.max(0.28, logicalH * 0.32);
    mesh(boxGeom(w, plateH, d), partMat, 0, baseY + plateH / 2, 0);
    mesh(boxGeom(w, vh, 0.28), partMat, 0, baseY + vh / 2, -d / 2 + 0.16);
    const studs = [];
    for (let ix = 0; ix < w; ix += 1) studs.push({ x: ix - (w - 1) / 2, z: d / 2 - 0.5 });
    addStuds(studs, studMat, baseY + plateH);
    return;
  }

  if (shape === 'plate-frame') {
    const outer = createShapeFromXZ([
      [-w / 2 + 0.02, -d / 2 + 0.02],
      [w / 2 - 0.02, -d / 2 + 0.02],
      [w / 2 - 0.02, d / 2 - 0.02],
      [-w / 2 + 0.02, d / 2 - 0.02]
    ]);
    const hole = new THREE.Path();
    hole.moveTo(-1, 1);
    hole.lineTo(1, 1);
    hole.lineTo(1, -1);
    hole.lineTo(-1, -1);
    hole.closePath();
    outer.holes.push(hole);
    mesh(flatExtrude(outer, vh, `frame:${w}:${d}:${vh.toFixed(3)}`), partMat);
    const positions = gridPositions().filter((pos) => !(Math.abs(pos.x) < 1 && Math.abs(pos.z) < 1));
    addStuds(positions);
    return;
  }

  if (shape === 'wedge-plate') {
    const shapeGeo = createShapeFromXZ([
      [-w / 2 + 0.04, -d / 2 + 0.02],
      [w / 2 - 0.04, -d / 2 + 0.02],
      [w / 2 - 0.04, d / 2 - 1.3],
      [w / 2 - 1.3, d / 2 - 0.02],
      [-w / 2 + 0.04, d / 2 - 0.02]
    ]);
    mesh(flatExtrude(shapeGeo, vh, `wedge:${w}:${d}:${vh.toFixed(3)}`), partMat);
    addStuds(gridPositions());
    return;
  }

  // Резерв для будущих типов: обычный кирпич с штырьками.
  mesh(boxGeom(w, vh, d), partMat, 0, baseY + vh / 2, 0);
  if (def.studs !== false) addStuds(gridPositions());

  if (isGhost) {
    const edges = new THREE.LineSegments(factory.edgeGeometry(w, vh, d), factory.materials.ghostEdge);
    edges.position.y = baseY + vh / 2;
    edges.renderOrder = 3;
    group.add(edges);
  }
}

export const PART_FIXED_COLORS = FIXED;
