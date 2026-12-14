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
    saved: { type: "boolean" },
  });
  const hint = "Run `hours-axi report --help`";
  if (
    !["save", "show", "diff"].includes(action) ||
    positionals.length ||
    !flags.customer ||
    !!flags.month === !!flags["last-month"]
  )
    validation("expected save, show or diff with --customer and one month", hint);
  if ((flags.billable && action !== "save") || (flags.saved && action !== "show"))
    validation("show and diff reuse the saved billing scope", hint);
  const customer = String(flags.customer);
  const month = flags["last-month"]
    ? addDays(dayKey(deps.now()).slice(0, 7) + "-01", -1).slice(0, 7)
    : String(flags.month);
  const path = snapshotPath(deps, customer, month);
  if (action === "save")
    return saveSnapshot(path, monthly(deps, customer, month, !!flags.billable), deps.now());
  const { savedAt, report } = readSnapshot(path, customer, month);
  if (action === "show") return { savedAt, ...report };
  return compareReports(report, monthly(deps, customer, month, report.billable));
}
