import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AxiError } from "axi-sdk-js";
import { validation } from "./errors.js";
import type { Monthly } from "./monthly.js";
import { monthRange } from "./time.js";

// Keep the hours-pdf work file compatible with its independent validation.
// Never fall back to a private task title when a description is missing.
export function workFile(report: Monthly) {
  const entries = [];
  const groups = Map.groupBy(
    report.lines.filter((l) => l.hours > 0),
    (l) => JSON.stringify([l.date, l.project]),
  );
  for (const lines of groups.values()) {
    const { date, project } = lines[0];
    const totals = new Map<string, number>();
    let hours = 0;
    for (const line of lines) {
      const description = line.description.trim();
      const units = Math.round(line.hours * 100);
      totals.set(description, (totals.get(description) ?? 0) + units);
      hours += units;
    }
    entries.push({
      date,
      project,
      hours: hours / 100,
      notes: "",
      refs: "",
      tasks: Array.from(totals, ([description, units]) => ({ description, hours: units / 100 })),
    });
  }
  return { customer: report.customer, month: report.month, entries };
}

const template = `#let data = json("data.json")
#set page(paper: "a4", margin: 20mm, footer: context [
  #text(size: 8pt, fill: rgb("#576977"), data.customer) #h(1fr) #data.month #h(1fr) #counter(page).display()
])
#let ink = rgb("#183045")
#let accent = rgb("#00736b")
#set text(font: ("Liberation Sans", "DejaVu Sans"), size: 10pt, fill: ink)
#text(size: 11pt, fill: accent, weight: "bold", data.month + "   /   MONTHLY HOURS")
#v(3mm)
#grid(columns: (1fr, auto),text(size: 22pt, weight: "bold", data.customer),text(size: 22pt, fill: accent, data.total))
#v(7mm)
#text(size: 12pt, weight: "bold")[Hours by day]
#v(4mm)
#grid(columns: (1fr,) * data.days.len(), align: center + bottom, ..data.days.enumerate().map(pair => {
  let (i, n) = pair
  stack(dir: ttb, spacing: 4pt,
    if n > 0 { text(size: 6pt, fill: accent, str(calc.round(n, digits: 2))) },
    rect(width: 3mm, height: 32mm * n / data.peak, fill: accent, stroke: none),
    text(size: 7pt, str(i+1)))
}))
#v(9mm)
#table(columns: (1fr,auto),align: (left,right),stroke: (x,y) => (bottom: 0.4pt + rgb("#cfdbdf")),
  inset: (x: 6pt, y: 7pt),
  table.header([*Project and task*], [*Hours*]),
  ..data.rows.map(r => if r.heading {
    (table.cell(fill:rgb("#edf5f5"),text(weight:"bold",r.label)),table.cell(fill:rgb("#edf5f5"),text(weight:"bold",r.hours)))
  } else {(pad(left:8pt,r.label),r.hours)}).flatten())
`;

function render(report: Monthly, work: ReturnType<typeof workFile>) {
  const days = Array<number>(Number(monthRange(report.month)![1].slice(-2))).fill(0);
  const rows = [];
  for (const [project, entries] of Map.groupBy(work.entries, (e) => e.project)) {
    const tasks = new Map<string, number>();
    let total = 0;
    for (const entry of entries) {
      days[Number(entry.date.slice(-2)) - 1] += entry.hours;
      total += entry.hours;
      for (const task of entry.tasks)
        tasks.set(task.description, (tasks.get(task.description) ?? 0) + task.hours);
    }
    rows.push({ label: project, hours: total.toFixed(2), heading: true });
    for (const [label, hours] of tasks)
      rows.push({ label, hours: hours.toFixed(2), heading: false });
  }
  const data = {
    customer: report.name,
    month: report.month,
    total: report.hours.toFixed(2) + " h",
    rows,
    days,
    peak: Math.max(...days),
  };
  const dir = mkdtempSync(join(tmpdir(), "hours-report-"));
  try {
    // Treat every label as JSON data, never as executable Typst markup.
    writeFileSync(join(dir, "data.json"), JSON.stringify(data));
    writeFileSync(join(dir, "report.typ"), template);
    return execFileSync("typst", ["compile", "report.typ", "-", "--format", "pdf"], {
      cwd: dir,
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 32 * 1024 * 1024,
    });
  } catch {
    throw new AxiError("PDF rendering failed", "PDF_ERROR", [
      "Check that typst is installed and available on PATH",
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function exportReport(report: Monthly, cwd: string, out: string, pdf: boolean) {
  const work = workFile(report);
  if (!work.entries.length) validation("no positive hours to export");
  const missing = work.entries.filter((e) => e.tasks.some((t) => !t.description)).length;
  if (pdf && missing)
    validation(
      "missing customer descriptions or unassigned time",
      "Review `hours-axi report --detail` and assign or describe the tasks",
    );
  const path = resolve(cwd, out);
  const data = pdf ? render(report, work) : JSON.stringify(work, null, 2) + "\n";
  try {
    writeFileSync(path, data, { flag: "wx", mode: 0o600 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST")
      validation("output already exists", "Choose another --out path");
    throw new AxiError("cannot write report", "OUTPUT_ERROR", [`Check write access to ${path}`]);
  }
  return {
    path,
    hours: report.hours,
    billable: report.billable,
    entries: work.entries.length,
    missingDescriptions: missing,
  };
}
