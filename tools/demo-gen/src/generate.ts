import { rng, rel, slug, type Rng } from "./util.ts";
import { FORMAT, KIND_EXCHANGE, KIND_MAINTAINS, KIND_USES, type Branch, type Link, type Node, type Pack, type User, type Landscape } from "./types.ts";
import type { DeptSpec, KeyTask, ProcessType, Spec, TaskT } from "./spec.ts";

type TaskX = (TaskT | KeyTask) & { steps?: string; text?: string };

/** Deterministisch: zelfde spec (incl. seed) geeft byte-voor-byte hetzelfde pakket. */
export function generate(spec: Spec): Pack {
  const r = rng(spec.seed);
  const types = new Map(spec.processTypes.map((t) => [t.id, t]));
  const users = makeUsers(spec, r);
  const agents = spec.agents.map((a) => ({ ...a }));
  const nodes: Node[] = [];
  const branches: Branch[] = [];
  const parallel: Pack["flow"]["parallel"] = [];
  const dependencies: Pack["flow"]["dependencies"] = [];
  const systemUse: { task: string; system: string }[] = [];
  const dataUse: { process: string; object: string; action: "create" | "update" }[] = [];
  const procKeys: string[] = [];
  const procKeysByDept = new Map<string, string[]>();
  const taken = new Set<string>();

  for (const d of spec.departments) {
    nodes.push({ key: `afd.${d.key}`, parent: null, level: "afdeling", title: d.name, text: `${d.name}: werkwijzen en afspraken van de afdeling.`, department: d.key });
    const mgrs = users.filter((u) => u.department === d.key && u.role === "manager");
    const staff = users.filter((u) => u.department === d.key);
    const keys = (spec.keyProcesses ?? []).filter((k) => k.dept === d.key);
    const emit = (name: string, tasks: TaskX[], text: string, owner: string, isGap = false) => {
      const pkey = unique(`${d.key}.${slug(name)}`, taken);
      procKeys.push(pkey);
      (procKeysByDept.get(d.key) ?? procKeysByDept.set(d.key, []).get(d.key)!).push(pkey);
      nodes.push({
        key: pkey, parent: `afd.${d.key}`, level: "proces", title: name, department: d.key, text,
        owner, visibility: d.confidential ? "restricted" : "tenant",
        ...(isGap ? {} : reviewDates(d, spec, r)),
      });
      if (isGap) return; // bewust leeg: rood, geen taken
      const tkeys: string[] = [];
      tasks.forEach((tt, i) => {
        const tkey = `${pkey}.t${i + 1}`;
        tkeys.push(tkey);
        nodes.push({
          key: tkey, parent: pkey, level: "taak", title: tt.t, department: d.key,
          text: tt.text ?? (tt.steps ? `${tt.t}: ${tt.steps.split("|").map((x) => x.trim()).join("; ")}.` : `${tt.t} (${name}).`), flow_kind: tt.decision ? "decision" : "task", lane: tt.side ? "side" : "main",
          performer: r.chance(0.06) && agents.length ? r.pick(agents).key : r.pick(staff).key,
        });
        if (tt.uses && d.systems?.length && spec.landscape && r.chance(spec.landscape.usePerDept)) systemUse.push({ task: tkey, system: r.pick(d.systems) });
        const own = tt.steps?.split("|").map((x) => x.trim()).filter(Boolean);
        const n = own?.length ?? 2 + r.int(4);
        for (let s = 0; s < n; s++) {
          nodes.push({
            key: `${tkey}.s${s + 1}`, parent: tkey, level: "stap", department: d.key,
            title: own ? own[s] : r.pick(spec.stepPhrases).replace("{t}", tt.t.toLowerCase()), text: "",
          });
        }
      });
      tasks.forEach((tt, i) => {
        if (tt.parallel && i > 0) parallel.push({ node: tkeys[i], with: tkeys[i - 1] });
        for (const a of tt.after ?? []) dependencies.push({ node: tkeys[i], after: tkeys[a] });
        if (tt.decision) {
          const nextSide = tasks[i + 1]?.side ? tkeys[i + 1] : null;
          branches.push({ node: tkeys[i], label: "Ja", kind: "next" });
          branches.push(nextSide
            ? { node: tkeys[i], label: "Nee", kind: "node", target: nextSide }
            : { node: tkeys[i], label: "Nee", kind: "end", end_label: "Afgewezen" });
        }
      });
      for (const [object, action] of d.objects ?? []) if (r.chance(0.5)) dataUse.push({ process: procKeys[procKeys.length - 1], object, action });
    };
    for (const k of keys) emit(k.name, k.tasks, k.text, k.owner ?? mgrs[0].key);
    const plan = planProcesses(d, spec, types, r, new Set(keys.map((k) => k.name)));
    for (const [name, type] of plan) {
      const isGap = spec.gap?.dept === d.key && spec.gap.name === name;
      emit(name, type.tasks, isGap ? "" : `${name}: hoe ${d.name.toLowerCase()} dit werk uitvoert, wie waarover beslist en welke afspraken gelden.`, isGap ? mgrs[0].key : r.pick(mgrs).key, isGap);
    }
  }

  const refItems = spec.reference.items.map((i) => ({ key: i.key, cabinet: i.cabinet, name: i.name, owner: r.pick(users.filter((u) => u.department === i.ownerDept && u.role === "manager")).key, ...(i.text ? { text: i.text } : {}) }));
  const links = makeLinks(spec, r, procKeysByDept);
  if (spec.landscape) links.push(...landscapeLinks(spec, systemUse, dataUse));

  const landscape = spec.landscape ? makeLandscape(spec) : undefined;
  return {
    pack: spec.pack, version: spec.version, format: FORMAT, seed: spec.seed,
    company: { ...spec.company, fictional: true },
    link_kinds: spec.linkKinds, targets: spec.targets,
    org: { departments: spec.departments.map((d) => ({ key: d.key, name: d.name })), users, agents },
    library: { nodes },
    flow: { branches, parallel, dependencies },
    reference: { cabinets: [...spec.reference.cabinets.map((c) => ({ key: c.key, name: c.name, confidential: !!c.confidential })), ...(spec.landscape ? [{ key: spec.landscape.cabinet.key, name: spec.landscape.cabinet.name, confidential: false, category: "architecture" }] : [])], items: refItems },
    links,
    ...(landscape ? { landscape } : {}),
    activity: spec.activity ?? {}, demo_hooks: spec.hooks ?? {},
  };
}

