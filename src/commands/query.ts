import type { AxiCliCommand } from "axi-sdk-js";
import { parseCommand } from "../args.js";
import { blockForNote, projectName } from "../blocks.js";
import { customerFor, reportingScope } from "../customers.js";
import { validation } from "../errors.js";
import { normalizeMonth, periodFlags, range } from "../period.js";
import { buildReport } from "../report.js";
import { loadState, type Deps } from "../state.js";
import { taskReport } from "../task-report.js";
import { tasksOf } from "../tasks.js";
import { addDays, dayKey, localMidnight } from "../time.js";

const scope =
  "[--last-month | --month [YYYY-MM] | --day <day> | --from <day> --to <day>] [--customer <id>] [--project <name>]";
export const REVIEW_HELP = `usage: hours-axi review ${scope}
Defaults to this week. Check unassigned time, missing outcomes and descriptions, similar tasks, sessions of four hours or more, customer overlaps, unmatched notes and lost corrections. Corrections without project context appear only in unfiltered reviews. No changes are made.
`;
export const SEARCH_HELP = `usage: hours-axi search "<text>" ${scope}
Defaults to this week. Find matching tasks, internal notes, links and historical blocks. Results are private.
`;

export function queryCommand(deps: Deps, action: "search" | "review"): AxiCliCommand<undefined> {
  return (args) => {
    const { positionals, flags } = parseCommand(action, normalizeMonth(args), {
      ...periodFlags,
      customer: { type: "string" },
      project: { type: "string" },
    });
    const query = positionals.join(" ").trim().toLowerCase();
    if (action === "search" ? !query : positionals.length)
      validation(
        "expected a search term for search and no arguments for review",
        `Run \`hours-axi ${action} --help\``,
      );
    const [from, to] = range(flags, deps.now());
    const raw = loadState(deps);
    const customer = flags.customer as string | undefined;
    const { state, selected, config } = reportingScope(raw, customer);
    const project =
      flags.project === undefined ? undefined : projectName(state.settings, String(flags.project));
    const includes = (p: string) =>
      (project === undefined || p === project) && (!config || config.projects.includes(p));
    const report = buildReport(state, from, to, project);
    const result = taskReport(state, report.rows, from, to, selected);
    const scope = {
      range: { from, to },
      ...(customer ? { customer } : {}),
      ...(project ? { project } : {}),
    };
    const tasks = tasksOf(raw);
    const start = localMidnight(from),
      end = localMidnight(addDays(to, 1));
    const inPeriod = (ts: string) => Date.parse(ts) >= start && Date.parse(ts) < end;
    if (action === "search") {
      const hits: { date: string; project: string; id: string; kind: string; text: string }[] = [];
      function hit(date: string, project: string, id: string, kind: string, text: string) {
        if (text.toLowerCase().includes(query)) hits.push({ date, project, id, kind, text });
      }
      for (const b of result.blocks)
        hit(b.date, b.project, b.id, "block", [...b.notes, ...b.refs].join(" "));
      const seen = new Set<string>();
      for (const d of result.daily) {
        const t = tasks.get(d.id);
        if (!t || seen.has(t.id)) continue;
        seen.add(t.id);
        hit(
          d.date,
          t.project,
          t.id,
          "task",
          [t.title, t.description, t.category, t.ref].join(" ").trim(),
        );
        for (const e of t.history)
          if (e.action === "link") hit(d.date, t.project, t.id, e.kind, e.ref);
      }
      for (const task of tasks.values()) {
        if (!includes(task.project)) continue;
        for (const e of task.history) {
          if (!inPeriod(e.ts)) continue;
          const date = dayKey(Date.parse(e.ts));
          if (e.action === "note")
            hit(date, task.project, task.id, e.kind, [e.text, e.ref].join(" ").trim());
          if (!seen.has(task.id) && e.action === "start")
            hit(
              date,
              task.project,
              task.id,
              "task",
              [task.title, task.description, task.category, task.ref].join(" ").trim(),
            );
          if (!seen.has(task.id) && e.action === "link")
            hit(date, task.project, task.id, e.kind, e.ref);
        }
      }
      return {
        ...scope,
        hits: hits.length ? hits.sort((a, b) => a.date.localeCompare(b.date)) : "0 matches",
      };
    }
    const issues = result.review
      .filter((r) => r.id !== "unassigned")
      .map((r) => ({
        ...r,
        date: result.daily.find((d) => d.id === r.id && d.project === r.project)!.date,
      }));
    for (const d of result.daily)
      if (d.id === "unassigned")
        issues.push({ date: d.date, project: d.project, id: d.blocks, issue: "unassigned" });
    const titles = new Set<string>();
    for (const r of result.rows) {
      if (r.id === "unassigned") continue;
      const title = r.title.toLowerCase().trim();
      const key = r.project + "\0" + title;
      const date = result.daily.find((d) => d.id === r.id)!.date;
      const flag = (issue: string) => issues.push({ date, id: r.id, project: r.project, issue });
      if (titles.has(key)) flag("possible-duplicate");
      titles.add(key);
      if (/^(work|misc|fix|updates?|changes?|task|stuff|other)$/i.test(r.description.trim()))
        flag("vague-description");
    }
    const blocks = raw.blocks.filter((b) => b.start < end && b.end > start);
    for (const b of blocks) {
      if (!includes(b.project)) continue;
      const date = dayKey(Math.max(start, b.start));
      if (!b.manual && b.end - b.start >= 4 * 3600000)
        issues.push({ date, id: b.id, project: b.project, issue: "long-session" });
      const owner = customerFor(state.settings, b.project);
      if (
        owner &&
        blocks.some(
          (other) =>
            other.start < b.end &&
            other.end > b.start &&
            customerFor(state.settings, other.project) !== undefined &&
            customerFor(state.settings, other.project) !== owner,
        )
      )
        issues.push({ date, id: b.id, project: b.project, issue: "customer-overlap" });
    }
    for (const e of state.events) {
      if (e.type !== "note" || e.block || !inPeriod(e.ts)) continue;
      const p = projectName(state.settings, e.project, e.cwd);
      if (
        includes(p) &&
        !blockForNote(raw.blocks, p, Date.parse(e.ts), state.settings.idleGapMinutes * 60000)
      )
        issues.push({
          date: dayKey(Date.parse(e.ts)),
          id: e.ts,
          project: p,
          issue: "unmatched-note",
        });
    }
    if (!customer && !project)
      for (const o of state.orphans)
        if (inPeriod(o.ts))
          issues.push({
            date: dayKey(Date.parse(o.ts)),
            id: o.block,
            project: "",
            issue: "orphaned-" + o.type,
          });
    const unassignedHours =
      result.rows
        .filter((r) => r.id === "unassigned")
        .reduce((sum, r) => sum + Math.round(r.hours * 100), 0) / 100;
    return {
      ...scope,
      trackedHours: report.totalHours,
      assignedHours: Math.round((report.totalHours - unassignedHours) * 100) / 100,
      unassignedHours,
      issues: issues.sort((a, b) => a.date.localeCompare(b.date)),
    };
  };
}
