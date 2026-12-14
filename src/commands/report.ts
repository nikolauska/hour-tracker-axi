import { monthlyCommand } from "./monthly.js";
import type { AxiCliCommand } from "axi-sdk-js";
import { parseCommand } from "../args.js";
import { validation } from "../errors.js";
import { customerFor, reportingScope } from "../customers.js";
import { projectName } from "../blocks.js";
import { taskCsv, taskReport } from "../task-report.js";
import { csvCell, buildReport, byProject, toCsv, toProjectCsv } from "../report.js";
import { loadState, type Deps } from "../state.js";
import { periodFlags, range, normalizeMonth } from "../period.js";
import { duration } from "../time.js";

export const REPORT_HELP = [
  "usage: hours-axi report [--week | --last-week | --month [YYYY-MM] | --last-month | --day <day> | --from <day> --to <day>] [--project <name>] [--customer <id>] [--billable] [--by day|project|task|customer] [--detail] [--format toon|csv]",
  "       hours-axi report save|show|diff --customer <id> (--month YYYY-MM | --last-month)",
  "  save [--billable] freezes monthly lines locally once, only when asked. show [--saved] reads them. diff compares with live data using the saved billing scope.",
  "       hours-axi report pdf|work --customer <id> (--month YYYY-MM | --last-month) [--saved | --billable] --out <file>",
  "  pdf uses Typst and requires descriptions. work writes hours-pdf JSON with blanks for review. Both include all time unless filtered or saved.",
  "flags:",
  "  --week: This Monday-to-Sunday week (default)",
  "  --last-week: The previous Monday-to-Sunday week",
  "  --month [YYYY-MM]: A calendar month; this month when no month is given",
  "  --last-month: The previous calendar month",
  "  --day <day>: One day: today, yesterday or YYYY-MM-DD",
  "  --from <day> --to <day>: Inclusive range of local days",
  "  --project <name>: Only this project; the repo name or the report name from config",
  '  Define customers in ~/.config/hours-axi/config.json, e.g. {"customers":{"alpha":{"name":"Alpha","projects":["alpha","beta"],"roundMinutes":30,"defaultBillable":true}}}',
  "  --customer <id>: Include configured projects and use the customer's rounding step",
  "  --billable: Only explicitly billable tasks or time covered by a true customer default, before rounding",
  "  Unspecified billing is excluded by --billable. Compare with the unfiltered report before invoicing.",
  "  --by customer: Summarize configured customers using their rounding, including unmapped projects separately",
  "  --by day|project|task: Daily project rows (default), project totals or task totals including unassigned time",
  "  --detail: Task totals plus daily shares, internal notes and review issues (TOON only). Never send directly to customers.",
  "  --format toon|csv: csv prints the same rows for pasting into a reporting tool",
  "notes:",
  "  hours are rounded per day and project to the configured step (default 15 min, to the nearest step unless roundMode is up); exact is the unrounded sum",
  "  A row can round to 0 when little time was tracked; it is kept so nothing disappears silently",
  "  Includes agent-observed time and time added with `hours-axi add`; add meetings and other work no agent saw that way",
  "",
].join("\n");

