import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
// End-to-end test of the new editor with real mouse input.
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
  env: { ...process.env, PORT: '3113', DB_FILE: join(profile, 'test.db') }, stdio: 'ignore',
});
const browser = spawn(edge, ['--headless=new', '--remote-debugging-port=9335', `--user-data-dir=${profile}`,
  '--use-angle=swiftshader', '--enable-unsafe-swiftshader', 'about:blank'], { stdio: 'ignore' });

let failures = 0;
const check = (ok, label, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${ok ? '' : ` ${extra}`}`); if (!ok) failures += 1; };
const problems = [];

try {
  let target;
  for (let i = 0; i < 60 && !target; i += 1) {
    await sleep(250);
    target = await fetch('http://127.0.0.1:9335/json').then((r) => r.json())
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
    else if (m.method === 'Page.javascriptDialogOpening') send('Page.handleJavaScriptDialog', { accept: true });
    else if (m.method === 'Runtime.exceptionThrown') problems.push(m.params.exceptionDetails.exception?.description);
    else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') problems.push(m.params.args.map((a) => a.value || a.description).join(' '));
  });
  const js = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(`${r.exceptionDetails.exception?.description} in ${expression}`);
    return r.result.value;
  };
  const shot = async (name) => {
    await sleep(600);
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(join(out, `${name}.png`), Buffer.from(data, 'base64'));
  };
  const mouse = (type, x, y, extra = {}) => send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...extra });
  const click = async (x, y) => { await mouse('mousePressed', x, y); await mouse('mouseReleased', x, y); await sleep(250); };
  const drag = async (a, b) => {
    await mouse('mousePressed', a.x, a.y);
    for (let i = 1; i <= 8; i += 1) { await mouse('mouseMoved', a.x + (b.x - a.x) * i / 8, a.y + (b.y - a.y) * i / 8); await sleep(30); }
    await mouse('mouseReleased', b.x, b.y);
    await sleep(500);
  };
  const center = (selector) => js(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  const press = async (selector) => { const p = await center(selector); await click(p.x, p.y); };
  const visiblePane = () => js(`[...document.querySelectorAll('.pane')].filter((p) => !p.hidden).map((p) => p.dataset.pane).join()`);
  const set = (id, value) => js(`(() => { const n = document.querySelector('#${id}'); n.value = ${JSON.stringify(String(value))};
    n.dispatchEvent(new Event('input', { bubbles: true })); n.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  // The project as the server stores it, after autosave has had time to run.
  const stored = async () => {
    await sleep(2800);
    return js(`fetch('/api/projects').then((r) => r.json()).then(async (l) => (await (await fetch('/api/projects/' + l.projects[0].id)).json()).project.data)`);
  };

  await send('Page.enable'); await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: 'http://localhost:3113' });
  await sleep(4000);
  await js(`fetch('/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'test@example.com', password: 'password123' }) }).then((r) => r.status)`);
  await send('Page.navigate', { url: 'http://localhost:3113/?in' });
  await sleep(4000);
  await press('#newProjectBtn');
  await sleep(1500);
  check(await visiblePane() === 'room', 'new project shows room properties');
  check((await js(`[...document.querySelectorAll('.tab-btn')].map((b) => b.textContent.trim()).join()`)) === 'Редактор,Розрахунки', 'two tabs only');
  await shot('1-room');

  const canvas = await center('#scene');
  // Drop points: project world positions are unknown, so sample around the scene centre.
  const spots = [[0, -40], [-90, -30], [90, -30], [0, 0], [-60, 10], [70, 10]].map(([dx, dy]) => ({ x: canvas.x + dx, y: canvas.y + dy }));

  await press('.tool-btn[data-tool="electric"]');
  check(await visiblePane() === 'list-electric', 'electric tool lists elements');
  await drag(await center('.tile[data-type="socket2"]'), spots[1]);
  check(await visiblePane() === 'element', 'dropped socket is selected', await visiblePane());
  let data = await stored();
  check(data.elements.length === 1 && data.elements[0].type === 'socket2', 'dragging a tile onto a wall creates a socket', JSON.stringify(data.elements));
  await shot('2-socket');

  const wallBefore = data.elements[0];
  await set('elemOffset', 1.25);
  data = await stored();
  check(data.elements[0].offset === 1.25, 'editing the inspector updates the socket');
  await press('#undoBtn');
  data = await stored();
  check(data.elements[0].offset === wallBefore.offset, 'undo restores the previous value', `${data.elements[0].offset} vs ${wallBefore.offset}`);

  await drag(await center('.tile[data-type="switch"]'), spots[2]);
  data = await stored();
  check(data.elements.length === 2, 'second element placed');

  await press('.tool-btn[data-tool="electric"]');
  await click(spots[1].x, spots[1].y);
  check(await visiblePane() === 'element', 'clicking an object on the scene selects it', await visiblePane());
  await click(canvas.x - 300, canvas.y - 300);
  check(await visiblePane() === 'list-electric', 'clicking empty space deselects', await visiblePane());

  const before = (await stored()).elements.find((e) => e.type === 'socket2');
  await drag(spots[1], spots[4]);
  const after = (await stored()).elements.find((e) => e.type === 'socket2');
  check(before.offset !== after.offset || before.elevation !== after.elevation || before.wall !== after.wall, 'dragging an object moves it', JSON.stringify([before, after]));

  await press('#duplicateBtn');
  data = await stored();
  check(data.elements.length === 3, 'duplicate adds a copy');
  await press('#deleteBtn');
  data = await stored();
  check(data.elements.length === 2, 'delete removes the selected copy');

  await press('.tool-btn[data-tool="wire"]');
  check(await visiblePane() === 'list-wire', 'wire tool lists wires');
  await drag(spots[4], spots[2]);
  data = await stored();
  check(data.wires.length === 1, 'dragging between elements creates a wire', `wires ${data.wires.length}`);
  await js(`document.querySelector('#wireList button.edit').click()`);
  check(await visiblePane() === 'wire', 'wire can be selected from the list');
  await set('selWireCores', 5);
  await js(`document.querySelector('#selWireCeiling').click()`);
  data = await stored();
  check(data.wires[0]?.cores === 5 && data.wires[0]?.ceiling === true, 'wire properties are editable', JSON.stringify(data.wires[0]));
  check(parseFloat(await js(`document.querySelector('#selWireLength').textContent`)) > 0, 'wire length is shown');
  await shot('3-wire');
  await press('#duplicateBtn');
  data = await stored();
  check(data.wires.length === 2 && data.wires[1].lane === 1, 'parallel wire added');
  await press('#deleteBtn');
  data = await stored();
  check(data.wires.length === 1, 'wire deleted');

  await press('[data-cable="fiber"]');
  check(await js(`document.querySelector('#wireCores').value === '2' && document.querySelector('#wireCable').value === 'fiber'`), 'cable tile applies its preset');

  await press('.tool-btn[data-tool="door"]');
  await press('.tile[data-type="arch"]');
  check(await visiblePane() === 'door', 'clicking a tile opens the add form');
  await js(`document.querySelector('#addDoorBtn').click()`);
  data = await stored();
  check(data.doors.length === 1 && data.doors[0].type === 'arch', 'door added through the form', JSON.stringify(data.doors));
  await drag(await center('.tile[data-type="door"]'), spots[3]);
  data = await stored();
  check(data.doors.length === 2, 'door dragged onto a wall');
  await shot('4-door');

  await press('.tool-btn[data-tool="light"]');
  await drag(await center('.tile[data-type="ceiling"]'), spots[0]);
  data = await stored();
  check(data.lights.length === 1 && data.lights[0].mount === 'ceiling', 'ceiling light dropped', JSON.stringify(data.lights));
  await set('lightX', 1);
  data = await stored();
  check(data.lights[0]?.x === 1, 'light is editable');
  await set('lightMount', 'wall');
  data = await stored();
  check(data.lights[0]?.mount === 'wall' && data.lights[0].x === undefined, 'light mount can change');

  await press('.tool-btn[data-tool="object"]');
  await drag(await center('.tile[data-type="mirror"]'), spots[5]);
  data = await stored();
  check(data.wallObjects.length === 1 && data.wallObjects[0].type === 'mirror', 'wall object dropped');
  await press('#deleteBtn');
  data = await stored();
  check(data.wallObjects.length === 0, 'wall object deleted');

  await press('.tool-btn[data-tool="view"]');
  await press('#showDims');
  data = await stored();
  check(data.room.showDims === true, 'view toggle works');
  await shot('5-view');

  await press('.tool-btn[data-tool="room"]');
  await set('roomName', 'Вітальня');
  await press('#copyRoomBtn');
  data = await stored();
  check(data.rooms.length === 2 && data.rooms[1].name === 'Вітальня (копія)', 'room copied', JSON.stringify(data.rooms.map((r) => r.name)));
  await press('.room-chip');
  check(await js(`document.querySelector('#roomName').value === 'Вітальня'`), 'room chip switches the active room');
  await press('#addRoomBtn');
  data = await stored();
  check(data.rooms.length === 3, 'room added');
  await press('#delRoomBtn');
  data = await stored();
  check(data.rooms.length === 2, 'room deleted');
  await press('#frameBtn');
  await shot('6-rooms');

  await press('.tab-btn[data-tab="calc"]');
  await sleep(500);
  check(!(await js(`/NaN|undefined|Infinity/.test(document.querySelector('#tab-calc').innerText)`)), 'calculations are valid');
  await press('#homeBtn');
  await sleep(1000);
  await press('.project-open');
  await sleep(1500);
  await press('.tab-btn[data-tab="constructor"]');

  await send('Emulation.setDeviceMetricsOverride', { width: 1024, height: 700, deviceScaleFactor: 1, mobile: false });
  await sleep(500);
  await shot('7-small');
} catch (err) {
  console.log('CRASH', err.stack);
  failures += 1;
} finally {
  console.log('page errors:', JSON.stringify(problems));
  browser.kill(); server.kill();
  console.log(`failures: ${failures}`);
  process.exit(failures ? 1 : 0);
}