const unique = (k: string, taken: Set<string>) => { let x = k, n = 2; while (taken.has(x)) x = `${k}-${n++}`; taken.add(x); return x; };

function planProcesses(d: DeptSpec, spec: Spec, types: Map<string, ProcessType>, r: Rng, reserved: Set<string>): [string, ProcessType][] {
  const out: [string, ProcessType][] = [];
  const seen = new Set<string>(reserved);
  const get = (id: string) => { const t = types.get(id); if (!t) throw new Error(`onbekend proces-type ${id}`); return t; };
  for (const [name, id] of d.processes) { out.push([name, get(id)]); seen.add(name); }
  const all = spec.processTypes;
  const max = all.length * d.subjects.length;
  if (d.fill > max - out.length) throw new Error(`${d.key}: fill ${d.fill} past niet (max ${max - out.length}); voeg onderwerpen of types toe`);
  while (out.length < d.processes.length + d.fill) {
    const t = r.pick(all), s = r.pick(d.subjects), name = `${t.label} ${s}`;
    if (!seen.has(name)) { seen.add(name); out.push([name, t]); }
  }
  return out;
}

function reviewDates(d: DeptSpec, spec: Spec, r: Rng) {
  const t = spec.targets;
  const w = d.weak ? 0.25 : 0; // zwakke afdeling schuift groen naar oranje/rood
  const x = r.next();
  const red = t.red + w * 0.4, orange = t.orange + w * 0.6;
  const pub = rel(-(30 + r.int(300)));
  if (x < red) return { published_at: pub, review_due: rel(-(5 + r.int(60))) };
  if (x < red + orange) return { published_at: pub, review_due: rel(1 + r.int(14)) };
  return { published_at: pub, review_due: rel(30 + r.int(300)) };
}

