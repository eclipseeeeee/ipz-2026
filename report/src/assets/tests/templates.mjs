// Шаблони на початковій сторінці: доступні гостю та зареєстрованому користувачу.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const repo = resolve(import.meta.dirname, '../../../..').replaceAll('\\', '/');
const out = mkdtempSync(join(tmpdir(), 'room3d-'));
const profile = mkdtempSync(join(out, 'profile-'));
const edge = ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].find(existsSync);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const server = spawn(process.execPath, [`${repo}/server/src/index.js`], {
  env: { ...process.env, PORT: '3118', DB_FILE: join(profile, 'test.db') }, stdio: 'ignore',
});
const browser = spawn(edge, ['--headless=new', '--remote-debugging-port=9341', `--user-data-dir=${profile}`,
  '--use-angle=swiftshader', '--enable-unsafe-swiftshader', 'about:blank'], { stdio: 'ignore' });
const problems = [];
let failures = 0;
const check = (ok, label, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${ok ? '' : ` ${extra}`}`); if (!ok) failures += 1; };

try {
  let target;
  for (let i = 0; i < 60 && !target; i += 1) {
    await sleep(250);
    target = await fetch('http://127.0.0.1:9341/json').then((r) => r.json())
      .then((l) => l.find((t) => t.type === 'page')).catch(() => null);
  }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r, { once: true }));
  let seq = 0;
  const pending = new Map();
  const send = (method, params = {}) => new Promise((resolve) => {
    pending.set(++seq, resolve);
    ws.send(JSON.stringify({ id: seq, method, params }));
  });
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id) { pending.get(m.id)(m.result); pending.delete(m.id); }
    else if (m.method === 'Runtime.exceptionThrown') problems.push(m.params.exceptionDetails.exception?.description);
    else if (m.method === 'Page.javascriptDialogOpening') send('Page.handleJavaScriptDialog', { accept: true });
  });
  const js = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result.value;
  const click = async (selector) => { await js(`document.querySelector(${JSON.stringify(selector)}).click()`); await sleep(500); };
  const shot = async (name) => {
    await sleep(600);
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(join(out, `${name}.png`), Buffer.from(data, 'base64'));
    console.log('знімок', join(out, `${name}.png`));
  };
  const templateNames = () => js(`[...document.querySelectorAll('.template-card strong')].map((n) => n.textContent)`);
  const status = () => js(`document.querySelector('#saveStatus').textContent`);

  await send('Page.enable'); await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 1000, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: 'http://localhost:3118' });
  await sleep(4000);

  const names = await templateNames();
  check(names.length === 4, 'guest sees four templates', JSON.stringify(names));
  check(await js(`!document.querySelector('#templates').hidden`), 'the templates section is visible');
  check(await js(`document.querySelectorAll('.template-card svg.plan-thumb').length === 4`), 'every template has a plan thumbnail');
  check(await js(`document.querySelectorAll('.project-card').length === 0`), 'templates are not listed as projects');
  await shot('templates-guest');

  // A guest opens a template.
  await js(`[...document.querySelectorAll('.template-open')].find((b) => b.textContent.includes('Офіс')).click()`);
  await sleep(2500);
  check(await js(`document.querySelector('.tab-btn[data-tab="constructor"]').classList.contains('active')`), 'a template opens the editor');
  check((await status()).includes('Не зберігається'), 'a guest template is not stored on the server', await status());
  check(await js(`document.querySelector('#currentName').textContent === 'Офіс'`), 'the project is named after the template');
  const rooms = await js(`document.querySelectorAll('#roomChips button').length`);
  check(rooms >= 3, 'the rooms of the template are loaded', String(rooms));

  // Registration keeps the opened template as the user's project.
  await click('#homeBtn');
  await click('#homeLoginBtn');
  await click('#authToggle');
  await js(`document.querySelector('#authEmail').value = 'tpl@example.com'; document.querySelector('#authPassword').value = 'password123';`);
  await click('#authSubmit');
  await sleep(2000);
  check(await js(`document.querySelectorAll('.project-card').length === 1`), 'the opened template is saved to the new account');

  // Opening the same template again does not overwrite and gets its own name.
  await js(`[...document.querySelectorAll('.template-open')].find((b) => b.textContent.includes('Офіс')).click()`);
  await sleep(2500);
  await click('#homeBtn');
  await sleep(1000);
  const projects = await js(`[...document.querySelectorAll('.project-card strong')].map((n) => n.textContent)`);
  check(projects.length === 2 && projects.includes('Офіс') && projects.includes('Офіс (2)'), 'a repeated template gets a new name', JSON.stringify(projects));
  check((await templateNames()).length === 4, 'the template list is unchanged');
  await shot('templates-user');

  // The template itself is untouched by edits of the project.
  const before = await fetch('http://localhost:3118/api/templates/' + encodeURIComponent('Офіс')).then((r) => r.json());
  check(before.template.data.rooms.length === 3, 'the template stays available as it was');
} catch (err) {
  console.log('CRASH', err.stack); failures += 1;
} finally {
  console.log('page errors:', JSON.stringify(problems));
  console.log(`failures: ${failures}`);
  browser.kill(); server.kill(); process.exit(failures ? 1 : 0);
}
