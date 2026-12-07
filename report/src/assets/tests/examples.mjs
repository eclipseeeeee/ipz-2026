import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const repo = resolve(import.meta.dirname, '../../../..').replaceAll('\\', '/');
const out = mkdtempSync(join(tmpdir(), 'room3d-'));
const profile = mkdtempSync(join(out, 'profile-'));
const edge = ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].find(existsSync);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const server = spawn(process.execPath, [`${repo}/server/src/index.js`], {
  env: { ...process.env, PORT: '3112', DB_FILE: join(profile, 'test.db') }, stdio: 'ignore',
});
const browser = spawn(edge, ['--headless=new', '--remote-debugging-port=9334', `--user-data-dir=${profile}`,
  '--use-angle=swiftshader', '--enable-unsafe-swiftshader', 'about:blank'], { stdio: 'ignore' });
const names = ['Однокімнатна квартира', 'Двокімнатна квартира', 'Офіс', 'Гараж і майстерня'];
const problems = [];

try {
  let target;
  for (let i = 0; i < 60 && !target; i += 1) {
    await sleep(250);
    target = await fetch('http://127.0.0.1:9334/json').then((r) => r.json())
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
  });
  const js = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result.value;
  const shot = async (name) => {
    await sleep(900);
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(join(out, `${name}.png`), Buffer.from(data, 'base64'));
  };
  await send('Page.enable'); await send('Runtime.enable'); await send('DOM.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: 'http://localhost:3112' });
  await sleep(4000);
  await js(`fetch('/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'test@example.com', password: 'password123' }) }).then((r) => r.status)`);
  await send('Page.navigate', { url: 'http://localhost:3112/?signed-in' });
  await sleep(4000);

  for (const [index, name] of names.entries()) {
    await js(`document.querySelector('#homeBtn').click(); window.showOpenFilePicker = undefined;`);
    await sleep(600);
    const { root } = await send('DOM.getDocument');
    const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: '#importFile' });
    await send('DOM.setFileInputFiles', { nodeId, files: [`${repo}/examples/${name}.json`] });
    await sleep(2500);
    const stored = await js(`fetch('/api/projects').then((r) => r.json()).then(async (l) => {
      const p = l.projects.find((x) => x.name === ${JSON.stringify(name)});
      return p && (await (await fetch('/api/projects/' + p.id)).json()).project.data; })`);
    const source = JSON.parse(readFileSync(`${repo}/examples/${name}.json`, 'utf8'));
    const same = ['rooms', 'doors', 'elements', 'wires', 'lights', 'wallObjects']
      .filter((key) => stored?.[key]?.length !== source[key].length);
    console.log(`${name}: ${stored ? (same.length ? `LOST ${same}` : 'all items kept') : 'NOT STORED'}`);
    await js(`(document.querySelector('.tab-btn[data-tab="constructor"]').click(), document.querySelector('.tool-btn[data-tool="wire"]').click())`);
    await shot(`${index + 1}-wire`);
    await js(`document.querySelector('.tab-btn[data-tab="calc"]').click()`);
    await sleep(400);
    const bad = await js(`/NaN|undefined|Infinity/.test(document.querySelector('#tab-calc').innerText)`);
    console.log(`  calculations ${bad ? 'CONTAIN invalid values' : 'ok'}`);
  }
  await js(`document.querySelector('#homeBtn').click()`);
  await sleep(1500);
  await shot('0-cards');
  console.log('page errors:', JSON.stringify(problems));
} finally {
  browser.kill(); server.kill(); process.exit(0);
}
