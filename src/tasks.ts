import { projectName } from "./blocks.js";
import type { State } from "./state.js";
import type { ActivityEvent, TaskEvent } from "./events.js";
import { notFound, validation } from "./errors.js";

export interface Task {
  id: string;
  project: string;
  title: string;
  ref: string;
  description: string;
  status: "active" | "done";
  category: string;
  billable?: boolean;
  history: TaskEvent[];
}

export function tasksOf(state: State) {
  const tasks = new Map<string, Task>();
  for (const e of state.events) {
    if (e.type !== "task") continue;
    if (e.action === "start") {
      tasks.set(e.id, {
        id: e.id,
        project: projectName(state.settings, e.project, e.cwd),
        title: e.title,
        ref: e.ref ?? "",
        description: "",
        status: "active",
        category: "",
        history: [],
      });
    }
    const task = tasks.get(e.id);
    if (!task) continue;
    task.history.push(e);
    if (e.action === "update") {
      if (e.billable !== undefined)
        task.billable = e.billable === "default" ? undefined : e.billable;
      if (e.category !== undefined) task.category = e.category;
    }
    if (e.action === "describe") task.description = e.text;
    if (e.action === "done") task.status = "done";
    if (e.action === "resume") task.status = "active";
  }
  return tasks;
}

export function requireTask(tasks: Map<string, Task>, id: string) {
  const task = tasks.get(id);
  if (!task) notFound(`no task ${id}`, "Run `hours-axi task list`");
  return task;
}

export function recentSessions(state: State, project: string, now: number) {
  // An ended session or one that moved to another project is no longer
  // a candidate, even while its earlier activity is inside the idle gap.
  const latest = new Map<string, ActivityEvent>();
  for (const e of state.events) {
    if (e.type !== "activity") continue;
    const age = now - Date.parse(e.ts);
    if (age < 0 || age > state.settings.idleGapMinutes * 60000) continue;
    const previous = latest.get(e.session);
    if (!previous || Date.parse(previous.ts) <= Date.parse(e.ts)) latest.set(e.session, e);
  }
  return [...latest.values()]
    .filter(
      (e) => e.event !== "SessionEnd" && projectName(state.settings, e.project, e.cwd) === project,
    )
    .map((e) => e.session);
}

export function selectSession(state: State, project: string, now: number, explicit?: string) {
  if (explicit?.trim()) return explicit;
  const sessions = recentSessions(state, project, now);
  if (sessions.length > 1)
    validation(
      "multiple recent sessions for this project",
      "Run `hours-axi task sessions` and specify --session <id>",
    );
  return sessions[0];
}

export function summary(task: Task) {
  const { id, project, title, ref, description, status } = task;
  return { id, project, title, ref, description, status };
}

// A completion clears only sessions still working on this task, never a later selection.
export function taskSwitches(tasks: Map<string, Task>, events: State["events"]) {
  const timelines = new Map<string, Map<string, { at: number; task?: string }[]>>();
  for (const e of events) {
    if (e.type !== "task") continue;
    const task = tasks.get(e.id);
    if (!task) continue;
    const sessions =
      timelines.get(task.project) ?? new Map<string, { at: number; task?: string }[]>();
    timelines.set(task.project, sessions);
    const at = Date.parse(e.ts);
    if (e.action === "done") {
      for (const changes of sessions.values())
        if (changes.at(-1)?.task === e.id) changes.push({ at });
    } else if ((e.action === "start" || e.action === "resume") && e.session) {
      const changes = sessions.get(e.session) ?? [];
      changes.push({ at, task: e.id });
      sessions.set(e.session, changes);
    }
  }
  return timelines;
}