export function reportCommand(deps: Deps): AxiCliCommand<undefined> {
  return (args) => {
    if (args.length && !args[0].startsWith("-")) return monthlyCommand(deps, args);
    const { positionals, flags } = parseCommand("report", normalizeMonth(args), {
      ...periodFlags,
      customer: { type: "string" },
      billable: { type: "boolean" },
      detail: { type: "boolean" },
      by: { type: "string" },
      format: { type: "string" },
      project: { type: "string" },
    });
    if (positionals.length)
      validation(`unexpected argument: ${positionals[0]}`, "Run `hours-axi report --help`");
    const [from, to] = range(flags, deps.now());
    const by = flags.by ?? (flags.detail ? "task" : "day");
    const format = (flags.format as string | undefined) ?? "toon";
    if (by !== "day" && by !== "project" && by !== "task" && by !== "customer")
      validation(
        "--by must be day, project, customer or task",
        "Run `hours-axi report --by project`",
      );
    if (format !== "toon" && format !== "csv")
      validation("--format must be toon or csv", "Run `hours-axi report --format csv`");

    if (flags.detail && (by !== "task" || format !== "toon"))
      validation(
        "--detail needs task grouping and TOON",
        "Run `hours-axi report --last-month --detail`",
      );
    const raw = loadState(deps);
    const customer = flags.customer as string | undefined;
    const scoped =
      customer !== undefined || flags.billable || by === "customer"
        ? reportingScope(raw, customer, !!flags.billable)
        : undefined;
    const state = scoped?.state ?? raw;
    const context = {
      ...(customer !== undefined
        ? {
            customer,
            name: scoped?.config?.name,
            reportLanguage: scoped?.config?.reportLanguage ?? "en",
          }
        : {}),
      ...(flags.billable ? { billable: true } : {}),
    };
    const project =
      flags.project === undefined ? undefined : projectName(state.settings, String(flags.project));
    if (by === "customer") {
      const groups = Map.groupBy(
        state.allocations.filter(
          (a) => (!project || a.project === project) && a.day >= from && a.day <= to,
        ),
        (a) => customerFor(state.settings, a.project),
      );
      const rows = Array.from(groups, ([id, allocations]) => {
        const c = id === undefined ? undefined : state.settings.customers?.[id];
        const settings = {
          ...state.settings,
          roundMinutes: c?.roundMinutes ?? state.settings.roundMinutes,
        };
        const r = buildReport({ ...state, allocations, settings }, from, to);
        return {
          customer: id ?? "(unmapped)",
          name: c?.name ?? "",
          hours: r.totalHours,
          exact: duration(r.exactMs),
        };
      });
      if (format === "csv")
        return [
          "customer,name,hours,exact",
          ...rows.map((r) =>
            [r.customer, r.name, r.hours.toFixed(2), r.exact].map(csvCell).join(","),
          ),
        ].join("\n");
      return { range: { from, to }, ...context, rows: rows.length ? rows : "0 tracked hours" };
    }
    const report = buildReport(state, from, to, project);
    if (by === "task") {
      const result = taskReport(state, report.rows, from, to, scoped?.selected);
      const billing = result.rows.map((r) => ({
        project: r.project,
        id: r.id,
        billable: scoped?.billing(r.project, r.id) ?? "unspecified",
      }));
      if (format === "csv") return taskCsv(result.rows);
      if (result.rows.length)
        return {
          range: { from, to },
          ...(project === undefined ? {} : { project }),
          total: { hours: report.totalHours, exact: duration(report.exactMs) },
          ...(flags.detail ? result : { rows: result.rows }),
          ...context,
          ...(scoped ? { billing } : {}),
          help: ["Run `hours-axi task show <id> --history` for context across months"],
        };
    }
    if (format === "csv")
      return by === "project" ? toProjectCsv(byProject(report.rows)) : toCsv(report.rows);

    const range_ = { from, to };
    const scope = project === undefined ? "" : ` for ${project}`;
    if (report.rows.length === 0)
      return {
        range: range_,
        ...context,
        ...(project === undefined ? {} : { project }),
        rows: `0 tracked hours${scope} from ${from} to ${to}`,
      };
    return {
      range: range_,
      ...context,
      ...(project === undefined ? {} : { project }),
      total: { hours: report.totalHours, exact: duration(report.exactMs) },
      rows:
        by === "project"
          ? byProject(report.rows)
          : report.rows.map((r) => ({
              ...r,
              notes: r.notes || "(none)",
              refs: r.refs || "(none)",
            })),
      help:
        by === "day"
          ? ["Run `hours-axi report --format csv` with the same range flags for a pasteable CSV"]
          : ["Run `hours-axi report` with the same range flags for per-day rows with notes"],
    };
  };
}
