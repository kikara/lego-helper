#!/usr/bin/env node
/**
 * Рендерит PNG-обложки моделей из тех же Three.js-сцен, что использует приложение.
 * Запуск: npm run covers (нужен собранный dist и запущенный сервер либо BASE_URL).
 * По умолчанию скрипт сам поднимает временный статический сервер dist.
 */
import { createServer } from 'node:http';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPlaywright, chromiumExecutable, CHROMIUM_ARGS } from './playwright-helper.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const outDir = path.join(root, 'public', 'covers');
const models = JSON.parse(await readFile(path.join(root, 'public', 'data', 'models.json'), 'utf8'));

const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml'
};

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    let file = path.join(dist, decodeURIComponent(url.pathname));
    if (url.pathname === '/') file = path.join(dist, 'index.html');
    const data = await readFile(file);
    res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream' });
    res.end(data);
  } catch {
    res.writeHead(404);
    res.end('Not found');
  }
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const { port } = server.address();
const baseUrl = process.env.BASE_URL || `http://127.0.0.1:${port}`;

const { chromium } = await loadPlaywright();
const browser = await chromium.launch({
  headless: true,
  executablePath: chromiumExecutable(),
  args: CHROMIUM_ARGS
});

try {
  await mkdir(outDir, { recursive: true });
  const context = await browser.newContext({ viewport: { width: 1000, height: 1000 }, deviceScaleFactor: 1.4 });
  const page = await context.newPage();
  page.on('console', (message) => {
    if (message.type() === 'error') console.error('[browser]', message.text());
  });
  page.on('pageerror', (error) => console.error('[pageerror]', error.message));
  for (const model of models.models) {
    await page.goto(`${baseUrl}/cover.html?model=${encodeURIComponent(model.id)}`, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => window.__coverReady === true || window.__coverError, null, { timeout: 30000 });
    const error = await page.evaluate(() => window.__coverError);
    if (error) throw new Error(`Обложка ${model.id}: ${error}`);
    await page.waitForTimeout(300);
    const buffer = await page.locator('#cover-stage').screenshot({ omitBackground: true, type: 'png' });
    const target = path.join(outDir, `${model.id}.png`);
    await writeFile(target, buffer);
    console.log(`✓ covers/${model.id}.png (${Math.round(buffer.length / 1024)} КБ)`);
  }
  await context.close();
} finally {
  await browser.close();
  server.close();
}
