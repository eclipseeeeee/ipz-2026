import assert from 'node:assert/strict';
import { test } from 'node:test';
import { analyzeLines, breakerFor, normalizeParams, sectionFor } from '../../code/js/lines.js';

const panel = { id: 'p', label: 'Щиток', kind: 'panel' };
const box = { id: 'j', label: 'Коробка', kind: 'passive' };
const socket = (id, power) => ({ id, label: id, kind: 'consumer', power });
const lamp = (id, power = 60) => ({ id, label: id, kind: 'consumer', power, light: true });
const wire = (id, from, to, length = 5, section = null) => ({ id, from, to, length, section });
const near = (actual, expected, eps = 1e-9) => assert.ok(Math.abs(actual - expected) < eps, `${actual} ≠ ${expected}`);

// 230 В і cos φ = 1, щоб струм дорівнював потужності, поділеній на 230.
const plain = { voltage: 230, cosPhi: 1, demand: 1 };

test('breakers and sections follow the tables', () => {
  assert.equal(breakerFor(0.5), 6);
  assert.equal(breakerFor(6), 6);
  assert.equal(breakerFor(6.01), 10);
  assert.equal(breakerFor(63), 63);
  assert.equal(breakerFor(63.5), null);
  assert.deepEqual([6, 10, 16, 20, 25, 32, 40, 50, 63].map(sectionFor), [1.5, 1.5, 2.5, 2.5, 4, 6, 10, 16, 16]);
  assert.equal(sectionFor(null), null);
});

test('parameters fall back to defaults', () => {
  assert.deepEqual(normalizeParams({ voltage: -1, cosPhi: 2, demand: 0 }), { voltage: 230, cosPhi: 0.95, demand: 1 });
  assert.deepEqual(normalizeParams({ voltage: 220, cosPhi: 0.9, demand: 0.7 }), { voltage: 220, cosPhi: 0.9, demand: 0.7 });
});

test('a chain adds up the loads of everything behind it', () => {
  const result = analyzeLines({
    nodes: [panel, box, socket('s1', 1200), socket('s2', 800)],
    wires: [wire('a', 'p', 'j'), wire('b', 'j', 's1'), wire('c', 'j', 's2')],
    params: plain,
  });
  assert.equal(result.lines.length, 1);
  const line = result.lines[0];
  assert.equal(line.power, 2000);
  near(line.current, 2000 / 230);
  assert.equal(line.breaker, 10);
  assert.equal(line.minSection, 1.5);
  assert.equal(line.consumers.length, 2);
  assert.equal(line.segments.find((s) => s.wire.id === 'b').powerDown, 1200);
  assert.equal(line.segments.find((s) => s.wire.id === 'a').powerDown, 2000);
  assert.equal(result.unassigned.length, 0);
});

test('every wire leaving the panel is its own line', () => {
  const result = analyzeLines({
    nodes: [panel, socket('s1', 1000), lamp('l1', 100)],
    wires: [wire('a', 'p', 's1'), wire('b', 'p', 'l1')],
    params: plain,
  });
  assert.deepEqual(result.lines.map((l) => l.power), [1000, 100]);
  assert.deepEqual(result.lines.map((l) => l.number), [1, 2]);
  assert.equal(result.lines[0].rcd, true);
  assert.equal(result.lines[1].rcd, false);
  near(result.totals.power, 1100);
});

test('the voltage drop follows the formula and uses the routed length', () => {
  const length = 10;
  const result = analyzeLines({
    nodes: [panel, socket('s1', 2000)],
    wires: [wire('a', 'p', 's1', length)],
    params: plain,
  });
  const rho = 0.0172 * (1 + 0.00393 * 45);
  const expectedVolts = (2 * rho * length * 2000) / (1.5 * 230);
  near(result.lines[0].worst.percent, (expectedVolts / 230) * 100, 1e-9);
  assert.equal(result.lines[0].worst.limit, 5);
});

