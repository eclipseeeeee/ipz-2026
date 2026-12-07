// Group lines leaving the panel: load, current, breaker, cable section and voltage drop.
// Pure logic — no DOM, no Three.js. The caller describes the power wiring as a graph
// (nodes and wires with their routed lengths); every wire that leaves a panel opens a line.

// Cross-sections of copper cable, mm².
export const SECTIONS = [1.5, 2.5, 4, 6, 10, 16];

// Allowed continuous current, A: copper conductors, PVC insulation, one two-core cable
// in a tube (ПУЕ:2006, table 1.3.4; air +25 °C, conductor +65 °C).
export const AMPACITY = { 1.5: 18, 2.5: 25, 4: 32, 6: 40, 10: 55, 16: 80 };

// The table is given for one circuit in a tube. Hidden wiring usually runs several circuits
// side by side, so the allowed current is reduced by this factor (an engineering assumption,
// not a norm); with it 1.5 mm² pairs with a 10 A breaker and 2.5 mm² with 16–20 A.
export const GROUPING = 0.8;
export const allowedCurrent = (section) => AMPACITY[section] * GROUPING;

// Rated currents of circuit breakers, A.
export const BREAKERS = [6, 10, 16, 20, 25, 32, 40, 50, 63];

// ДБН В.2.5-23:2025: group lines are copper from 1.5 mm² (table 8.1); a single-phase
// stove line is copper from 6 mm² (clause 7.23), and its socket is rated 32 A (7.66).
export const MIN_SECTION = 1.5;
export const STOVE_BREAKER = 32;
export const STOVE_SECTION = 6;

// ДБН В.2.5-23:2025, clause 5.11: voltage loss up to 3 % for lighting and 5 % for the rest.
export const DROP_LIMIT = { light: 3, other: 5 };

// ДБН В.2.5-23:2025, clause 6.1.11: an input above 10 kW must be three-phase.
export const SINGLE_PHASE_LIMIT_W = 10000;

export const DEFAULT_PARAMS = { voltage: 230, cosPhi: 0.95, demand: 1 };

// Copper resistivity at 20 °C, Ω·mm²/m, brought to the conductor temperature of the table.
const RHO = 0.0172 * (1 + 0.00393 * (65 - 20));

export function normalizeParams(params = {}) {
  const voltage = Number(params.voltage);
  const cosPhi = Number(params.cosPhi);
  const demand = Number(params.demand);
  return {
    voltage: voltage > 0 ? voltage : DEFAULT_PARAMS.voltage,
    cosPhi: cosPhi > 0 && cosPhi <= 1 ? cosPhi : DEFAULT_PARAMS.cosPhi,
    demand: demand > 0 && demand <= 1 ? demand : DEFAULT_PARAMS.demand,
  };
}

export const breakerFor = (current) => BREAKERS.find((rating) => rating >= current) ?? null;

// The smallest cross-section whose allowed current covers the breaker, with the code minimums.
export function sectionFor(breaker) {
  if (breaker == null) return null;
  let section = SECTIONS.find((s) => allowedCurrent(s) + 1e-9 >= breaker);
  if (section === undefined) return null;
  section = Math.max(section, MIN_SECTION);
  if (breaker >= STOVE_BREAKER) section = Math.max(section, STOVE_SECTION);
  return section;
}

const ownPower = (node) => (node.kind === 'consumer' ? Math.max(0, Number(node.power) || 0) : 0);

