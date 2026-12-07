import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { createApp } from '../src/app.js';
import { openDatabase } from '../src/db.js';

const db = openDatabase(':memory:');
const templatesDir = mkdtempSync(join(tmpdir(), 'room3d-templates-'));
let server;
let base;

before(async () => {
  writeFileSync(join(templatesDir, 'Квартира.json'), JSON.stringify({
    app: 'room-3d', version: 2, room: {}, doors: [],
    rooms: [{ x: 0, z: 0, width: 5, length: 4 }], elements: [{ id: 'e-1' }],
  }));
  writeFileSync(join(templatesDir, 'Зламаний.json'), '{ not json');
  writeFileSync(join(templatesDir, 'Не проєкт.json'), JSON.stringify({ hello: 'world' }));
  writeFileSync(join(templatesDir, 'нотатки.txt'), 'ignored');
  server = createApp(db, { templatesDir }).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server.close();
  db.close();
});

async function call(method, path, { body, cookie, headers = {} } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return {
    status: res.status,
    body: text ? JSON.parse(text) : null,
    setCookie: res.headers.get('set-cookie'),
  };
}

async function register(email) {
  const res = await call('POST', '/api/auth/register', { body: { email, password: 'password123' } });
  assert.equal(res.status, 201);
  return res.setCookie.split(';')[0];
}

const data = {
  app: 'room-3d',
  version: 2,
  room: {},
  doors: [],
  rooms: [{ x: 0, z: 0, width: 5, length: 4 }],
  elements: [{ id: 'e-1' }],
};

test('registration sets a protected cookie and stores no plain secrets', async () => {
  const res = await call('POST', '/api/auth/register', {
    body: { email: ' First@Example.com ', password: 'password123' },
  });
  assert.equal(res.status, 201);
  assert.equal(res.body.user.email, 'first@example.com');
  assert.match(res.setCookie, /HttpOnly/);
  assert.match(res.setCookie, /SameSite=Strict/);

  const token = res.setCookie.split(';')[0].split('=')[1];
  const user = db.prepare('SELECT password_hash FROM users WHERE email = ?').get('first@example.com');
  assert.ok(!user.password_hash.includes('password123'));
  assert.equal(db.prepare('SELECT 1 FROM sessions WHERE token_hash = ?').get(token), undefined);

  const me = await call('GET', '/api/auth/me', { cookie: res.setCookie.split(';')[0] });
  assert.equal(me.body.user.email, 'first@example.com');
});

test('registration validates input and rejects duplicates', async () => {
  const post = (body) => call('POST', '/api/auth/register', { body });
  assert.equal((await post({ email: 'bad', password: 'password123' })).status, 400);
  assert.equal((await post({ email: 'a@b.com', password: 'short' })).status, 400);
  await register('dup@example.com');
  assert.equal((await post({ email: 'DUP@example.com', password: 'password123' })).status, 409);
});

test('login checks the password and logout ends the session', async () => {
  await register('login@example.com');
  const login = (password) => call('POST', '/api/auth/login', {
    body: { email: 'login@example.com', password },
  });
  assert.equal((await login('wrong-password')).status, 401);
  const ok = await login('password123');
  assert.equal(ok.status, 200);
  const cookie = ok.setCookie.split(';')[0];
  assert.equal((await call('POST', '/api/auth/logout', { cookie })).status, 204);
  assert.equal((await call('GET', '/api/projects', { cookie })).status, 401);
});

test('repeated failed logins are blocked', async () => {
  const attempt = () => call('POST', '/api/auth/login', {
    body: { email: 'brute@example.com', password: 'wrong-password' },
  });
  for (let i = 0; i < 10; i += 1) assert.equal((await attempt()).status, 401);
  assert.equal((await attempt()).status, 429);
});

test('project create, list, read, update, delete', async () => {
  const cookie = await register('owner@example.com');
  const created = await call('POST', '/api/projects', { cookie, body: { name: 'Дім', data } });
  assert.equal(created.status, 201);
  const { id } = created.body.project;

  const list = await call('GET', '/api/projects', { cookie });
  assert.equal(list.body.projects.length, 1);
  assert.deepEqual(list.body.projects[0].rooms, data.rooms);
  assert.equal(list.body.projects[0].elementCount, 1);
  assert.equal(list.body.projects[0].data, undefined);

  await call('PUT', `/api/projects/${id}`, { cookie, body: { name: 'Квартира' } });
  await call('PUT', `/api/projects/${id}`, { cookie, body: { data: { ...data, elements: [] } } });
  const read = await call('GET', `/api/projects/${id}`, { cookie });
  assert.equal(read.body.project.name, 'Квартира');
  assert.deepEqual(read.body.project.data.elements, []);

  assert.equal((await call('PUT', `/api/projects/${id}`, { cookie, body: { name: ' ' } })).status, 400);
  assert.equal((await call('PUT', `/api/projects/${id}`, { cookie, body: { data: [] } })).status, 400);
  assert.equal((await call('DELETE', `/api/projects/${id}`, { cookie })).status, 204);
  assert.equal((await call('GET', `/api/projects/${id}`, { cookie })).status, 404);
});

test('a user cannot touch another user\'s project', async () => {
  const alice = await register('alice@example.com');
  const bob = await register('bob@example.com');
  const created = await call('POST', '/api/projects', { cookie: alice, body: { name: 'A', data } });
  const path = `/api/projects/${created.body.project.id}`;
  assert.equal((await call('GET', path, { cookie: bob })).status, 404);
  assert.equal((await call('PUT', path, { cookie: bob, body: { name: 'B' } })).status, 404);
  assert.equal((await call('DELETE', path, { cookie: bob })).status, 404);
  assert.deepEqual((await call('GET', '/api/projects', { cookie: bob })).body.projects, []);
  assert.equal((await call('GET', path, { cookie: alice })).status, 200);
});

test('anonymous and cross-origin requests are rejected', async () => {
  assert.equal((await call('GET', '/api/projects')).status, 401);
  const res = await call('POST', '/api/auth/login', {
    body: { email: 'a@b.com', password: 'password123' },
    headers: { Origin: 'http://evil.example' },
  });
  assert.equal(res.status, 403);
});

test('templates are public and only valid project files are offered', async () => {
  const list = await call('GET', '/api/templates');
  assert.equal(list.status, 200);
  assert.deepEqual(list.body.templates, [
    { id: 'Квартира', name: 'Квартира', rooms: [{ x: 0, z: 0, width: 5, length: 4 }], elementCount: 1 },
  ]);

  const one = await call('GET', `/api/templates/${encodeURIComponent('Квартира')}`);
  assert.equal(one.status, 200);
  assert.equal(one.body.template.name, 'Квартира');
  assert.equal(one.body.template.data.rooms.length, 1);
});

test('unknown templates and path tricks give 404', async () => {
  for (const id of ['Зламаний', 'nothing', '..%2F..%2Fpackage', '%2e%2e%2fsrc%2Fapp']) {
    assert.equal((await call('GET', `/api/templates/${id}`)).status, 404, id);
  }
  // Templates are read-only.
  const res = await call('POST', '/api/templates', { body: { name: 'x' } });
  assert.equal(res.status, 404);
});
