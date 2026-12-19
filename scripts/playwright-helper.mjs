import { existsSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';

/**
 * Находит Playwright: сначала локальный/node_modules, затем глобальный
 * (в том числе установленный через mise). Это позволяет запускать тесты
 * и рендер обложек без дублирования браузера в зависимостях проекта.
 */
export async function loadPlaywright() {
  const require = createRequire(import.meta.url);
  const candidates = [process.env.PLAYWRIGHT_MODULE, 'playwright', 'playwright-core'];
  try {
    const bin = execFileSync('which', ['playwright'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    if (bin) {
      const real = execFileSync('readlink', ['-f', bin], { encoding: 'utf8' }).trim();
      const modulesDir = path.resolve(path.dirname(real), '..');
      candidates.push(path.join(modulesDir, 'playwright'), path.join(modulesDir, 'playwright-core'), modulesDir);
    }
  } catch {
    // глобальный playwright не установлен — используем локальные варианты
  }
  for (const candidate of candidates.filter(Boolean)) {
    try {
      return require(candidate);
    } catch {
      // пробуем следующий вариант
    }
  }
  throw new Error(
    'Playwright не найден. Установите его (npm i -D playwright) или задайте переменную PLAYWRIGHT_MODULE=/путь/к/playwright.'
  );
}

export function chromiumExecutable() {
  if (process.env.CHROMIUM_PATH) return process.env.CHROMIUM_PATH;
  for (const candidate of ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome']) {
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}

export const CHROMIUM_ARGS = [
  '--use-gl=angle',
  '--use-angle=swiftshader',
  '--enable-webgl',
  '--ignore-gpu-blocklist',
  '--disable-dev-shm-usage'
];
