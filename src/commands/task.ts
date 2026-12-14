import { randomUUID } from "node:crypto";
import type { AxiCliCommand } from "axi-sdk-js";
import { parseCommand } from "../args.js";
import { projectName } from "../blocks.js";
import { eventsPath } from "../config.js";
import { validation } from "../errors.js";
import { appendEvent, type TaskEvent } from "../events.js";
import { detectProject } from "../project.js";
import { loadState, type Deps } from "../state.js";
import { recentSessions, requireTask, selectSession, summary, tasksOf } from "../tasks.js";

export const TASK_HELP =
  [
    "usage: hours-axi task <action>",
    "  list [--active] [--project <name>] | search <text> [--project <name>] [--active]",
    "  sessions [--project <name>]  List recent session ids in this project",
    '  start "<title>" [--project <name>] [--ref <ticket>] [--session <id>]',
    "  resume <id> [--session <id>] | done <id> | show <id> [--history]",
    '  describe <id> "<customer-facing description>"',
    "Find existing tasks first. Start or resume selects work in one session without starting a timer.",
    "Use --session or HOURS_AXI_SESSION_ID when multiple sessions are active. With no recent session, resume once tracking starts.",
    "Switching leaves the previous task open. done closes the task across sessions. resume reopens it.",
    "Use note --task <id> --kind outcome for internal results. Keep descriptions safe for customers.",
  ].join("\n") + "\n";

export function taskCommand(deps: Deps): AxiCliCommand<undefined> {
  return ([action, ...args]) => {
    const string = { type: "string" } as const;
    const boolean = { type: "boolean" } as const;
    const options = {
      list: { active: boolean, project: string },
      search: { active: boolean, project: string },
      sessions: { project: string },
      start: { project: string, ref: string, session: string },
      resume: { session: string },
      done: {},
      describe: {},
      show: { history: boolean },
    };
    const hint = "Run `hours-axi task --help`";
    if (!Object.hasOwn(options, action)) validation("expected a task action", hint);
    const { positionals, flags } = parseCommand(
      "task",
      args,
      options[action as keyof typeof options],
    );
    const [id, ...rest] = positionals;
    const text = positionals.join(" ").trim();
    if (Object.values(flags).some((v) => typeof v === "string" && !v.trim()))
      validation("empty flag value", hint);
    const state = loadState(deps);
    const tasks = tasksOf(state);
    const now = deps.now();
    const project = flags.project as string | undefined;
    const scope = project ? projectName(state.settings, project) : undefined;
    if (action === "list" || action === "search") {
      if (action === "search" ? !text : positionals.length)
        validation("expected list or search <text>", hint);
      const rows = [...tasks.values()]
        .filter(
          (t) =>
            (!scope || scope === t.project) &&
            (!flags.active || t.status === "active") &&
            [
              t.id,
              t.title,
              t.ref,
              t.description,
              ...t.history.flatMap((e) => (e.action === "note" ? [e.text, e.ref ?? ""] : [])),
            ].some((value) => value.toLowerCase().includes(text.toLowerCase())),
        )
        .map(summary);
      return { tasks: rows.length ? rows : "0 matching tasks" };
    }
    const base = { v: 1, type: "task", ts: new Date(now).toISOString() } as const;
    const session = (flags.session as string | undefined) ?? deps.env.HOURS_AXI_SESSION_ID;
    let event: TaskEvent;
    if (action === "start" || action === "sessions") {
      const repo = project ?? detectProject(deps.cwd).project;
      const cwd = project ? undefined : deps.cwd;
      const resolved = projectName(state.settings, repo, cwd);
      if (action === "sessions") {
        if (positionals.length) validation("unexpected argument", hint);
        return { project: resolved, sessions: recentSessions(state, resolved, now) };
      }
      if (!text) validation("task title required", hint);
      event = {
        ...base,
        action,
        id: "t-" + randomUUID().slice(0, 12),
        title: text,
        project: repo,
        cwd,
        ref: flags.ref as string | undefined,
        session: selectSession(state, resolved, now, session),
      };
    } else {
      if (!id || (action === "describe" ? !rest.join(" ").trim() : rest.length))
        validation("expected task id and valid arguments", hint);
      const task = requireTask(tasks, id);
      if (action === "show")
        return {
          ...summary(task),
          ...(flags.history
            ? {
                history: task.history.map((e) => ({
                  ts: e.ts,
                  action: e.action,
                  kind: e.action === "note" ? e.kind : "",
                  text: "text" in e ? e.text : "",
                  ref: "ref" in e ? (e.ref ?? "") : "",
                })),
              }
            : {}),
        };
      if (action === "describe") event = { ...base, id, action, text: rest.join(" ").trim() };
      else if (action === "resume")
        event = { ...base, id, action, session: selectSession(state, task.project, now, session) };
      else event = { ...base, id, action: "done" };
    }
    appendEvent(eventsPath(deps.env), event);
    return {
      id: event.id,
      action,
      ...((event.action === "start" || event.action === "resume") && !event.session
        ? { warning: "No recent activity. Resume this task once tracking starts." }
        : {}),
    };
  };
}
