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
