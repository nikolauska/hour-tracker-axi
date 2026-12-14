import { validation } from "./errors.js";
import type { State } from "./state.js";
import { taskAllocations } from "./task-report.js";
import { tasksOf } from "./tasks.js";
import type { Settings } from "./config.js";

export function customerFor(settings: Settings, project: string) {
  return Object.entries(settings.customers ?? {}).find(([, c]) =>
    c.projects.includes(project),
  )?.[0];
}

export function reportingScope(state: State, customer?: string, billable = false) {
  const customers = state.settings.customers ?? {};
  if (customer !== undefined && !Object.hasOwn(customers, customer))
    validation("unknown customer", "Check customers in config.json");
  const config = customer === undefined ? undefined : customers[customer];
  const settings = {
    ...state.settings,
    roundMinutes: config?.roundMinutes ?? state.settings.roundMinutes,
  };
  const tasks = tasksOf(state);
  function billing(project: string, id: string) {
    const owner = customerFor(settings, project);
    return (
      tasks.get(id)?.billable ??
      (owner === undefined ? undefined : customers[owner].defaultBillable)
    );
  }
  // Filter credited minutes, never raw sessions. Otherwise removing a project
  // would give its share of parallel time to the remaining customer.
  const selected = taskAllocations(state).filter(
    (a) =>
      (!config || config.projects.includes(a.project)) &&
      (!billable || billing(a.project, a.task) === true),
  );
  const merged = new Map<string, State["allocations"][number]>();
  for (const a of selected) {
    const key = a.day + "\0" + a.blockId;
    const entry = merged.get(key) ?? { day: a.day, project: a.project, blockId: a.blockId, ms: 0 };
    entry.ms += a.ms;
    merged.set(key, entry);
  }
  return {
    state: { ...state, settings, allocations: [...merged.values()] },
    selected,
    billing,
    config,
  };
}
