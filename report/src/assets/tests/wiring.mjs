import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
// Checks connecting elements with two clicks and by dragging, using real mouse input.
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
  env: { ...process.env, PORT: '3117', DB_FILE: join(profile, 'test.db') }, stdio: 'ignore',
});
const browser = spawn(edge, ['--headless=new', '--remote-debugging-port=9339', `--user-data-dir=${profile}`,
  '--use-angle=swiftshader', '--enable-unsafe-swiftshader', 'about:blank'], { stdio: 'ignore' });
const problems = [];
let failures = 0;
const check = (ok, label, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${ok ? '' : ` ${extra}`}`); if (!ok) failures += 1; };

try {
  let target;
  for (let i = 0; i < 60 && !target; i += 1) {
    await sleep(250);
    target = await fetch('http://127.0.0.1:9339/json').then((r) => r.json())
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
    await sleep(900);
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(join(out, `${name}.png`), Buffer.from(data, 'base64'));
  };
  const mouse = (type, x, y) => send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
  const click = async (p) => { await mouse('mousePressed', p.x, p.y); await mouse('mouseReleased', p.x, p.y); await sleep(500); };
  const drag = async (a, b) => {
    await mouse('mousePressed', a.x, a.y);
    for (let i = 1; i <= 8; i += 1) { await mouse('mouseMoved', a.x + (b.x - a.x) * i / 8, a.y + (b.y - a.y) * i / 8); await sleep(30); }
    await mouse('mouseReleased', b.x, b.y);
    await sleep(600);
  };
  const center = (selector) => js(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  const hint = () => js(`document.querySelector('#sceneHint').textContent`);
  const wires = () => js(`document.querySelectorAll('#wireList button.edit').length`);
  const press = async (selector) => click(await center(selector));

  await send('Page.enable'); await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: 'http://localhost:3117' });
  await sleep(4000);
  await press('#newProjectBtn');
  await sleep(1500);
  const scene = await center('#scene');
  const spots = [[-100, -25], [20, -10], [100, -35]].map(([dx, dy]) => ({ x: scene.x + dx, y: scene.y + dy }));
  await press('.tool-btn[data-tool="electric"]');
  for (const [i, type] of ['panel', 'socket', 'switch'].entries()) await drag(await center(`.tile[data-type="${type}"]`), spots[i]);

  // The situation from the report: a socket is selected and the user picks a cable.
  await press('.tool-btn[data-tool="wire"]');
  await js(`document.querySelector('.tool-btn[data-tool="electric"]').click()`);
  await click(spots[1]);
  await js(`document.querySelector('.tool-btn[data-tool="wire"]').click()`);
  await press('[data-cable="power"]');
  check((await hint()).startsWith('Клацніть перший елемент'), 'picking a cable shows the first step', await hint());
  await shot('wiring-1-start');

  await click(spots[0]);
  check((await hint()).startsWith('Від: Електрощиток'), 'first click picks the start', await hint());
  await shot('wiring-2-source');
  // A few pixels off the centre still hits the halo.
  await click({ x: spots[1].x + 12, y: spots[1].y + 9 });
  check(await wires() === 1 && (await hint()) === 'Провід додано.', 'second click adds the wire', `${await wires()} ${await hint()}`);
  await shot('wiring-3-added');

  await click(spots[0]); await click(spots[1]);
  check(await wires() === 1 && (await hint()).includes('уже є'), 'a duplicate is reported', `${await wires()} ${await hint()}`);

  await click(spots[2]);
  await js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);
  check((await hint()).startsWith('Клацніть перший'), 'Esc cancels the start', await hint());
  await click(spots[2]); await click(spots[2]);
  check((await hint()).startsWith('Клацніть перший') && await wires() === 1, 'a second click on the same element cancels', await hint());
  await click(spots[2]); await click({ x: scene.x - 300, y: scene.y - 300 });
  check((await hint()).startsWith('Клацніть перший'), 'a click on empty space cancels', await hint());

  await drag(spots[1], spots[2]);
  check(await wires() === 2, 'dragging still connects', String(await wires()));
  await js(`document.querySelector('#undoBtn').click()`);
  await sleep(500);
  check(await wires() === 1, 'undo removes the last wire', String(await wires()));

  await press('.tool-btn[data-tool="electric"]');
  check(!(await js(`document.querySelector('#sceneHint').classList.contains('prompt')`)), 'other tools show the usual hint');
  await click(spots[0]);
  check(await js(`!document.querySelector('.pane[data-pane="element"]').hidden`), 'other tools still select elements');
} catch (err) {
  console.log('CRASH', err.stack); failures += 1;
} finally {
  console.log('page errors:', JSON.stringify(problems));
  console.log(`failures: ${failures}`);
  browser.kill(); server.kill(); process.exit(failures ? 1 : 0);
}
