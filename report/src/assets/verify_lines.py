"""Незалежна перевірка розрахунку ліній застосунку «Кімната 3D».

Скрипт читає файли проєктів (контрольну сцену та шаблони) і з формул роботи
перераховує для кожної лінії від щитка: потужність, струм, автомат, переріз,
довжину та падіння напруги. Код застосунку не використовується. Результати
порівнюються з тим, що вивела вкладка «Розрахунки» (файл example-metrics.json,
який створює make_screenshots.mjs). Запуск: python verify_lines.py
"""
import json
import math
import pathlib
import sys

sys.stdout.reconfigure(encoding="utf-8")

here = pathlib.Path(__file__).parent
repo = here.parents[2]

# ---------- Параметри та таблиці ----------
U, COS, DEMAND = 230.0, 0.95, 1.0
RHO = 0.0172 * (1 + 0.00393 * (65 - 20))                # Ом·мм2/м, мідь, +65 °C
IZ = {1.5: 18, 2.5: 25, 4: 32, 6: 40, 10: 55, 16: 80}  # ПУЕ:2006, табл. 1.3.4, А
GROUPING = 0.8                                          # поправка на групове прокладання
BREAKERS = [6, 10, 16, 20, 25, 32, 40, 50, 63]
POWER = {"socket": 300, "socket2": 600, "socket3": 900, "combo": 300, "wireout": 2000}
LIGHT_POWER = 60
T = 0.03  # виступ елемента над стіною, м


def js_round(v):
    return math.floor(v + 0.5)


def wall_len(room, wall):
    return room["width"] if wall in ("north", "south") else room["length"]


def wall_point(room, wall, along):
    cx, cz, w, l = room["x"], room["z"], room["width"], room["length"]
    if wall == "north":
        return cx - w / 2 + along, cz + l / 2, (0, 1)
    if wall == "south":
        return cx + w / 2 - along, cz - l / 2, (0, -1)
    if wall == "east":
        return cx - w / 2, cz - l / 2 + along, (-1, 0)
    return cx + w / 2, cz + l / 2 - along, (1, 0)


class Project:
    def __init__(self, data):
        self.data = data
        self.rooms = {r["id"]: r for r in data["rooms"]}
        self.elems = {e["id"]: e for e in data["elements"]}
        self.lights = {lt["id"]: lt for lt in data["lights"]}

    def node(self, nid):
        """((x, y, z), поверхня, кімната) вузла проводки."""
        if nid in self.elems:
            e = self.elems[nid]
            r = self.rooms[e["room"]]
            along = wall_len(r, e["wall"]) - e["offset"] if e["side"] == "right" else e["offset"]
            x, z, (nx, nz) = wall_point(r, e["wall"], along)
            return (x - nx * T, r["floor"] + e["elevation"], z - nz * T), ("wall", e["room"], e["wall"]), r
        lt = self.lights[nid]
        r = self.rooms[lt["room"]]
        if lt["mount"] == "wall":
            along = wall_len(r, lt["wall"]) - lt["offset"] if lt["side"] == "right" else lt["offset"]
            x, z, (nx, nz) = wall_point(r, lt["wall"], along)
            return (x - nx * 0.1, r["floor"] + lt["elevation"], z - nz * 0.1), ("wall", lt["room"], lt["wall"]), r
        return ((r["x"] - r["width"] / 2 + lt["x"], r["floor"] + r["height"] - 0.06,
                 r["z"] - r["length"] / 2 + lt["z"]), ("ceiling", lt["room"]), r)

    def length(self, wire):
        P, sp, rp = self.node(wire["from"])
        Q, sq, rq = self.node(wire["to"])
        d = lambda a, b: abs(a - b)
        if not wire.get("ceiling") and sp[0] == "wall" and sp == sq:
            return d(Q[0], P[0]) + d(Q[2], P[2]) + d(Q[1], P[1])  # маршрут «Г»
        cy = min(rp["floor"] + rp["height"], rq["floor"] + rq["height"]) - 0.02
        pts = [P]
        if d(P[1], cy) > 1e-4:
            pts.append((P[0], cy, P[2]))
        if d(P[0], Q[0]) > 1e-4 and d(P[2], Q[2]) > 1e-4:
            pts.append((Q[0], cy, P[2]))
        if d(Q[1], cy) > 1e-4:
            pts.append((Q[0], cy, Q[2]))
        pts.append(Q)
        return sum(math.dist(pts[i], pts[i + 1]) for i in range(len(pts) - 1))

    def power(self, nid):
        if nid in self.lights:
            lt = self.lights[nid]
            return lt["power"] if "power" in lt else LIGHT_POWER
        e = self.elems[nid]
        if e["type"] not in POWER:
            return 0
        return e["power"] if "power" in e else POWER[e["type"]]

    def is_light(self, nid):
        return nid in self.lights


def breaker_for(current):
    return next((b for b in BREAKERS if b >= current), None)


