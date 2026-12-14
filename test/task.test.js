import assert from "node:assert/strict";
import test from "node:test";
import { sandbox } from "./support/cli.js";
import { readEvents } from "../dist/events.js";

async function start(s, title, ...args) {
  const { output, exitCode } = await s.cli("task", "start", title, ...args);
  assert.equal(exitCode, 0, output);
  return output.match(/id: (t-[\da-f-]+)/)[1];
}

test("task history survives switches, completion and reopening without leaking internal notes", async () => {
  const s = sandbox();
  s.ping("a", "2026-11-02T11:55Z");
  const id = await start(s, "Downloads", "--ref", "TICKET-1");
  assert.match((await s.cli("note", "Link expired", "--kind", "finding")).output, new RegExp(id));
  const other = await start(s, "Login");
  await s.cli("task", "done", id);
  assert.match((await s.cli("note", "Fixed login", "--kind", "outcome")).output, new RegExp(other));
  assert.doesNotMatch((await s.cli("task", "list", "--active")).output, /Downloads/);
  await s.cli("task", "resume", id);
  await s.cli("task", "describe", id, "Improved downloads");
  await s.cli("note", "Verified links", "--task", id, "--kind", "outcome");
  const history = (await s.cli("task", "show", id, "--history")).output;
  assert.match(history, /finding,Link expired/);
  assert.match(history, /outcome,Verified links/);
  assert.match(history, /Improved downloads/);
  assert.doesNotMatch(history, /Fixed login|cwd/);
  assert.match((await s.cli("task", "search", "EXPIRED", "--active")).output, /TICKET-1/);
  s.ping("a", "2026-11-02T12:05Z");
  assert.doesNotMatch((await s.cli("report")).output, /expired|Verified/);
});

test("ambiguous sessions and invalid task actions do not write events", async () => {
  const s = sandbox();
  s.ping("a", "2026-11-02T11:55Z");
  s.ping("b", "2026-11-02T11:55Z");
  for (const args of [
    ["task", "start", "Login"],
    ["task", "resume", "missing"],
    ["note", "test", "--kind", "invalid"],
    ["task", "start", " "],
    ["task", "other"],
  ]) {
    assert.notEqual((await s.cli(...args)).exitCode, 0);
  }
  assert.equal(readEvents(s.eventsFile).length, 2);
  const id = await start(s, "Login", "--session", "a");
  assert.match(
    (await s.cli("note", "ok", "--kind", "progress", "--session", "a")).output,
    new RegExp(id),
  );
  assert.equal((await s.cli("note", "ok", "--kind", "progress", "--session", "b")).exitCode, 2);
});

test("last month's task report keeps switches, evidence and unassigned time in scope", async () => {
  const s = sandbox("2026-11-02T09:00Z");
  s.ping("a", "2026-11-02T09:00Z");
  const first = await start(s, "Downloads", "--ref", "TICKET-1");
  await s.cli("task", "describe", first, "Fixed downloads");
  s.ping("a", "2026-11-02T09:15Z");
  s.setNow("2026-11-02T09:15Z");
  await s.cli("note", "Verified renewal", "--kind", "outcome");
  const second = await start(s, "Login");
  s.ping("a", "2026-11-02T09:30Z");
  s.setNow("2026-11-02T09:30Z");
  await s.cli("task", "resume", first);
  s.ping("a", "2026-11-02T09:45Z");
  s.setNow("2026-11-02T09:45Z");
  await s.cli("task", "done", first);
  s.ping("a", "2026-11-02T10:00Z");
  s.setNow("2026-12-01T10:00Z");
  await s.cli("note", "Later context", "--task", first);
  const { output } = await s.cli("report", "--last-month", "--detail");
  assert.match(output, /hours: 1/);
  assert.match(
    output,
    new RegExp(first + ",alpha,Downloads,TICKET-1,Fixed downloads,done,0.5,30m,1"),
  );
  assert.match(output, new RegExp(second + ",missing-outcome"));
  assert.match(output, /unassigned,unassigned/);
  assert.match(output, /outcome,Verified renewal/);
  assert.doesNotMatch(output, /Later context/);
  const csv = await s.cli("report", "--last-month", "--by", "task", "--format", "csv");
  assert.match(csv.output, /done,0.50,30m,1/);
  assert.doesNotMatch(csv.output, /Verified renewal/);
  assert.equal((await s.cli("report", "--detail", "--format", "csv")).exitCode, 2);
});

