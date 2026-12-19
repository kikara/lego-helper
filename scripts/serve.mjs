#!/usr/bin/env node
/**
 * Локальный сервер LEGO Helper:
 *  - раздаёт собранное приложение из dist/;
 *  - картотеку /data/* и обложки /covers/* берёт из public/ «на лету»,
 *    поэтому правки public/data/models.json видны после обновления страницы без пересборки;
 *  - POST /api/studio/models проверяет модель и дописывает её в картотеку.
 *
 * Переменные окружения:
 *  PORT (по умолчанию 4173), HOST (0.0.0.0), LEGO_HELPER_DATA_FILE (альтернативный JSON картотеки).
 */
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { readFile, writeFile, rename, stat, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateModel, formatStepWord, countPieces } from '../src/geometry.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const distDir = path.join(root, 'dist');
const publicDir = path.join(root, 'public');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8'
};

const MAX_BODY_BYTES = 25 * 1024 * 1024;

function safeJoin(base, relativePath) {
  const resolvedBase = path.resolve(base);
  const target = path.resolve(resolvedBase, `.${path.posix.sep}${relativePath}`);
  if (target !== resolvedBase && !target.startsWith(resolvedBase + path.sep)) return null;
  return target;
}

async function fileExists(file) {
  try {
    const info = await stat(file);
    return info.isFile();
  } catch {
    return false;
  }
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function sendText(res, status, text, type = 'text/plain; charset=utf-8') {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(text);
}

async function readRequestBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('Слишком большой запрос: уменьши фото или число шагов.'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function readLibrary(dataFile) {
  const raw = await readFile(dataFile, 'utf8');
  return JSON.parse(raw);
}

async function writeLibrary(dataFile, library) {
  await mkdir(path.dirname(dataFile), { recursive: true });
  library.updatedAt = new Date().toISOString().slice(0, 10);
  const temp = `${dataFile}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(temp, JSON.stringify(library, null, 2) + '\n', 'utf8');
  await rename(temp, dataFile);
}

export function createAppServer({ dataFile = null, quiet = false } = {}) {
  const activeDataFile = dataFile ? path.resolve(dataFile) : process.env.LEGO_HELPER_DATA_FILE ? path.resolve(process.env.LEGO_HELPER_DATA_FILE) : path.join(publicDir, 'data', 'models.json');
  let writeQueue = Promise.resolve();

  async function handleSaveModel(req, res) {
    let payload;
    try {
      const raw = await readRequestBody(req);
      payload = JSON.parse(raw);
    } catch (error) {
      const status = error.status || 400;
      sendJson(res, status, { ok: false, error: error.status ? error.message : 'Тело запроса должно быть корректным JSON.' });
      return;
    }

    const validation = validateModel(payload);
    if (!validation.ok) {
      sendJson(res, 422, { ok: false, error: validation.errors[0], errors: validation.errors });
      return;
    }

    // Операции записи выполняем последовательно, чтобы два сохранения не потеряли друг друга.
    const task = writeQueue.then(async () => {
      const library = await readLibrary(activeDataFile);
      if (!Array.isArray(library.models)) throw new Error('В картотеке отсутствует массив models.');
      if (library.models.some((model) => model.id === payload.id)) {
        sendJson(res, 409, { ok: false, error: `Модель с id «${payload.id}» уже есть в картотеке. Нажми «Сбросить черновик» и начни новую.` });
        return;
      }
      library.models.push(payload);
      await writeLibrary(activeDataFile, library);
      sendJson(res, 201, {
        ok: true,
        model: payload,
        totalModels: library.models.length,
        message: `Модель «${payload.name}» добавлена в картотеку (${payload.steps.length} ${formatStepWord(payload.steps.length)}, ${countPieces(payload)} дет.).`
      });
    });
    writeQueue = task.catch(() => {});
    try {
      await task;
    } catch (error) {
      console.error('Ошибка сохранения модели:', error);
      sendJson(res, 500, { ok: false, error: 'Не удалось записать картотеку на диск: ' + error.message });
    }
  }

  async function handleApi(req, res, url) {
    if (req.method === 'GET' && url.pathname === '/api/health') {
      let totalModels = 0;
      try {
        totalModels = (await readLibrary(activeDataFile)).models?.length || 0;
      } catch {
        totalModels = 0;
      }
      sendJson(res, 200, { ok: true, totalModels, dataFile: path.relative(root, activeDataFile) || activeDataFile });
      return true;
    }
    if (url.pathname === '/api/studio/models' && req.method === 'POST') {
      await handleSaveModel(req, res);
      return true;
    }
    if (url.pathname.startsWith('/api/')) {
      sendJson(res, 404, { ok: false, error: 'Неизвестный метод API.' });
      return true;
    }
    return false;
  }

  async function resolveStatic(url) {
    let pathname;
    try {
      pathname = decodeURIComponent(url.pathname);
    } catch {
      return null;
    }
    if (pathname === '/') pathname = '/index.html';

    // Актуальная картотека (в том числе при запуске тестов с отдельным файлом).
    if (pathname === '/data/models.json') return activeDataFile;

    // Внешние данные и обложки всегда читаем из public/, чтобы добавление моделей
    // работало без пересборки. Если файла там нет — ищем в dist/.
    for (const prefix of ['/data/', '/covers/', '/photos/']) {
      if (pathname.startsWith(prefix)) {
        const live = safeJoin(publicDir, pathname.slice(1));
        if (live && (await fileExists(live))) return live;
      }
    }

    const inDist = safeJoin(distDir, pathname.slice(1));
    if (inDist && (await fileExists(inDist))) return inDist;
    const inPublic = safeJoin(publicDir, pathname.slice(1));
    if (inPublic && (await fileExists(inPublic))) return inPublic;
    return null;
  }

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      if (await handleApi(req, res, url)) return;

      if (req.method !== 'GET' && req.method !== 'HEAD') {
        sendText(res, 405, 'Method Not Allowed');
        return;
      }
      const file = await resolveStatic(url);
      if (!file) {
        sendText(res, 404, 'Not Found');
        return;
      }
      const info = await stat(file);
      const ext = path.extname(file).toLowerCase();
      const isDynamic = file === activeDataFile || file.startsWith(publicDir + path.sep);
      res.writeHead(200, {
        'Content-Type': MIME[ext] || 'application/octet-stream',
        'Content-Length': info.size,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff'
      });
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      createReadStream(file).pipe(res);
      if (!quiet) console.log(`${req.method} ${url.pathname} → ${res.statusCode}`);
    } catch (error) {
      console.error('Ошибка запроса:', error);
      if (!res.headersSent) sendText(res, 500, 'Internal Server Error');
      else res.end();
    }
  });

  return { server, dataFile: activeDataFile };
}

export async function startServer({ port = Number(process.env.PORT || 4173), host = process.env.HOST || '0.0.0.0', dataFile = null, quiet = false } = {}) {
  const { server, dataFile: activeDataFile } = createAppServer({ dataFile, quiet });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });
  const address = server.address();
  const actualPort = typeof address === 'object' && address ? address.port : port;
  return {
    server,
    port: actualPort,
    url: `http://127.0.0.1:${actualPort}`,
    dataFile: activeDataFile,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections?.();
      })
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  try {
    // Проверяем, что сборка существует, и подсказываем, что делать.
    if (!(await fileExists(path.join(distDir, 'index.html')))) {
      console.error('❌ Нет папки dist. Сначала выполни: npm run build');
      process.exit(1);
    }
    const started = await startServer();
    const dataInfo = await fileExists(started.dataFile);
    console.log('');
    console.log('🧱 LEGO Helper запущен!');
    console.log(`   Открой в браузере: http://localhost:${started.port}`);
    console.log(`   Картотека (JSON):  ${path.relative(root, started.dataFile)}${dataInfo ? '' : ' (файл пока не создан)'}`);
    console.log('   Остановить сервер: Ctrl+C');
    console.log('');
  } catch (error) {
    if (error.code === 'EADDRINUSE') {
      console.error(`❌ Порт ${process.env.PORT || 4173} уже занят. Запусти с другим портом: PORT=4174 npm start`);
    } else {
      console.error('❌ Не удалось запустить сервер:', error.message);
    }
    process.exit(1);
  }
}
