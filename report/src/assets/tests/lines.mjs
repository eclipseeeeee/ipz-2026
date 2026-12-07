// Навантаження ліній: потужність елементів, картка «Лінії та навантаження», переріз проводу.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const repo = resolve(import.meta.dirname, '../../../..').replaceAll('\\', '/');
const out = mkdtempSync(join(tmpdir(), 'room3d-'));
const profile = mkdtempSync(join(out, 'profile-'));
const demo = `${repo}/report/src/assets/demo-project.json`;
const edge = ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].find(existsSync);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const server = spawn(process.execPath, [`${repo}/server/src/index.js`], {
  env: { ...process.env, PORT: '3119', DB_FILE: join(profile, 'test.db') }, stdio: 'ignore',
});
const browser = spawn(edge, ['--headless=new', '--remote-debugging-port=9342', `--user-data-dir=${profile}`,
  '--use-angle=swiftshader', '--enable-unsafe-swiftshader', 'about:blank'], { stdio: 'ignore' });
const problems = [];
let failures = 0;
let lastStep = 'start';
const check = (ok, label, extra = '') => { lastStep = label; console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${ok ? '' : ` ${extra}`}`); if (!ok) failures += 1; };

try {
  let target;
  for (let i = 0; i < 60 && !target; i += 1) {
    await sleep(250);
    target = await fetch('http://127.0.0.1:9342/json').then((r) => r.json())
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
    else if (m.method === 'Runtime.exceptionThrown') {
      const details = m.params.exceptionDetails;
      const frames = (details.stackTrace?.callFrames ?? []).map((f) => `  ${f.functionName} ${f.url.split('/').pop()}:${f.lineNumber + 1}`);
      problems.push([`after «${lastStep}»: ${details.exception?.description}`, `  at ${details.url ?? '?'}:${details.lineNumber}:${details.columnNumber}`, ...frames].join('\n'));
    }
    else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') problems.push('console: ' + m.params.args.map((x) => x.value || x.description).join(' '));
    else if (m.method === 'Page.javascriptDialogOpening') send('Page.handleJavaScriptDialog', { accept: true });
  });
  const js = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result.value;
  const click = async (selector) => { await js(`document.querySelector(${JSON.stringify(selector)}).click()`); await sleep(500); };
  const setValue = async (selector, value, event = 'input') => {
    await js(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); el.value = ${JSON.stringify(String(value))}; el.dispatchEvent(new Event(${JSON.stringify(event)}, { bubbles: true })); })()`);
    await sleep(400);
  };
  const shot = async (name) => {
    await sleep(700);
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(join(out, `${name}.png`), Buffer.from(data, 'base64'));
    console.log('знімок', join(out, `${name}.png`));
  };
  const rows = () => js(`[...document.querySelectorAll('#lineResults .line-table-wrap tbody tr')].map((tr) => [...tr.children].map((td) => td.textContent))`);
  const openLines = async () => {
    await click('.tab-btn[data-tab="calc"]');
    await click('[data-card="lines"]');
    await sleep(400);
  };

  await send('Page.enable'); await send('Runtime.enable'); await send('DOM.enable');
  await send('Page.addScriptToEvaluateOnNewDocument', { source: "window.addEventListener('unhandledrejection', (e) => console.error('UNHANDLED', e.reason && e.reason.stack));" });
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: 'http://localhost:3119' });
  await sleep(4000);

  // An account, so that the saved project can be read back from the server.
  await click('#homeLoginBtn');
  await click('#authToggle');
  await js(`document.querySelector('#authEmail').value = 'lines@example.com'; document.querySelector('#authPassword').value = 'password123';`);
  await click('#authSubmit');
  await sleep(1500);
  await js('window.showOpenFilePicker = undefined');
  const { root } = await send('DOM.getDocument');
  const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: '#importFile' });
  await send('DOM.setFileInputFiles', { nodeId, files: [demo] });
  await sleep(2500);

  // Default powers give two lines on the control scene.
  await openLines();
  let table = await rows();
  check(table.length === 2, 'the control scene has two lines', JSON.stringify(table));
  check(table[0]?.[2] === '300' && table[0]?.[4] === '6' && table[0]?.[6] === '1.5', 'a single socket line: 300 W, 6 A, 1.5 mm²', JSON.stringify(table[0]));
  check(table[1]?.[2] === '900' && table[1]?.[3] === '4.1' && table[1]?.[4] === '6' && table[1]?.[6] === '1.5', 'a triple socket line: 900 W, 4.1 A, 6 A, 1.5 mm²', JSON.stringify(table[1]));
  check(table[1]?.[5] === '30 мА', 'a socket line gets a 30 mA RCD');
  // ΔU = 2·ρ·L·P / (S·U) for the 9.55 m route of the second line, 900 W, 1.5 mm².
  const rho = 0.0172 * (1 + 0.00393 * 45);
  const expected = `${(((2 * rho * 9.55 * 900) / (1.5 * 230)) / 230 * 100).toFixed(2)} / 5`;
  check(table[1]?.[8] === expected, `the voltage drop follows the routed length (${expected})`, table[1]?.[8]);
  check(await js(`document.querySelector('[data-card="lines"] .calc-card-value').textContent`) === '2 лінії', 'the card counts the lines');
  check(await js(`document.querySelector('#lineResults').textContent.includes('поза лініями від щитка: 1')`), 'a wire that does not reach the panel is reported');
  check(!(await js(`document.querySelector('#lineResults').textContent.includes('NaN')`)), 'no NaN in the lines block');
  check(await js(`document.querySelectorAll('#lineResults details').length === 2`), 'every line has a detail block');
  await shot('lines-default');

  // The calculation parameters.
  await setValue('#lineDemand', '0.5');
  table = await rows();
  check(table[1]?.[2] === '450', 'the demand factor scales the power', JSON.stringify(table[1]));
  await setValue('#lineDemand', '1');

  // The power of an element is edited in its form.
  await click('.tab-btn[data-tab="constructor"]');
  await click('.tool-btn[data-tool="electric"]');
  await js(`document.querySelectorAll('#elemList button.edit')[8].click()`);
  await sleep(500);
  check(await js(`!document.querySelector('#elemPowerRow').hidden && document.querySelector('#elemPower').value === '900'`), 'a socket shows its typical power');
  await setValue('#elemPower', '7000');
  await openLines();
  table = await rows();
  check(table[1]?.[2] === '7000' && table[1]?.[4] === '40' && table[1]?.[6] === '10', 'a heavy line gets a 40 A breaker and 10 mm²', JSON.stringify(table[1]));

  // A panel and a junction have no power.
  await click('.tab-btn[data-tab="constructor"]');
  await js(`document.querySelectorAll('#elemList button.edit')[0].click()`);
  await sleep(400);
  check(await js(`document.querySelector('#elemPowerRow').hidden`), 'the panel has no power field');
  await js(`document.querySelectorAll('#elemList button.edit')[7].click()`);
  await sleep(400);
  check(await js(`document.querySelector('#elemPower').value === '2000'`), 'an outlet shows its typical power');

  // A light has its own power.
  await click('.tool-btn[data-tool="light"]');
  await js(`document.querySelectorAll('#lightList button.edit')[0].click()`);
  await sleep(400);
  check(await js(`document.querySelector('#lightPower').value === '60'`), 'a light shows its typical power');
  await setValue('#lightPower', '120');

  // The cross-section of a wire.
  await click('.tool-btn[data-tool="wire"]');
  await js(`document.querySelectorAll('#wireList button.edit')[3].click()`);
  await sleep(500);
  check(await js(`!document.querySelector('#selWireSectionField').hidden && document.querySelector('#selWireSection').value === ''`), 'a power wire offers the section, automatic by default');
  await setValue('#selWireSection', '1.5', 'change');
  await openLines();
  table = await rows();
  check(table[1]?.[9] === 'потребує уваги', 'a section below the requirement is flagged', JSON.stringify(table[1]));
  check(await js(`document.querySelector('#lineResults').textContent.includes('Переріз менший за потрібний')`), 'the reason is explained');
  await shot('lines-problem');

  await click('.tab-btn[data-tab="constructor"]');
  await js(`document.querySelectorAll('#wireList button.edit')[4].click()`);
  await sleep(500);
  check(await js(`document.querySelector('#selWireSectionField').hidden`), 'a data cable has no section field');

  // Everything is saved with the project.
  await sleep(3500);
  const saved = await js(`(async () => {
    const list = (await (await fetch('/api/projects')).json()).projects;
    const { project } = await (await fetch('/api/projects/' + list[0].id)).json();
    const socket = project.data.elements.find((e) => e.id === 'e-9');
    const light = project.data.lights.find((l) => l.id === 'lt-1');
    const wire = project.data.wires.find((w) => w.from === 'e-1' && w.to === 'e-9');
    return { socket: socket.power, light: light.power, section: wire.section, panel: project.data.elements.find((e) => e.id === 'e-1').power };
  })()`);
  check(saved.socket === 7000 && saved.light === 120 && saved.section === 1.5, 'power and section are saved with the project', JSON.stringify(saved));
  check(saved.panel === undefined, 'a panel has no power in the file');

  // A reload restores them.
  lastStep = 'navigate';
  await send('Page.navigate', { url: 'http://localhost:3119' });
  await sleep(4000);
  lastStep = 'open the project card';
  await js(`document.querySelector('.project-open').click()`);
  await sleep(2500);
  lastStep = 'open the lines card';
  await openLines();
  table = await rows();
  check(table[1]?.[2] === '7000' && table[1]?.[9] === 'потребує уваги', 'a reopened project keeps the loads', JSON.stringify(table[1]));
} catch (err) {
  console.log('CRASH', err.stack); failures += 1;
} finally {
  console.log('page errors:', problems.length ? `\n${problems.join('\n---\n')}` : '[]');
  console.log(`failures: ${failures}`);
  browser.kill(); server.kill(); process.exit(failures ? 1 : 0);
}
