// Вимірювання алгоритму розкрою ГКЛ на контрольній сцені: node measure_drywall.mjs
import { readFileSync } from 'node:fs';
import { planDrywall } from '../../../code/js/drywall.js';

const project = JSON.parse(readFileSync(new URL('./demo-project.json', import.meta.url), 'utf8'));
const SHEET = { sw: 1.2, sh: 2.5 };
const RUNS = 50;

// Поверхні формуються так само, як у функції computeDrywallPlan застосунку.
function surfaces(withCeiling) {
  const list = [];
  for (const room of project.rooms) {
    const doors = project.doors.filter((d) => d.room === room.id);
    for (const wall of ['north', 'south', 'east', 'west']) {
      const W = wall === 'north' || wall === 'south' ? room.width : room.length;
      const openings = doors.filter((d) => d.wall === wall).map((d) => {
        const left = d.side === 'right' ? W - d.offset - d.width : d.offset;
        return { x0: left, x1: left + d.width, y0: 0, y1: d.height };
      });
      list.push({ W, H: room.height, openings });
    }
    for (const d of doors.filter((x) => x.reveal > 0)) {
      list.push({ W: d.reveal, H: d.height, openings: [] });
      list.push({ W: d.reveal, H: d.height, openings: [] });
      list.push({ W: d.width, H: d.reveal, openings: [] });
    }
    if (withCeiling) list.push({ W: room.width, H: room.length, openings: [] });
  }
  return list;
}

const cases = [];
for (const orient of ['auto', 'h', 'v', 'econ']) {
  for (const stagger of [true, false]) {
    for (const useLeftovers of [true, false]) {
      cases.push({ orient, stagger, useLeftovers, ceiling: false });
    }
  }
}
cases.push({ orient: 'auto', stagger: true, useLeftovers: true, ceiling: true });

console.log('режим | шахи | залишки | стеля | нових | із залишку | зі шматків | залишок, м2 | час, мс');
for (const c of cases) {
  const input = { ...SHEET, orient: c.orient, stagger: c.stagger, useLeftovers: c.useLeftovers, surfaces: surfaces(c.ceiling) };
  let plan = planDrywall(input);
  for (let i = 0; i < 5; i += 1) planDrywall(input); // прогрів
  const start = performance.now();
  for (let i = 0; i < RUNS; i += 1) plan = planDrywall(input);
  const ms = (performance.now() - start) / RUNS;
  console.log([c.orient, c.stagger, c.useLeftovers, c.ceiling, plan.newSheets, plan.reused, plan.assembled ?? 0,
    Number(plan.leftover).toFixed(2), ms.toFixed(2)].join(' | '));
}
