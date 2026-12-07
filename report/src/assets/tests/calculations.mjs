import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
// Checks the calculation cards against the figures verified for the demo project.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const repo = resolve(import.meta.dirname, '../../../..').replaceAll('\\', '/');
const out = mkdtempSync(join(tmpdir(), 'room3d-'));
const profile = mkdtempSync(join(out, 'profile-'));
const edge = ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].find(existsSync);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const server = spawn(process.execPath, [`${repo}/server/src/index.js`], {
  env: { ...process.env, PORT: '3115', DB_FILE: join(profile, 'test.db') }, stdio: 'ignore',
});
const browser = spawn(edge, ['--headless=new', '--remote-debugging-port=9337', `--user-data-dir=${profile}`,
  '--use-angle=swiftshader', '--enable-unsafe-swiftshader', 'about:blank'], { stdio: 'ignore' });
const problems = [];
let failures = 0;
const check = (ok, label, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${ok ? '' : ` ${extra}`}`); if (!ok) failures += 1; };

try {
  let target;
  for (let i = 0; i < 60 && !target; i += 1) {
    await sleep(250);
    target = await fetch('http://127.0.0.1:9337/json').then((r) => r.json())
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
    else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') problems.push(m.params.args.map((a) => a.value || a.description).join(' '));
  });
  const js = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result.value;
  const shot = async (name) => {
    await sleep(600);
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(join(out, `${name}.png`), Buffer.from(data, 'base64'));
  };
  const click = (selector) => js(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const set = (id, value) => js(`(() => { const n = document.querySelector('#${id}'); n.value = '${value}';
    n.dispatchEvent(new Event('input', { bubbles: true })); n.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  const value = (id) => js(`document.querySelector('[data-card="${id}"] .calc-card-value').textContent`);
  const note = (id) => js(`document.querySelector('[data-card="${id}"] .calc-card-note').textContent`);
  const open = () => js(`[...document.querySelectorAll('.calc-pane')].filter((p) => p.getClientRects().length).map((p) => p.dataset.calc).join()`);

  await send('Page.enable'); await send('Runtime.enable'); await send('DOM.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: 'http://localhost:3115' });
  await sleep(4000);
  await js('window.showOpenFilePicker = undefined');
  const { root } = await send('DOM.getDocument');
  const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: '#importFile' });
  await send('DOM.setFileInputFiles', { nodeId, files: [`${repo}/report/src/assets/demo-project.json`] });
  await sleep(2000);
  await click('.tab-btn[data-tab="calc"]');
  await sleep(500);

  const expected = { areas: '86.13 м²', board: '33 листи', cut: '31 плита', wires: '43.86 м' };
  for (const [id, text] of Object.entries(expected)) check(await value(id) === text, `${id}: ${text}`, `got ${await value(id)}`);
  for (const id of ['rails', 'plinth']) console.log(`     ${id}: ${await value(id)} (${await note(id)})`);
  console.log(`     summary: ${await js(`document.querySelector('#calcSummary').textContent`)}`);
  check(await open() === 'areas', 'areas details open first');
  await shot('calc-1-areas');

  for (const id of ['board', 'cut', 'rails', 'plinth', 'wires']) {
    await click(`[data-card="${id}"]`);
    check(await open() === id && await js(`document.querySelector('[data-calc="${id}"] .calc-details > div').textContent.length > 20`), `${id} details shown`);
    await shot(`calc-2-${id}`);
  }
  check(!(await js(`/NaN|undefined|Infinity/.test(document.querySelector('#tab-calc').innerText)`)), 'no invalid values');

  await click('[data-card="board"]');
  await set('gkWaste', 0);
  check(await value('board') === '30 листів', 'changing a parameter updates the card', await value('board'));
  await click('#calcGkStene');
  check(await value('board') === '—', 'nothing selected shows a dash', await value('board'));
  await click('#calcGkStene');
  await click('[data-card="cut"]');
  await js(`(() => { const s = document.querySelector('#dwOrient'); s.value = 'h'; s.dispatchEvent(new Event('change')); })()`);
  check(await value('cut') === '30 плит', 'cut orientation updates the card', await value('cut'));
  await click('#openModelBtn');
  await sleep(800);
  check(await js(`document.querySelector('#tab-constructor').classList.contains('active') && document.querySelector('#showDrywall').checked`), '3D preview opens with the layout');
  await shot('calc-3-model'); await click('#viewDrywall'); check(await js(`!document.querySelector('#showDrywall').checked`), 'layout can be hidden from the editor');

  await send('Emulation.setDeviceMetricsOverride', { width: 700, height: 900, deviceScaleFactor: 1, mobile: false });
  await click('.tab-btn[data-tab="calc"]');
  await shot('calc-4-narrow');
} catch (err) {
  console.log('CRASH', err.stack); failures += 1;
} finally {
  console.log('page errors:', JSON.stringify(problems));
  console.log(`failures: ${failures}`);
  browser.kill(); server.kill(); process.exit(failures ? 1 : 0);
}
