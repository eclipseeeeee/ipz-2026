// Знімки інтерфейсу для звіту та показники прикладів: node make_screenshots.mjs
// Потрібні Node.js 24+, Microsoft Edge та інтернет (Three.js вантажиться з CDN).
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const repo = resolve(import.meta.dirname, '../../..').replaceAll('\\', '/');
const out = join(import.meta.dirname, 'screens');
mkdirSync(out, { recursive: true });
const profile = mkdtempSync(join(tmpdir(), 'room3d-'));
const edge = ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].find(existsSync);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const server = spawn(process.execPath, [`${repo}/server/src/index.js`], {
  env: { ...process.env, PORT: '3120', DB_FILE: join(profile, 'shots.db') }, stdio: 'ignore',
});
const browser = spawn(edge, ['--headless=new', '--remote-debugging-port=9340', `--user-data-dir=${profile}`,
  '--use-angle=swiftshader', '--enable-unsafe-swiftshader', 'about:blank'], { stdio: 'ignore' });
const examples = ['Однокімнатна квартира', 'Двокімнатна квартира', 'Офіс', 'Гараж і майстерня'];
const files = [`${repo}/report/src/assets/demo-project.json`, ...examples.map((n) => `${repo}/examples/${n}.json`)];

try {
  let target;
  for (let i = 0; i < 60 && !target; i += 1) {
    await sleep(250);
    target = await fetch('http://127.0.0.1:9340/json').then((r) => r.json())
      .then((l) => l.find((t) => t.type === 'page')).catch(() => null);
  }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r, { once: true }));
  let seq = 0;
  const pending = new Map();
  const send = (method, params = {}) => new Promise((done) => {
    pending.set(++seq, done);
    ws.send(JSON.stringify({ id: seq, method, params }));
  });
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id) { pending.get(m.id)(m.result); pending.delete(m.id); }
    else if (m.method === 'Page.javascriptDialogOpening') send('Page.handleJavaScriptDialog', { accept: true });
    else if (m.method === 'Runtime.exceptionThrown') console.log('ПОМИЛКА', m.params.exceptionDetails.exception?.description);
  });
  const js = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result.value;
  const viewport = (width, height) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1.5, mobile: false });
  // scene = true: лише середина 3D-сцени без панелей і накладок.
  const shot = async (name, scene = false) => {
    await sleep(900);
    const clip = scene ? await js(`(() => { const r = document.querySelector('#canvas-wrap').getBoundingClientRect(); return { x: r.x, y: r.y + r.height * 0.2, width: r.width, height: r.height * 0.6, scale: 1 }; })()`) : undefined;
    const { data } = await send('Page.captureScreenshot', { format: 'png', clip });
    writeFileSync(join(out, `${name}.png`), Buffer.from(data, 'base64'));
    console.log('знімок', name);
  };
  const click = async (selector) => { await js(`document.querySelector(${JSON.stringify(selector)}).click()`); await sleep(400); };
  const mouse = (type, x, y, extra = {}) => send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...extra });
  const center = (selector) => js(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  const zoom = async (steps) => {
    const c = await center('#scene');
    for (let i = 0; i < steps; i += 1) {
      await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: c.x, y: c.y, deltaX: 0, deltaY: -120 });
      await sleep(250);
    }
    await sleep(900);
  };
  const importFile = async (path) => {
    await click('#homeBtn');
    await js('window.showOpenFilePicker = undefined');
    const { root } = await send('DOM.getDocument');
    const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: '#importFile' });
    await send('DOM.setFileInputFiles', { nodeId, files: [path] });
    await sleep(2500);
  };
  const openProject = async (name) => {
    await click('#homeBtn');
    await sleep(800);
    await js(`[...document.querySelectorAll('.project-open')].find((b) => b.textContent.includes(${JSON.stringify(name)})).click()`);
    await sleep(2000);
  };

  await send('Page.enable'); await send('Runtime.enable'); await send('DOM.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1.5, mobile: false });
  await send('Page.navigate', { url: 'http://localhost:3120' });
  await sleep(4500);
  await shot('start-guest');
  await viewport(1280, 1180);
  await shot('start-templates');
  await viewport(1280, 800);
  await click('#homeLoginBtn');
  await click('#authToggle');
  await js(`document.querySelector('#authEmail').value = 'user@example.com'; document.querySelector('#authPassword').value = 'password123';`);
  await shot('auth');
  await click('#authSubmit');
  await sleep(1500);
  for (const file of files) await importFile(file);
  await click('#homeBtn');
  await sleep(1200);
  await shot('start-projects');
  await click('#userBtn');
  await shot('user-menu');
  await click('#userBtn');
  await viewport(1280, 1180);
  await shot('start-projects');
  await viewport(1280, 800);

  // Показники прикладів із вкладки «Розрахунки».
  const metrics = [];
  for (const name of ['demo-project', ...examples]) {
    await openProject(name);
    await click('.tab-btn[data-tab="calc"]');
    await sleep(600);
    const cards = await js(`Object.fromEntries([...document.querySelectorAll('[data-card]')].map((c) => [c.dataset.card, c.querySelector('.calc-card-value').textContent]))`);
    await click('[data-card="lines"]');
    const linesNote = await js(`document.querySelector('[data-card="lines"] .calc-card-note').textContent`);
    const lineRows = await js(`[...document.querySelectorAll('#lineResults .line-table-wrap tbody tr')].map((tr) => [...tr.children].map((td) => td.textContent))`);
    const path = name === 'demo-project' ? files[0] : `${repo}/examples/${name}.json`;
    const data = JSON.parse(readFileSync(path, 'utf8'));
    metrics.push({ name, rooms: data.rooms.length, doors: data.doors.length, elements: data.elements.length, lights: data.lights.length, wireCount: data.wires.length, ...cards, linesNote, lineRows });
  }
  writeFileSync(join(import.meta.dirname, 'example-metrics.json'), `${JSON.stringify(metrics, null, 2)}\n`);
  console.log(JSON.stringify(metrics));

  // Редактор на прикладі двокімнатної квартири.
  await openProject('Двокімнатна квартира');
  await click('.tab-btn[data-tab="constructor"]');
  await zoom(3);
  await shot('editor-room');
  await click('.tool-btn[data-tool="electric"]');
  await shot('editor-electric-list');
  await js(`document.querySelectorAll('#elemList button.edit')[7].click()`);
  await shot('editor-element');
  await click('.tool-btn[data-tool="door"]');
  await js(`document.querySelectorAll('#doorList button.edit')[0].click()`);
  await shot('editor-door');
  await click('.tool-btn[data-tool="light"]');
  await js(`document.querySelectorAll('#lightList button.edit')[2].click()`);
  await shot('editor-light');
  await click('.tool-btn[data-tool="object"]');
  await js(`document.querySelectorAll('#objList button.edit')[0].click()`);
  await shot('editor-decor');

  await viewport(1440, 900);
  await click('.tool-btn[data-tool="wire"]');
  const scene = await center('#scene');
  let found = false;
  for (let dy = -150; dy <= 150 && !found; dy += 12) {
    for (let dx = -220; dx <= 220 && !found; dx += 12) {
      await mouse('mousePressed', scene.x + dx, scene.y + dy);
      await mouse('mouseReleased', scene.x + dx, scene.y + dy);
      await sleep(30);
      found = await js(`document.querySelector('#sceneHint').textContent.startsWith('Від:')`);
    }
  }
  await shot('wiring-source');
  await js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);
  await js(`document.querySelectorAll('#wireList button.edit')[8].click()`);
  await shot('wiring-selected');
  await viewport(1280, 800);
  await click('.tool-btn[data-tool="view"]');
  await click('#showDims');
  await shot('editor-view');
  await click('#showDims');

  // Розрахунки та розкладка на моделі — на контрольній сцені.
  await openProject('demo-project');
  for (const card of ['areas', 'board', 'cut', 'rails', 'plinth', 'wires', 'lines']) {
    await click('.tab-btn[data-tab="calc"]');
    await click(`[data-card="${card}"]`);
    await shot(`calc-${card}`);
  }
  await click('[data-card="cut"]');
  await click('#openModelBtn');
  await zoom(12);
  await shot('drywall-model', true);
  await click('#viewDrywall');
  await click('.tool-btn[data-tool="room"]');
  await shot('demo-model', true);

  for (const [index, name] of examples.entries()) {
    await openProject(name);
    await click('.tab-btn[data-tab="constructor"]');
    await click('.tool-btn[data-tool="view"]');
    await zoom(11);
    await shot(`example-${index + 1}`, true);
  }

  // Звичайний провід задано тонким перерізом: лінія потребує уваги.
  await openProject('demo-project');
  await click('.tab-btn[data-tab="constructor"]');
  await click('.tool-btn[data-tool="electric"]');
  await js(`document.querySelectorAll('#elemList button.edit')[8].click()`);
  await sleep(400);
  await js(`(() => { const el = document.querySelector('#elemPower'); el.value = '3000'; el.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await sleep(400);
  await click('.tool-btn[data-tool="wire"]');
  await js(`document.querySelectorAll('#wireList button.edit')[3].click()`);
  await sleep(500);
  await js(`(() => { const el = document.querySelector('#selWireSection'); el.value = '1.5'; el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await sleep(500);
  await click('.tab-btn[data-tab="calc"]');
  await click('[data-card="lines"]');
  await shot('calc-lines-problem');
} finally {
  browser.kill();
  server.kill();
  process.exit(0);
}