def section_for(breaker):
    if breaker is None:
        return None
    s = next((x for x in sorted(IZ) if IZ[x] * GROUPING + 1e-9 >= breaker), None)
    if s is None:
        return None
    s = max(s, 1.5)
    return max(s, 6) if breaker >= 32 else s


def lines(project):
    wires = [w for w in project.data["wires"] if w.get("cable", "power") == "power"]
    adj = {}
    for i, w in enumerate(wires):
        adj.setdefault(w["from"], []).append((i, w["to"]))
        adj.setdefault(w["to"], []).append((i, w["from"]))
    panels = [e["id"] for e in project.data["elements"] if e["type"] == "panel"]
    used, claimed, result = set(), set(panels), []
    for panel in panels:
        for wi, first in adj.get(panel, []):
            if wi in used:
                continue
            used.add(wi)
            if first in claimed:
                continue
            claimed.add(first)
            # дерево лінії: вузол -> (батько, провід)
            tree = {first: (panel, wi)}
            order = [first]
            for node in order:
                for wj, nxt in adj.get(node, []):
                    if wj in used:
                        continue
                    used.add(wj)
                    if nxt in claimed:
                        continue
                    claimed.add(nxt)
                    tree[nxt] = (node, wj)
                    order.append(nxt)
            result.append((panel, first, tree, order, wires))
    return result


def analyse(project):
    rows = []
    for panel, first, tree, order, wires in lines(project):
        sub = {n: project.power(n) for n in order}
        for n in reversed(order):  # потужність усього, що живиться через вузол
            parent = tree[n][0]
            if parent in sub:
                sub[parent] += sub[n]
        total = sub[first]
        calc = total * DEMAND
        current = calc / (U * COS)
        breaker = breaker_for(current) if total > 0 else None
        minimum = section_for(breaker)
        length = sum(project.length(wires[tree[n][1]]) for n in order)
        drop = {}
        for n in order:
            parent, wi = tree[n]
            section = wires[wi].get("section") or minimum
            seg = 2 * RHO * project.length(wires[wi]) * sub[n] * DEMAND / (section * U) if section else 0
            drop[n] = drop.get(parent, 0) + seg
        worst = None
        for n in order:
            if project.power(n) > 0 and minimum:
                limit = 3 if project.is_light(n) else 5
                pct = drop[n] / U * 100
                if worst is None or pct / limit > worst[0] / worst[1]:
                    worst = (pct, limit)
        has_other = any(project.power(n) > 0 and not project.is_light(n) for n in order)
        rows.append({"power": js_round(calc), "current": current, "breaker": breaker, "section": minimum,
                     "length": length, "drop": worst, "rcd": has_other})
    return rows


def compare(name, project, app_rows):
    mine = analyse(project)
    ok = len(mine) == len(app_rows)
    print(f"== {name}: ліній {len(mine)} (застосунок: {len(app_rows)})")
    for i, (m, a) in enumerate(zip(mine, app_rows), 1):
        app_drop = a[8].split(" / ")[0] if a[8] != "—" else None
        checks = [
            ("P", f"{m['power']}", a[2]),
            ("I", f"{m['current']:.1f}", a[3]),
            ("автомат", f"{m['breaker']}" if m["breaker"] else "—", a[4]),
            ("ПЗВ", "30 мА" if m["rcd"] else "—", a[5]),
            ("переріз", f"{m['section']}" if m["section"] else "—", a[6].split("задано")[0].strip()),
            ("L", f"{m['length']:.2f}", a[7]),
            ("ΔU", f"{m['drop'][0]:.2f}" if m["drop"] else None, app_drop),
        ]
        bad = [(k, x, y) for k, x, y in checks if x != y]
        ok = ok and not bad
        print(f"  лінія {i}: " + ("збіг" if not bad else "РОЗБІЖНІСТЬ " + str(bad)) +
              f" | {m['power']} Вт, {m['current']:.1f} А, {m['breaker']} А, {m['section']} мм2, "
              f"{m['length']:.2f} м, ΔU {m['drop'][0]:.2f} %" if m["drop"] else "")
    return ok


if __name__ == "__main__":
    metrics = {m["name"]: m for m in json.loads((here / "example-metrics.json").read_text(encoding="utf-8"))}
    files = {"demo-project": here / "demo-project.json"}
    for name in ["Однокімнатна квартира", "Двокімнатна квартира", "Офіс", "Гараж і майстерня"]:
        files[name] = repo / "examples" / f"{name}.json"
    everything = True
    for name, path in files.items():
        data = json.loads(path.read_text(encoding="utf-8"))
        skipped = [w for w in data["wires"] if w.get("cable", "power") == "power" and w.get("points")]
        if skipped:
            print(f"!! {name}: {len(skipped)} провід(ів) з контрольними точками; цей скрипт їх не підтримує")
            everything = False
            continue
        everything &= compare(name, Project(data), metrics[name]["lineRows"])
    print("Усі лінії збіглися" if everything else "Є розбіжності або пропущені проєкти")
