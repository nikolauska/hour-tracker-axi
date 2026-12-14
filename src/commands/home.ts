import { projectName } from "../blocks.js";
import { detectProject } from "../project.js";
import { recentSessions, tasksOf, taskSwitches, summary } from "../tasks.js";
import { loadState, type Deps } from "../state.js";
import { hookStatus } from "./setup.js";
import { clock, dayKey, duration } from "../time.js";

export function home(deps: Deps): Record<string, unknown> {
  const state = loadState(deps);
  const now = deps.now();
  const today = dayKey(now);

  const hooks = hookStatus(deps.env);
  if (state.events.length === 0) {
    return {
      tracking: "no events recorded yet",
      hooks,
      help: [
        hooks === "installed"
          ? "Hooks are installed; Claude Code sessions started after setup record time automatically, so restart older ones"
          : "Run `hours-axi setup claude` once to record Claude Code working time automatically (edits Claude Code user settings; only when the user asks)",
        'Run `hours-axi note "<what you are working on>"` to describe the current work',
        "Run `hours-axi --help` for all commands",
      ],
    };
  }

  const credited = new Map<string, number>();
  for (const a of state.allocations) {
    if (a.day === today) credited.set(a.blockId, (credited.get(a.blockId) ?? 0) + a.ms);
  }
  const todays = state.blocks.filter((b) => credited.has(b.id));
  const total = [...credited.values()].reduce((sum, ms) => sum + ms, 0);
  // A block still counts as running while its last ping is within the idle gap.
  const gap = state.settings.idleGapMinutes * 60_000;
  const active = todays.filter((b) => now - b.end <= gap).at(-1);
  const unlabeled = todays.filter((b) => b.notes.length === 0);
  const last = state.events.reduce(
    (max, e) => (e.type === "activity" ? Math.max(max, Date.parse(e.ts)) : max),
    -Infinity,
  );

  const tasks = tasksOf(state);
  const project = projectName(state.settings, detectProject(deps.cwd).project, deps.cwd);
  const recent = [...tasks.values()]
    .filter((t) => t.project === project)
    .sort((a, b) => Date.parse(b.history.at(-1)!.ts) - Date.parse(a.history.at(-1)!.ts))
    .slice(0, 5)
    .map(summary);
  const candidates = recentSessions(state, project, now);
  const session =
    deps.env.HOURS_AXI_SESSION_ID ?? (candidates.length === 1 ? candidates[0] : undefined);
  const selected =
    session && taskSwitches(tasks, state.events).get(project)?.get(session)?.at(-1)?.task;
  const current = selected ? tasks.get(selected) : undefined;
  const help: string[] = [];
  help.push(
    current
      ? 'Run `hours-axi note "<result>" --kind outcome` to record a task result'
      : "Run `hours-axi task list --active` to find work to resume",
  );
  // Only inside Claude Code: this very session should have just been recorded, while in a
  // plain terminal a quiet stretch is normal.
  const silent = deps.env.CLAUDECODE === "1" && hooks === "installed" && !(now - last <= gap);
  if (hooks === "not installed") {
    help.push(
      "Run `hours-axi setup claude` to record Claude Code working time automatically (only when the user asks)",
    );
  }
  if (unlabeled.length > 0) {
    help.push(
      'Run `hours-axi note "<what was done>" --block <id>` to label a block that has no note',
    );
  }
  if (state.orphans.length > 0) {
    help.push(
      "Orphaned corrections point at blocks that no longer exist, usually after idleGapMinutes changed; run `hours-axi blocks --day <day>` and redo them (only when the user asks)",
    );
  }
  help.push("Run `hours-axi report --week` for this week's totals");

  return {
    today,
    hooks,
    lastActivity: Number.isFinite(last) ? `${dayKey(last)} ${clock(last)}` : "none",
    ...(silent
      ? {
          warning:
            "this Claude Code session has no recorded activity; check that `hours-axi` is on PATH for hooks and restart the session",
        }
      : {}),
    total: duration(total),
    ...(recent.length ? { recentTasks: recent } : {}),
    ...(current ? { currentTask: summary(current) } : {}),
    active: active
      ? {
          id: active.id,
          project: active.project,
          since: clock(active.start),
          note: active.notes.join("; ") || "(none)",
        }
      : "none",
    blocks: todays.length
      ? todays.map((b) => ({
          id: b.id,
          project: b.project,
          start: clock(b.start),
          end: clock(b.end),
          time: duration(credited.get(b.id) ?? 0),
          note: b.notes.join("; ") || "(none)",
        }))
      : `0 blocks on ${today}`,
    ...(state.orphans.length > 0
      ? {
          orphaned: state.orphans.map((o) => ({
            type: o.type,
            block: o.block,
            recorded: `${dayKey(Date.parse(o.ts))} ${clock(Date.parse(o.ts))}`,
          })),
        }
      : {}),
    help,
  };
}
