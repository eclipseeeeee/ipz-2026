import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const repo = resolve(import.meta.dirname, '../../../..').replaceAll('\\', '/');
const out = mkdtempSync(join(tmpdir(), 'room3d-'));
const profile = mkdtempSync(join(out, 'profile-'));
const edge = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
].find(existsSync);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const base = 'http://localhost:3111';

const server = spawn(process.execPath, [`${repo}/server/src/index.js`], {
  env: { ...process.env, PORT: '3111', DB_FILE: join(profile, 'test.db') }, stdio: 'inherit',
});
const browser = spawn(edge, ['--headless=new', '--remote-debugging-port=9333', `--user-data-dir=${profile}`,
  '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--window-size=1440,900', 'about:blank'], { stdio: 'ignore' });

let failures = 0;
const check = (ok, label) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}`); if (!ok) failures += 1; };
const dialogs = [];
let promptText = '';
const problems = [];

try {
  let target;
  for (let i = 0; i < 60 && !target; i += 1) {
    await sleep(250);
    target = await fetch('http://127.0.0.1:9333/json').then((r) => r.json())
      .then((l) => l.find((t) => t.type === 'page')).catch(() => null);
  }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r, { once: true }));
  let seq = 0;
  const pending = new Map();
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    pending.set(++seq, { resolve, reject });
    ws.send(JSON.stringify({ id: seq, method, params }));
  });
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id) {
      const p = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) p.reject(new Error(m.error.message)); else p.resolve(m.result);
    } else if (m.method === 'Page.javascriptDialogOpening') {
      dialogs.push(m.params.message || m.params.type);
      send('Page.handleJavaScriptDialog', { accept: true, promptText });
    } else if (m.method === 'Runtime.exceptionThrown') {
      problems.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    } else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
      problems.push(m.params.args.map((a) => a.value || a.description).join(' '));
    }
  });
  const js = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description);
    return r.result.value;
  };
  const until = async (expression, ms = 8000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) { if (await js(expression).catch(() => false)) return true; await sleep(150); }
    return false;
  };
  const click = (selector) => js(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const shot = async (name) => {
    await sleep(500);
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(join(out, `${name}.png`), Buffer.from(data, 'base64'));
  };
  const visible = (selector) => `(() => { const n = document.querySelector(${JSON.stringify(selector)}); return !!n && n.getClientRects().length > 0; })()`;
  const text = (selector) => js(`document.querySelector(${JSON.stringify(selector)}).textContent`);
  const cards = () => js(`[...document.querySelectorAll('.project-info strong')].map((n) => n.textContent)`);
  const serverProject = (name) => js(`fetch('/api/projects').then((r) => r.json()).then(async (l) => {
    const p = l.projects.find((x) => x.name === ${JSON.stringify(name)});
    return p ? (await (await fetch('/api/projects/' + p.id)).json()).project : null; })`);
  const importFile = async (path) => {
    await js('delete window.showOpenFilePicker; window.showOpenFilePicker = undefined');
    const { root } = await send('DOM.getDocument');
    const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: '#importFile' });
    await send('DOM.setFileInputFiles', { nodeId, files: [path] });
  };
  const submitAuth = (email, password) => js(`(() => {
    document.querySelector('#authEmail').value = ${JSON.stringify(email)};
    document.querySelector('#authPassword').value = ${JSON.stringify(password)};
    document.querySelector('#authSubmit').click(); })()`);

  await send('Page.enable');
  await send('Runtime.enable');
  await send('DOM.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: base });
  check(await until(visible('#homeNote'), 20000), 'guest start page loads');
  check(await js(`!${visible('#tabbar')} && !${visible('#fileTools')}`), 'no tabs before a project is open');
  await shot('1-guest');

  await click('#newProjectBtn');
  check(await until(visible('#tab-constructor canvas')), 'guest new project opens the constructor');
  check((await text('#saveStatus')).includes('Не зберігається'), 'guest status says not stored');
  await click('#homeBtn');
  check(await until(visible('#fileTools')), 'home shows the open project');

  await click('#userBtn');
  await click('#loginMenuBtn');
  check(await js(`document.querySelector('#authDialog').open`), 'login dialog opens');
  await click('#authToggle');
  await shot('2-register');
  await submitAuth('test@example.com', 'password123');
  check(await until(`document.querySelectorAll('.project-card').length === 1`), 'guest project is saved to the new account');

  await importFile(`${repo}/report/src/assets/demo-project.json`);
  check(await until(visible('#tab-constructor canvas')), 'import opens the constructor');
  check(await until(`document.querySelector('#saveStatus').textContent === 'Збережено'`), 'imported project is stored');
  await shot('3-constructor');
  let demo = await serverProject('demo-project');
  check(demo?.data.rooms.length === 2 && demo.data.wires.length === 6, 'stored demo keeps rooms and wires');

  const step = await js(`(() => { const i = document.querySelector('#gridStep'); i.value = '1';
    i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new Event('change', { bubbles: true })); return i.value; })()`);
  await sleep(3500);
  demo = await serverProject('demo-project');
  check(demo.data.room.gridStep === Number(step), 'change is autosaved');

  await click('#homeBtn');
  check(await until(`document.querySelectorAll('.project-card').length === 2`), 'two cards are listed');
  await shot('4-projects');

  await js(`[...document.querySelectorAll('.project-open')].find((b) => b.textContent.includes('Новий проєкт')).click()`);
  check(await until(visible('#tab-constructor canvas')), 'another project opens');
  await js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true }))`);
  await sleep(2500);
  check((await serverProject('Новий проєкт')).data.rooms.length === 1, 'undo cannot copy the previous project');
  check((await serverProject('demo-project')).data.rooms.length === 2, 'previous project is untouched');

  await send('Page.navigate', { url: base });
  check(await until(`document.querySelectorAll('.project-card').length === 2`, 20000), 'login and list survive a reload');

  promptText = 'Квартира';
  await js(`[...document.querySelectorAll('.project-card')].find((c) => c.textContent.includes('demo-project')).querySelector('.project-actions button').click()`);
  check(await until(`document.body.textContent.includes('Квартира')`), 'rename works');
  await js(`[...document.querySelectorAll('.project-card')].find((c) => c.textContent.includes('Новий проєкт')).querySelectorAll('.project-actions button')[1].click()`);
  check(await until(`document.querySelectorAll('.project-card').length === 1`), 'delete works');
  await click('#userBtn');
  await shot('5-menu');

  await click('#logoutBtn');
  check(await until(`document.querySelectorAll('.project-card').length === 0 && ${visible('#homeNote')}`), 'logout hides projects');
  await click('#homeLoginBtn');
  await submitAuth('test@example.com', 'wrong-password');
  check(await until(`document.querySelector('#authError').textContent.includes('Неправильна')`), 'wrong password shows an error');
  await submitAuth('test@example.com', 'password123');
  check(await until(`document.querySelectorAll('.project-card').length === 1`), 'login restores projects');

  const evil = join(profile, 'evil.json');
  const mark = '<img src=x onerror="window.pwned=1">';
  writeFileSync(evil, JSON.stringify({ app: 'room-3d', room: {}, doors: [],
    rooms: [{ id: mark, name: mark, width: 3, length: 3, height: 3 }],
    elements: [{ id: `"><img src=x onerror="window.pwned=1">`, type: 'socket', wall: 'north', offset: 1, elevation: 1 }] }));
  await importFile(evil);
  await until(visible('#tab-constructor canvas'));
  for (const tab of ['constructor', 'calc']) { await click(`.tab-btn[data-tab="${tab}"]`); await sleep(700); }
  check(!(await js('window.pwned === 1')), 'markup in an imported file is not executed');

  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
  await click('#homeBtn');
  await shot('6-narrow');

  console.log('dialogs:', JSON.stringify(dialogs));
  console.log('console problems:', JSON.stringify(problems));
} catch (err) {
  console.log('CRASH', err.stack);
  failures += 1;
} finally {
  browser.kill();
  server.kill();
  console.log(`failures: ${failures}`);
  process.exit(failures ? 1 : 0);
}
