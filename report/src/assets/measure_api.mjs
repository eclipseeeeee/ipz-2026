// Вимірювання часу відповіді сервера на локальній машині: node measure_api.mjs
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../../../server/src/app.js';
import { openDatabase } from '../../../server/src/db.js';

const data = JSON.parse(readFileSync(new URL('./demo-project.json', import.meta.url), 'utf8'));
const db = openDatabase(join(mkdtempSync(join(tmpdir(), 'room3d-')), 'measure.db'));
const server = createApp(db).listen(0, '127.0.0.1');
await new Promise((resolve) => server.once('listening', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
let cookie = '';

async function call(method, path, body) {
  const res = await fetch(base + path, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${text}`);
  const set = res.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0];
  return text ? JSON.parse(text) : null;
}

async function measure(label, runs, action) {
  const times = [];
  for (let i = 0; i < runs; i += 1) {
    const start = performance.now();
    await action(i);
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  const median = times[Math.floor(runs / 2)];
  const p95 = times[Math.floor(runs * 0.95)];
  console.log(`${label} | ${runs} | ${median.toFixed(1)} | ${p95.toFixed(1)}`);
}

const account = { email: 'measure@example.com', password: 'password123' };
console.log('запит | запусків | медіана, мс | 95-й перцентиль, мс');
await call('POST', '/api/auth/register', account);
await measure('POST /api/auth/login', 20, () => call('POST', '/api/auth/login', account));
await measure('GET /api/auth/me', 200, () => call('GET', '/api/auth/me'));
let id;
await measure('POST /api/projects', 100, async (i) => {
  ({ project: { id } } = await call('POST', '/api/projects', { name: `Проєкт ${i}`, data }));
});
await measure('GET /api/projects (100 проєктів)', 200, () => call('GET', '/api/projects'));
await measure('GET /api/projects/:id', 200, () => call('GET', `/api/projects/${id}`));
await measure('PUT /api/projects/:id', 200, () => call('PUT', `/api/projects/${id}`, { data }));
console.log(`розмір проєкту в запиті: ${Buffer.byteLength(JSON.stringify(data))} байтів`);

server.close();
db.close();