test("task credit splits only the overlapping part, even with a project filter", async () => {
  const s = sandbox("2026-11-02T09:00Z");
  s.ping("a", "2026-11-02T09:00Z");
  await start(s, "First");
  s.ping("a", "2026-11-02T09:10Z");
  s.setNow("2026-11-02T09:10Z");
  await start(s, "Second");
  s.ping("b", "2026-11-02T09:10Z", "beta");
  s.ping("a", "2026-11-02T09:20Z");
  s.ping("b", "2026-11-02T09:20Z", "beta");
  const { output } = await s.cli("report", "--by", "task", "--project", "alpha", "--format", "csv");
  assert.match(output, /First,.*,0.25,10m,1/);
  assert.match(output, /Second,.*,0.00,5m,1/);
  assert.doesNotMatch(output, /beta/);
});

test("parallel tasks stay in their sessions across midnight and legacy blocks stay unassigned", async () => {
  const s = sandbox("2026-11-02T23:50Z");
  for (const session of ["a", "b"]) {
    s.ping(session, "2026-11-02T23:50Z");
    await start(s, session, "--session", session);
    s.ping(session, "2026-11-03T00:05Z");
  }
  s.ping("c", "2026-11-03T11:00Z");
  s.ping("c", "2026-11-03T11:15Z");
  const { output } = await s.cli("report", "--detail");
  assert.match(output, /daily\[5\]/);
  assert.match(output, /hours: 0.5/);
  assert.match(output, /unassigned,alpha,Unassigned,.*,0.25,15m,1/);
});

test("detailed reports preserve historical block evidence and respect corrections", async () => {
  const s = sandbox("2026-12-01T10:00Z");
  const added = await s.cli(
    "add",
    "--day",
    "2026-11-12",
    "--from",
    "09:00",
    "--to",
    "10:00",
    "--note",
    "Planning",
    "--ref",
    "TICKET-1",
  );
  const id = readEvents(s.eventsFile)[0].id;
  assert.equal(added.exitCode, 0);
  await s.cli(
    "add",
    "--day",
    "2026-11-12",
    "--project",
    "beta",
    "--from",
    "11:00",
    "--to",
    "12:00",
    "--note",
    "Other account",
  );
  const args = ["report", "--last-month", "--detail", "--project", "alpha"];
  const { output } = await s.cli(...args);
  assert.match(output, /Planning/);
  assert.match(output, /TICKET-1/);
  assert.doesNotMatch(output, /Other account/);
  await s.cli("edit", id, "--note", "Review");
  const revised = await s.cli(...args);
  assert.match(revised.output, /Review/);
  assert.doesNotMatch(revised.output, /Planning/);
  await s.cli("drop", id);
  assert.match((await s.cli(...args)).output, /0 tracked hours/);
});

test("home and task history use credited activity and ignore ended sessions", async () => {
  const s = sandbox("2026-11-02T09:00Z");
  s.append({
    type: "activity",
    v: 1,
    event: "SessionEnd",
    session: "old",
    project: "alpha",
    cwd: s.root,
    ts: "2026-11-02T08:59Z",
  });
  s.ping("a", "2026-11-02T09:00Z");
  const id = await start(s, "Planning");
  assert.match((await s.cli()).output, /currentTask:/);
  s.ping("b", "2026-11-02T09:00Z");
  assert.doesNotMatch((await s.cli()).output, /currentTask:/);
  s.ping("a", "2026-11-02T09:10Z");
  s.ping("b", "2026-11-02T09:10Z");
  const { output } = await s.cli("task", "show", id);
  assert.match(output, /tracked: 5m/);
  assert.match(output, /firstActivity: 2026-11-02/);
  assert.match(output, /lastActivity: 2026-11-02/);
});
