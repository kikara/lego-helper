import * as THREE from 'three';
import { validateModel } from './geometry.js';
import { PreviewViewer } from './viewer.js';

async function main() {
  const params = new URLSearchParams(window.location.search);
  const id = params.get('model') || 'fox';
  const library = await fetch('./data/models.json', { cache: 'no-store' }).then((response) => response.json());
  const model = library.models.find((item) => item.id === id);
  if (!model) throw new Error(`Модель «${id}» не найдена`);
  const validation = validateModel(model);
  if (!validation.ok) throw new Error(validation.errors.join('\n'));

  const canvas = document.getElementById('cover-canvas');
  const viewer = new PreviewViewer(canvas, {
    fov: 26,
    direction: new THREE.Vector3(0.7, 0.62, 1.24),
    marginX: 0.9,
    marginY: 0.86,
    shadowOpacity: 0.16
  });
  viewer.setModel(model, validation.geometry);
  viewer.render();
  window.__coverViewer = viewer;
  requestAnimationFrame(() => {
    viewer.render();
    window.__coverReady = true;
  });
}

main().catch((error) => {
  console.error(error);
  document.body.textContent = `Ошибка рендера: ${error.message}`;
  window.__coverError = error.message;
});