// nodes: [{ id, label, kind: 'panel' | 'consumer' | 'passive', power, light }]
// wires: [{ id, from, to, length, section }]  (power wires only; section null = automatic)
export function analyzeLines({ nodes, wires, params }) {
  const p = normalizeParams(params);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const adjacency = new Map(nodes.map((n) => [n.id, []]));
  const usable = wires.filter((w) => byId.has(w.from) && byId.has(w.to) && w.from !== w.to);
  usable.forEach((w) => {
    adjacency.get(w.from).push({ wire: w, other: w.to });
    adjacency.get(w.to).push({ wire: w, other: w.from });
  });

  const used = new Set(); // wires that belong to a line or were reported
  const claimed = new Set(nodes.filter((n) => n.kind === 'panel').map((n) => n.id));
  const warnings = [];
  const lines = [];

  for (const panel of nodes.filter((n) => n.kind === 'panel')) {
    for (const { wire, other } of adjacency.get(panel.id)) {
      if (used.has(wire.id)) continue;
      used.add(wire.id);
      const first = byId.get(other);
      if (claimed.has(other)) {
        warnings.push(first.kind === 'panel'
          ? `Провід між щитками «${panel.label}» і «${first.label}» не належить жодній лінії.`
          : `«${first.label}» живиться більше ніж від однієї лінії; зайвий провід не враховано.`);
        continue;
      }

      // Walk the branch: every node is reached once, so the line is a tree.
      claimed.add(other);
      const root = { node: first, wire, up: null, children: [] };
      const order = [root];
      for (let i = 0; i < order.length; i += 1) {
        const entry = order[i];
        for (const { wire: w, other: next } of adjacency.get(entry.node.id)) {
          if (used.has(w.id)) continue;
          used.add(w.id);
          if (claimed.has(next)) {
            warnings.push(`«${byId.get(next).label}» входить у замкнений контур або в кілька ліній; зайвий провід не враховано.`);
            continue;
          }
          claimed.add(next);
          const child = { node: byId.get(next), wire: w, up: entry, children: [] };
          entry.children.push(child);
          order.push(child);
        }
      }
      lines.push(buildLine(panel, order, p));
    }
  }

  lines.forEach((line, i) => { line.number = i + 1; });
  const unassigned = usable.filter((w) => !used.has(w.id));
  const power = lines.reduce((sum, l) => sum + l.power, 0);
  const calcPower = lines.reduce((sum, l) => sum + l.calcPower, 0);
  return {
    params: p,
    lines,
    unassigned,
    warnings,
    totals: {
      power,
      calcPower,
      current: calcPower / (p.voltage * p.cosPhi),
      threePhase: calcPower > SINGLE_PHASE_LIMIT_W,
    },
  };
}

function buildLine(panel, order, p) {
  for (let i = order.length - 1; i >= 0; i -= 1) {
    const entry = order[i];
    entry.sub = ownPower(entry.node) + entry.children.reduce((sum, c) => sum + c.sub, 0);
  }
  const root = order[0];
  const consumers = order.filter((e) => ownPower(e.node) > 0);
  const power = root.sub;
  const calcPower = power * p.demand;
  const current = calcPower / (p.voltage * p.cosPhi);
  const breaker = power > 0 ? breakerFor(current) : null;
  const minSection = sectionFor(breaker);
  const issues = [];

  if (!consumers.length) issues.push({ level: 'info', text: 'У лінії немає споживачів із заданою потужністю.' });
  if (power > 0 && breaker == null) {
    issues.push({ level: 'bad', text: `Струм ${current.toFixed(1)} А перевищує найбільший автомат (${BREAKERS[BREAKERS.length - 1]} А): розділіть лінію.` });
  }

  const segments = order.map((entry) => {
    const powerDown = entry.sub * p.demand;
    const chosen = entry.wire.section > 0 ? Number(entry.wire.section) : null;
    const section = chosen ?? minSection;
    const length = Number(entry.wire.length) || 0;
    const drop = section ? (2 * RHO * length * powerDown) / (section * p.voltage) : null;
    entry.drop = (entry.up?.drop ?? 0) + (drop ?? 0);
    return {
      wire: entry.wire,
      from: entry.up ? entry.up.node.label : panel.label,
      to: entry.node.label,
      length,
      powerDown,
      current: powerDown / (p.voltage * p.cosPhi),
      section,
      auto: chosen == null,
      ok: chosen == null || (minSection != null && chosen >= minSection),
      drop,
    };
  });

  const weak = segments.filter((s) => !s.ok);
  if (weak.length) {
    issues.push({
      level: 'bad',
      text: `Переріз менший за потрібний (${minSection} мм² для автомата ${breaker} А): ${weak.map((s) => `${s.from} → ${s.to}`).join('; ')}.`,
    });
  }

  let worst = null;
  if (minSection != null) {
    consumers.forEach((entry) => {
      const limit = entry.node.light ? DROP_LIMIT.light : DROP_LIMIT.other;
      const percent = (entry.drop / p.voltage) * 100;
      if (!worst || percent / limit > worst.percent / worst.limit) {
        worst = { label: entry.node.label, percent, limit };
      }
    });
    if (worst && worst.percent > worst.limit) {
      issues.push({
        level: 'bad',
        text: `Падіння напруги до «${worst.label}» ${worst.percent.toFixed(2)} % перевищує ${worst.limit} %: збільште переріз або скоротіть лінію.`,
      });
    }
  }

  return {
    panel,
    title: `${panel.label} → ${root.node.label}`,
    consumers: consumers.map((e) => ({ label: e.node.label, power: ownPower(e.node), light: !!e.node.light })),
    power,
    calcPower,
    current,
    breaker,
    rcd: consumers.some((e) => !e.node.light),
    minSection,
    length: segments.reduce((sum, s) => sum + s.length, 0),
    segments,
    worst,
    issues,
    status: issues.some((i) => i.level === 'bad') ? 'bad' : power > 0 ? 'ok' : 'idle',
  };
}
