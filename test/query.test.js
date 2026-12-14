import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sandbox } from "./support/cli.js";
import { readEvents } from "../dist/events.js";

test("range queries preserve midnight shares, block evidence and the project boundary", async () => {
  const s = sandbox("2026-12-01T10:00Z");
  await s.cli(
    "add",
    "--from",
    "2026-11-02T23:45Z",
    "--to",
    "2026-11-03T00:15Z",
    "--note",
    "Planning session",
  );
  await s.cli(
    "add",
    "--from",
    "09:00",
    "--to",
    "10:00",
    "--day",
    "2026-11-04",
    "--project",
    "beta",
    "--note",
    "Planning beta",
  );
  const flags = ["--last-month", "--project", "alpha"];
  const { output } = await s.cli("blocks", ...flags);
  assert.match(output, /2026-11-02,.*15m,Planning/);
  assert.match(output, /2026-11-03,.*15m,Planning/);
  assert.doesNotMatch(output, /beta/);
  const matches = await s.cli("search", "PLANNING", ...flags);
  assert.match(matches.output, /Planning session/);
  assert.doesNotMatch(matches.output, /beta/);
  assert.match((await s.cli("review", ...flags)).output, /unassignedHours: 0.5/);
  assert.equal((await s.cli("blocks", "--last-month", "--week")).exitCode, 2);
});
test("review checks include evidence gaps and cross-customer overlap without revealing the other customer", async () => {
  const s = sandbox("2026-11-02T09:00Z");
  mkdirSync(s.env.HOURS_AXI_CONFIG_DIR, { recursive: true });
  writeFileSync(
    join(s.env.HOURS_AXI_CONFIG_DIR, "config.json"),
    JSON.stringify({
      customers: {
        alpha: { name: "Alpha", projects: ["alpha"] },
        beta: { name: "Beta", projects: ["beta"] },
      },
    }),
  );
  s.ping("a", "2026-11-02T09:00Z");
  await s.cli("task", "start", "Downloads");
  const id = readEvents(s.eventsFile).at(-1).id;
  await s.cli("task", "describe", id, "Misc");
  await s.cli("note", "Link expired", "--kind", "finding");
  for (let i = 1; i <= 16; i++)
    s.ping("a", new Date(Date.parse("2026-11-02T09:00Z") + i * 900000).toISOString());
  await s.cli(
    "add",
    "--from",
    "10:00",
    "--to",
    "11:00",
    "--project",
    "beta",
    "--note",
    "Other account",
  );
  s.setNow("2026-11-02T15:00Z");
  await s.cli("note", "Pending");
  s.setNow("2026-12-01T10:00Z");
  const args = ["--last-month", "--customer", "alpha"];
  const { output } = await s.cli("review", ...args);
  for (const issue of [
    "long-session",
    "unmatched-note",
    "customer-overlap",
    "missing-outcome",
    "vague-description",
  ])
    assert.match(output, new RegExp(issue));
  assert.doesNotMatch(output, /beta|Other account/);
  assert.match((await s.cli("search", "expired", ...args)).output, /Link expired/);
  assert.match((await s.cli("search", "expired", "--month", "2026-12")).output, /0 matches/);
});