function makeUsers(spec: Spec, r: Rng): User[] {
  const users: User[] = [];
  const mails = new Set<string>();
  const add = (key: string, name: string, department: string, role: User["role"], persona?: string) => {
    const [f, ...l] = name.split(" ");
    let e = `${slug(f)}.${slug(l.join(" "))}`, n = 2, mail = `${e}@demo.invalid`;
    while (mails.has(mail)) mail = `${e}${n++}@demo.invalid`;
    mails.add(mail);
    users.push({ key, name, email: mail, department, role, ...(persona ? { persona } : {}) });
  };
  for (const p of spec.personas) add(p.key, p.name, p.dept, p.role, p.persona);
  const names = new Set(users.map((u) => u.name));
  for (const d of spec.departments) {
    let have = users.filter((u) => u.department === d.key).length, i = 0;
    while (have < d.people) {
      const name = `${r.pick(spec.firstNames)} ${r.pick(spec.lastNames)}`;
      if (names.has(name)) continue;
      names.add(name);
      add(`u.${d.key}.${++i}`, name, d.key, have < 2 ? "manager" : "employee");
      have++;
    }
    if (!users.some((u) => u.department === d.key && u.role === "manager")) throw new Error(`${d.key} heeft geen manager`);
  }
  return users;
}

function makeLinks(spec: Spec, r: Rng, byDept: Map<string, string[]>): Link[] {
  const out: Link[] = [], seen = new Set<string>();
  for (const rule of spec.linkRules) {
    const from = byDept.get(rule.from.dept) ?? [];
    const to = "dept" in rule.to ? byDept.get(rule.to.dept) ?? [] : spec.reference.items.filter((i) => i.cabinet === (rule.to as { cabinet: string }).cabinet).map((i) => i.key);
    let made = 0, tries = 0;
    while (made < rule.count && from.length && to.length && tries++ < rule.count * 20) {
      const a = r.pick(from), b = r.pick(to), id = `${a}|${b}|${rule.kind}`;
      if (a === b || seen.has(id)) continue;
      seen.add(id); out.push({ from: a, to: b, kind: rule.kind }); made++;
    }
  }
  return out;
}

function makeLandscape(spec: Spec): Landscape {
  const l = spec.landscape!;
  return {
    cabinet: { ...l.cabinet, category: "architecture" },
    systems: l.systems.map(([key, name, catalog_name, vendor, layer, status, hosting, owner, role, eu]) => ({
      key, name, catalog_name, vendor, layer, role, hosting, eu, status, owner, ...(key === "nordstyr" ? { is_nordstyr: true } : {}),
    })),
    data_objects: l.objects.map(([key, name, owner, source_system, description]) => ({ key, name, description, source_system, owner })),
  };
}

function landscapeLinks(spec: Spec, systemUse: { task: string; system: string }[], dataUse: { process: string; object: string; action: "create" | "update" }[]): Link[] {
  const l = spec.landscape!;
  return [
    ...l.interfaces.map(([from, to, direction, objects, frequency, technique, middleware]): Link => ({
      from, to, kind: KIND_EXCHANGE, attributes: { direction, data_objects: objects, frequency, technique, ...(middleware ? { middleware } : {}) },
    })),
    ...systemUse.map((u): Link => ({ from: u.task, to: u.system, kind: KIND_USES })),
    ...dataUse.map((d): Link => ({ from: d.process, to: d.object, kind: KIND_MAINTAINS, attributes: { action: d.action } })),
  ];
}
