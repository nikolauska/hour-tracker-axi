import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { AxiError } from "axi-sdk-js";
import { dataDir } from "./config.js";
import { reportingScope } from "./customers.js";
import { notFound, validation } from "./errors.js";
import { buildReport } from "./report.js";
import { loadState, type Deps } from "./state.js";
import { taskReport } from "./task-report.js";
import { monthRange } from "./time.js";

export function monthly(deps: Deps, customer: string, month: string, billable: boolean) {
  const [from, to] = monthRange(month)!;
  const { state, selected, config } = reportingScope(loadState(deps), customer, billable);
  const report = buildReport(state, from, to);
  const { rows, daily } = taskReport(state, report.rows, from, to, selected);
  const { roundMinutes, roundMode, idleGapMinutes } = state.settings;
  // Save the billed lines independently of mutable tasks and private evidence.
  const descriptions = new Map(rows.map((r) => [r.id, r.description]));
  return {
    customer,
    name: config!.name,
    month,
    billable,
    roundMinutes,
    roundMode,
    idleGapMinutes,
    hours: report.totalHours,
    exactMs: report.exactMs,
    lines: daily.map(({ date, project, id, hours, exact, blocks }) => ({
      date,
      project,
      id,
      description: descriptions.get(id) ?? "",
      hours,
      exact,
      blocks,
    })),
  };
}
export type Monthly = ReturnType<typeof monthly>;
type Snapshot = { v: 1; savedAt: string; report: Monthly };

export function snapshotPath(deps: Deps, customer: string, month: string) {
  if (!/^[a-z0-9_-]+$/i.test(customer) || !monthRange(month))
    validation("expected --customer <id> and --month YYYY-MM", "Run `hours-axi report --help`");
  return join(dataDir(deps.env), "reports", customer, month + ".json");
}

export function readSnapshot(path: string, customer: string, month: string) {
  try {
    const saved = JSON.parse(readFileSync(path, "utf8")) as Snapshot;
    if (
      saved.v !== 1 ||
      saved.report.customer !== customer ||
      saved.report.month !== month ||
      !Array.isArray(saved.report.lines)
    )
      throw new Error();
    return saved;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT")
      notFound(
        "no saved report for this customer and month",
        "Run `hours-axi report save` only when asked",
      );
    throw new AxiError("cannot read saved report", "SNAPSHOT_ERROR", [`Check ${path}`]);
  }
}

export function saveSnapshot(path: string, report: Monthly, now: number) {
  const savedAt = new Date(now).toISOString();
  try {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    writeFileSync(path, JSON.stringify({ v: 1, savedAt, report }) + "\n", {
      flag: "wx",
      mode: 0o600,
    });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST")
      validation(
        "a report is already saved for this customer and month",
        "Use `hours-axi report diff` to check later changes",
      );
    throw new AxiError("cannot save report", "SNAPSHOT_ERROR", [
      `Check write access to ${dirname(path)}`,
    ]);
  }
  return { savedAt, path, hours: report.hours, billable: report.billable };
}

export function compareReports(saved: Monthly, current: Monthly) {
  const { lines: before, ...oldSummary } = saved;
  const { lines: after, ...newSummary } = current;
  const key = (line: Monthly["lines"][number]) =>
    JSON.stringify([line.date, line.project, line.id]);
  const oldLines = new Map(before.map((l) => [key(l), l]));
  const newLines = new Map(after.map((l) => [key(l), l]));
  const removed = before.filter((l) => !isDeepStrictEqual(newLines.get(key(l)), l));
  const added = after.filter((l) => !isDeepStrictEqual(oldLines.get(key(l)), l));
  return {
    changed: !!(removed.length || added.length) || !isDeepStrictEqual(oldSummary, newSummary),
    saved: oldSummary,
    current: newSummary,
    deltaHours: Math.round((current.hours - saved.hours) * 100) / 100,
    removed,
    added,
  };
}