test('lighting has a stricter limit and a long thin line fails it', () => {
  const result = analyzeLines({
    nodes: [panel, lamp('l1', 1500)],
    wires: [wire('a', 'p', 'l1', 60)],
    params: plain,
  });
  const line = result.lines[0];
  assert.equal(line.worst.limit, 3);
  assert.ok(line.worst.percent > 3);
  assert.equal(line.status, 'bad');
  assert.ok(line.issues.some((i) => i.text.includes('Падіння напруги')));
});

test('a chosen section below the requirement is reported', () => {
  const nodes = [panel, socket('s1', 3500)];
  const weak = analyzeLines({ nodes, wires: [wire('a', 'p', 's1', 3, 1.5)], params: plain });
  assert.equal(weak.lines[0].breaker, 16);
  assert.equal(weak.lines[0].segments[0].ok, false);
  assert.equal(weak.lines[0].status, 'bad');

  const enough = analyzeLines({ nodes, wires: [wire('a', 'p', 's1', 3, 2.5)], params: plain });
  assert.equal(enough.lines[0].segments[0].ok, true);
  assert.equal(enough.lines[0].segments[0].auto, false);
  assert.equal(enough.lines[0].status, 'ok');

  const auto = analyzeLines({ nodes, wires: [wire('a', 'p', 's1', 3)], params: plain });
  assert.equal(auto.lines[0].segments[0].section, 2.5);
  assert.equal(auto.lines[0].segments[0].auto, true);
});

test('a stove line gets a 32 A breaker and at least 6 mm²', () => {
  const result = analyzeLines({
    nodes: [panel, socket('stove', 6000)],
    wires: [wire('a', 'p', 'stove', 6)],
    params: plain,
  });
  const line = result.lines[0];
  assert.equal(line.breaker, 32);
  assert.equal(line.minSection, 6);
});

test('the demand factor and cos φ scale the current', () => {
  const nodes = [panel, socket('s1', 2000)];
  const wires = [wire('a', 'p', 's1')];
  const full = analyzeLines({ nodes, wires, params: plain }).lines[0];
  const half = analyzeLines({ nodes, wires, params: { ...plain, demand: 0.5 } }).lines[0];
  const lagging = analyzeLines({ nodes, wires, params: { ...plain, cosPhi: 0.8 } }).lines[0];
  near(half.current, full.current / 2);
  near(lagging.current, full.current / 0.8);
  assert.equal(half.power, 2000);
  assert.equal(half.calcPower, 1000);
});

test('a line above the largest breaker asks to be split', () => {
  const result = analyzeLines({
    nodes: [panel, socket('big', 20000)],
    wires: [wire('a', 'p', 'big')],
    params: plain,
  });
  assert.equal(result.lines[0].breaker, null);
  assert.equal(result.lines[0].status, 'bad');
  assert.equal(result.totals.threePhase, true);
});

test('wires that do not reach a panel and shared nodes are reported', () => {
  const result = analyzeLines({
    nodes: [panel, box, socket('s1', 500), socket('s2', 500), lamp('lone')],
    wires: [
      wire('a', 'p', 'j'), wire('b', 'j', 's1'), wire('c', 'p', 's1'), // s1 is fed twice
      wire('d', 'lone', 's2'),                                           // not connected to the panel
    ],
    params: plain,
  });
  assert.equal(result.lines.length, 1);
  assert.deepEqual(result.unassigned.map((w) => w.id), ['d']);
  assert.equal(result.warnings.length, 1);
});

test('without a panel there are no lines', () => {
  const result = analyzeLines({
    nodes: [socket('s1', 500), box],
    wires: [wire('a', 'j', 's1')],
    params: plain,
  });
  assert.equal(result.lines.length, 0);
  assert.equal(result.unassigned.length, 1);
});

test('a line without loads is idle', () => {
  const result = analyzeLines({
    nodes: [panel, box],
    wires: [wire('a', 'p', 'j')],
    params: plain,
  });
  assert.equal(result.lines[0].status, 'idle');
  assert.equal(result.lines[0].breaker, null);
});
