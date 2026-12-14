import { allocate, type Block } from "./blocks.js";
import { csvCell, type DayRow } from "./report.js";
import type { State } from "./state.js";
import { tasksOf, taskSwitches, summary } from "./tasks.js";
import { dayKey, duration } from "./time.js";

// Split before overlap accounting. Applying the same percentage to a whole block
// would undercredit a task that ran alone before a second session joined.
function taskPieces(state: State, tasks: ReturnType<typeof tasksOf>) {
  const timelines = taskSwitches(tasks, state.events);
  const overrides = new Map<string, string>();
  for (const event of state.events) {
    if (event.type === "task" && event.action === "assign") {
      if (event.clear) overrides.delete(event.block);
      else overrides.set(event.block, event.id);
    }
  }
  const pieces: Block[] = [];
  const sources = new Map<string, { block: string; task: string }>();
  for (const block of state.blocks) {
    const override = tasks.get(overrides.get(block.id) ?? "");
    const changes = block.session ? timelines.get(block.project)?.get(block.session) : undefined;
    let start = block.start;
    let task = "unassigned";
    function emit(end: number) {
      if (end <= start) return;
      const id = String(pieces.length);
      pieces.push({ ...block, id, start, end });
      sources.set(id, { block: block.id, task });
      start = end;
    }
    if (override?.project === block.project) {
      task = override.id;
      emit(block.end);
      continue;
    }
    for (const change of changes ?? []) {
      if (change.at >= block.end) break;
      emit(change.at);
      task = change.task ?? "unassigned";
    }
    emit(block.end);
  }
  return { pieces, sources };
}

// Largest remainders preserve the rounded daily project total, even for
// ten-minute steps where independently displayed decimal hours would drift.
function distribute(units: number, weights: number[]) {
  const total = weights.reduce((sum, w) => sum + w, 0);
  if (!total) return weights.map(() => 0);
  const quotas = weights.map((w) => (units * w) / total);
  const counts = quotas.map(Math.floor);
  const left = units - counts.reduce((sum, n) => sum + n, 0);
  const remainder = (i: number) => quotas[i] - counts[i];
  const order = weights.map((_, i) => i).sort((a, b) => remainder(b) - remainder(a));
  for (const i of order.slice(0, left)) counts[i]++;
  return counts;
}

export function taskAllocations(state: State) {
  const tasks = tasksOf(state);
  const { pieces, sources } = taskPieces(state, tasks);
  return allocate(pieces).map((a) => {
    const source = sources.get(a.blockId)!;
    return { ...a, blockId: source.block, task: source.task };
  });
}

export function taskReport(
  state: State,
  days: DayRow[],
  from: string,
  to: string,
  allocations = taskAllocations(state),
) {
  const tasks = tasksOf(state);

  const groups = new Map<string, Map<string, { ms: number; blocks: Set<string> }>>();
  for (const a of allocations) {
    if (a.day < from || a.day > to) continue;

    const key = a.day + "\0" + a.project;
    const group = groups.get(key) ?? new Map<string, { ms: number; blocks: Set<string> }>();
    const entry = group.get(a.task) ?? { ms: 0, blocks: new Set<string>() };
    entry.ms += a.ms;
    entry.blocks.add(a.blockId);
    group.set(a.task, entry);
    groups.set(key, group);
  }
  const totals = new Map<
    string,
    { project: string; id: string; ms: number; hundredths: number; days: number }
  >();
  const included = new Set<string>();
  const daily = days.flatMap(({ date, project, hours }) => {
    const entries = [...groups.get(date + "\0" + project)!];
    const steps = distribute(
      Math.round((hours * 60) / state.settings.roundMinutes),
      entries.map(([, e]) => e.ms),
    );
    const cents = distribute(Math.round(hours * 100), steps);
    return entries.map(([id, e], i) => {
      const key = project + "\0" + id;
      const total = totals.get(key) ?? { project, id, ms: 0, hundredths: 0, days: 0 };
      for (const block of e.blocks) included.add(block);
      total.ms += e.ms;
      total.hundredths += cents[i];
      total.days++;
      totals.set(key, total);
      return {
        date,
        project,
        id,
        hours: cents[i] / 100,
        exact: duration(e.ms),
        blocks: [...e.blocks].join(", "),
      };
    });
  });
  const rows = [...totals.values()].map(({ project, id, ms, hundredths, days }) => {
    const task = tasks.get(id);
    const info = task
      ? summary(task)
      : { id, project, title: "Unassigned", ref: "", description: "", status: "" };
    return { ...info, hours: hundredths / 100, exact: duration(ms), days };
  });
  const notes = rows.flatMap(
    ({ id }) =>
      tasks.get(id)?.history.flatMap((e) => {
        if (e.action !== "note") return [];
        const date = dayKey(Date.parse(e.ts));
        return date >= from && date <= to
          ? [{ date, id, kind: e.kind, text: e.text, ref: e.ref ?? "" }]
          : [];
      }) ?? [],
  );
  const outcomes = new Set(notes.filter((n) => n.kind === "outcome").map((n) => n.id));
  const review = rows.flatMap(({ project, id, description }) => {
    const issues =
      id === "unassigned"
        ? ["unassigned"]
        : [
            ...(!description ? ["missing-description"] : []),
            ...(!outcomes.has(id) ? ["missing-outcome"] : []),
          ];
    return issues.map((issue) => ({ project, id, issue }));
  });
  // Older notes describe an entire block. Keep them separate so a switch
  // inside the block cannot silently attach a note to the wrong task.
  const byId = new Map(state.blocks.map((b) => [b.id, b]));
  const blocks = state.allocations
    .filter((a) => a.day >= from && a.day <= to && included.has(a.blockId))
    .map((a) => {
      const b = byId.get(a.blockId)!;
      return {
        date: a.day,
        exact: duration(a.ms),
        id: b.id,
        project: b.project,
        manual: b.manual,
        notes: b.notes,
        refs: b.refs,
      };
    });
  const links = rows.flatMap(
    ({ id }) =>
      tasks
        .get(id)
        ?.history.flatMap((e) => (e.action === "link" ? [{ id, kind: e.kind, ref: e.ref }] : [])) ??
      [],
  );
  return { rows, daily, blocks, notes, links, review };
}

export function taskCsv(rows: ReturnType<typeof taskReport>["rows"]) {
  const lines = ["project,id,title,ref,description,status,hours,exact,days"];
  for (const r of rows)
    lines.push(
      [
        r.project,
        r.id,
        r.title,
        r.ref,
        r.description,
        r.status,
        r.hours.toFixed(2),
        r.exact,
        String(r.days),
      ]
        .map(csvCell)
        .join(","),
    );
  return lines.join("\n");
}
