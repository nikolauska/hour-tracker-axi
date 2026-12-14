import { exportReport } from "../pdf.js";
import { parseCommand } from "../args.js";
import { validation } from "../errors.js";
import { compareReports, monthly, readSnapshot, saveSnapshot, snapshotPath } from "../monthly.js";
import type { Deps } from "../state.js";
import { addDays, dayKey } from "../time.js";

export function monthlyCommand(deps: Deps, [action, ...args]: string[]) {
  const { flags, positionals } = parseCommand("report", args, {
    customer: { type: "string" },
    month: { type: "string" },
    "last-month": { type: "boolean" },
    billable: { type: "boolean" },
    out: { type: "string" },
    saved: { type: "boolean" },
  });
  const hint = "Run `hours-axi report --help`";
  if (
    !["save", "show", "diff", "pdf", "work"].includes(action) ||
    positionals.length ||
    !flags.customer ||
    !!flags.month === !!flags["last-month"]
  )
    validation("expected save, show, diff, pdf or work with --customer and one month", hint);
  const customer = String(flags.customer);
  const month = flags["last-month"]
    ? addDays(dayKey(deps.now()).slice(0, 7) + "-01", -1).slice(0, 7)
    : String(flags.month);
  const path = snapshotPath(deps, customer, month);
  if (action === "pdf" || action === "work") {
    if (!flags.out || (flags.saved && flags.billable))
      validation("provide --out <file> and choose at most one of --saved or --billable", hint);
    const report = flags.saved
      ? readSnapshot(path, customer, month).report
      : monthly(deps, customer, month, !!flags.billable);
    return exportReport(report, deps.cwd, String(flags.out), action === "pdf");
  }
  if (
    flags.out !== undefined ||
    (flags.billable && action !== "save") ||
    (flags.saved && action !== "show")
  )
    validation("show and diff reuse the saved billing scope", hint);
  if (action === "save")
    return saveSnapshot(path, monthly(deps, customer, month, !!flags.billable), deps.now());
  const { savedAt, report } = readSnapshot(path, customer, month);
  if (action === "show") return { savedAt, ...report };
  return compareReports(report, monthly(deps, customer, month, report.billable));
}
