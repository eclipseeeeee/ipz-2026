import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
// Checks the wall plan: choosing a wall, the "0" corner and rotation with the camera.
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
  env: { ...process.env, PORT: '3116', DB_FILE: join(profile, 'test.db') }, stdio: 'ignore',
});
const browser = spawn(edge, ['--headless=new', '--remote-debugging-port=9338', `--user-data-dir=${profile}`,
  '--use-angle=swiftshader', '--enable-unsafe-swiftshader', 'about:blank'], { stdio: 'ignore' });
const problems = [];
let failures = 0;
const check = (ok, label, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${ok ? '' : ` ${extra}`}`); if (!ok) failures += 1; };

try {
  let target;
  for (let i = 0; i < 60 && !target; i += 1) {
    await sleep(250);
    target = await fetch('http://127.0.0.1:9338/json').then((r) => r.json())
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
  const drag = async (a, b) => {
    await mouse('mousePressed', a.x, a.y);
    for (let i = 1; i <= 10; i += 1) { await mouse('mouseMoved', a.x + (b.x - a.x) * i / 10, a.y + (b.y - a.y) * i / 10); await sleep(40); }
    await mouse('mouseReleased', b.x, b.y);
    await sleep(1500);
  };
  const click = (selector) => js(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const center = (selector) => js(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  // Real mouse click on the middle of a wall line in the visible plan.
  const clickWall = async (pane, wall) => {
    const p = await center(`.pane[data-pane="${pane}"] .wall-picker [data-wall="${wall}"] .face`);
    await mouse('mousePressed', p.x, p.y); await mouse('mouseReleased', p.x, p.y); await sleep(400);
  };
  const picker = (pane) => js(`(() => {
    const root = document.querySelector('.pane[data-pane="${pane}"] .wall-picker');
    if (!root || !root.getClientRects().length) return null;
    const mids = Object.fromEntries([...root.querySelectorAll('.wall')].map((g) => {
      const l = g.querySelector('.face'); return [g.dataset.wall, { x: (+l.getAttribute('x1') + +l.getAttribute('x2')) / 2, y: (+l.getAttribute('y1') + +l.getAttribute('y2')) / 2 }]; }));
    const zero = root.querySelector('.origin circle');
    return { chosen: root.querySelector('.wall.chosen').dataset.wall, mids, zero: { x: +zero.getAttribute('cx'), y: +zero.getAttribute('cy') } };
  })()`);
  const stored = async () => {
    await sleep(2800);
    return js(`fetch('/api/projects').then((r) => r.json()).then(async (l) => (await (await fetch('/api/projects/' + l.projects[0].id)).json()).project.data)`);
  };

  await send('Page.enable'); await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: 'http://localhost:3116' });
  await sleep(4000);
  await js(`fetch('/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'test@example.com', password: 'password123' }) }).then((r) => r.status)`);
  await send('Page.navigate', { url: 'http://localhost:3116/?in' });
  await sleep(4000);
  await click('#newProjectBtn');
  await sleep(1500);
  check(await js(`[...document.querySelectorAll('.wall-picker')].every((p) => !p.getClientRects().length)`), 'no plan without an open form');

  await click('.tool-btn[data-tool="electric"]');
  const tile = await center('.tile[data-type="switch"]');
  await mouse('mousePressed', tile.x, tile.y); await mouse('mouseReleased', tile.x, tile.y); await sleep(500);
  let plan = await picker('element');
  check(plan?.chosen === 'north', 'add form shows the plan', JSON.stringify(plan));
  // Default camera looks from the +Z side, so the north wall is nearest (bottom of the plan).
  check(plan.mids.north.y > plan.mids.south.y && plan.mids.east.x < plan.mids.west.x, 'plan matches the default view', JSON.stringify(plan.mids));
  await shot('walls-1-add');

  await clickWall('element', 'west');
  plan = await picker('element');
  check(plan.chosen === 'west' && await js(`document.querySelector('#elemWall').value === 'west'`), 'clicking a wall selects it', JSON.stringify(plan));
  await shot('walls-2-west');
  const zeroLeft = plan.zero;
  await js(`(() => { const s = document.querySelector('#elemSide'); s.value = 'right'; s.dispatchEvent(new Event('input')); s.dispatchEvent(new Event('change')); })()`);
  await sleep(300);
  plan = await picker('element');
  check(Math.hypot(plan.zero.x - zeroLeft.x, plan.zero.y - zeroLeft.y) > 20, 'the "0" corner follows the offset side', JSON.stringify([zeroLeft, plan.zero]));
  await click('#addElemBtn');
  let data = await stored();
  check(data.elements.length === 1 && data.elements[0].wall === 'west' && data.elements[0].side === 'right', 'element added on the chosen wall', JSON.stringify(data.elements));

  const before = (await picker('element')).mids.north;
  const scene = await center('#scene');
  await drag({ x: scene.x - 250, y: scene.y + 250 }, { x: scene.x + 80, y: scene.y + 250 });
  const after = (await picker('element'))?.mids.north;
  check(after && Math.hypot(after.x - before.x, after.y - before.y) > 15, 'plan turns with the camera', JSON.stringify([before, after]));
  await shot('walls-3-rotated');

  await js(`document.querySelector('#elemList button.edit').click()`);
  await sleep(400);
  await clickWall('element', 'south');
  data = await stored();
  check(data.elements[0].wall === 'south', 'editing: clicking a wall moves the object', JSON.stringify(data.elements));

  for (const [tool, type, pane, select] of [['door', 'door', 'door', 'doorWall'], ['object', 'picture', 'wallobj', 'objWall'], ['light', 'wall', 'light', 'lightWall']]) {
    await click(`.tool-btn[data-tool="${tool}"]`);
    const p = await center(`.tile[data-type="${type}"]`);
    await mouse('mousePressed', p.x, p.y); await mouse('mouseReleased', p.x, p.y); await sleep(500);
    await clickWall(pane, 'east');
    check((await picker(pane))?.chosen === 'east' && await js(`document.querySelector('#${select}').value === 'east'`), `${pane} form uses the plan`);
    await shot(`walls-4-${pane}`);
  }
  await js(`(() => { const s = document.querySelector('#lightMount'); s.value = 'ceiling'; s.dispatchEvent(new Event('change')); })()`);
  check(await picker('light') === null, 'no plan for a ceiling light');
  await js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);
  await sleep(300);
  check(await js(`[...document.querySelectorAll('.wall-picker')].every((p) => !p.getClientRects().length)`), 'Esc closes the form and the plan');
  await shot('walls-5-closed');
} catch (err) {
  console.log('CRASH', err.stack); failures += 1;
} finally {
  console.log('page errors:', JSON.stringify(problems));
  console.log(`failures: ${failures}`);
  browser.kill(); server.kill(); process.exit(failures ? 1 : 0);
}
