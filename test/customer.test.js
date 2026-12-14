import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sandbox } from "./support/cli.js";
import { readEvents } from "../dist/events.js";

function fixture() {
  const s = sandbox("2026-12-01T10:00Z");
  mkdirSync(s.env.HOURS_AXI_CONFIG_DIR, { recursive: true });
  writeFileSync(
    join(s.env.HOURS_AXI_CONFIG_DIR, "config.json"),
    JSON.stringify({
      projects: { alpha: "A" },
      customers: {
        alpha: {
          name: "Alpha",
          projects: ["alpha", "beta"],
          roundMinutes: 30,
          defaultBillable: true,
        },
      },
    }),
  );
  return s;
}
async function run(s, ...args) {
  const { output, exitCode } = await s.cli(...args);
  assert.equal(exitCode, 0, output);
  return output;
}
async function meeting(s, project, from, to) {
  await run(s, "add", "--day", "2026-11-02", "--project", project, "--from", from, "--to", to);
  return readEvents(s.eventsFile).at(-1).id;
}
test("customer report rounds after overlap and applies explicit billing overrides to assigned blocks", async () => {
  const s = fixture();
  const block = await meeting(s, "alpha", "09:00", "09:40");
  await meeting(s, "gamma", "09:00", "09:40");
  await meeting(s, "beta", "10:00", "10:30");
  await run(s, "task", "start", "Review");
  const id = readEvents(s.eventsFile).at(-1).id;
  await run(s, "task", "assign", id, "--block", block);
  await run(s, "task", "update", id, "--billable", "false", "--category", "Internal");
  const report = ["report", "--last-month", "--customer", "alpha"];
  const all = await run(s, ...report, "--detail");
  assert.match(all, /hours: 1/);
  assert.match(all, /exact: 50m/);
  assert.match(all, /Review/);
  assert.doesNotMatch(all, /gamma/);
  assert.match(
    await run(s, "report", "--last-month", "--by", "customer", "--format", "csv"),
    /alpha,Alpha,1.00,50m/,
  );
  const billed = await run(s, ...report, "--billable", "--detail");
  assert.match(billed, /hours: 0.5/);
  assert.doesNotMatch(billed, /Review/);
  await run(s, "task", "update", id, "--billable", "default");
  assert.match(await run(s, ...report, "--billable", "--detail"), /Review/);
  await run(s, "task", "assign", id, "--block", block, "--clear");
  assert.doesNotMatch(await run(s, ...report, "--detail"), /Review/);
  assert.equal((await s.cli("report", "--customer", "missing")).exitCode, 2);
});
test("links are searchable and invalid links and billing choices are rejected", async () => {
  const s = fixture();
  await run(s, "task", "start", "Review");
  const id = readEvents(s.eventsFile).at(-1).id;
  for (const [kind, value] of [
    ["pr", "42"],
    ["commit", "abc1234"],
    ["ticket", "TICKET-1"],
  ]) {
    await run(s, "task", "link", id, "--" + kind, value);
    assert.match(await run(s, "task", "search", value), /Review/);
  }
  assert.match(await run(s, "task", "show", id), /commit,abc1234/);
  assert.equal((await s.cli("task", "link", id, "--pr", "42", "--ticket", "TICKET-1")).exitCode, 2);
  assert.equal((await s.cli("task", "update", id, "--billable", "yes")).exitCode, 2);
});
