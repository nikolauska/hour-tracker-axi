import type { AxiCliCommand } from "axi-sdk-js";
import { parseCommand } from "../args.js";
import { eventsPath, loadSettings } from "../config.js";
import { notFound, validation } from "../errors.js";
import { requireTask, selectSession, tasksOf, taskSwitches } from "../tasks.js";
import { kinds, appendEvent, readEvents, type NoteEvent } from "../events.js";
import { detectProject } from "../project.js";
import { anchorOf, blockForNote, projectName } from "../blocks.js";
import { findBlock, stateFrom, type Deps } from "../state.js";

export const NOTE_HELP = [
  'usage: hours-axi note "<what>" [--ref <ticket>] [--block <id>] [--project <name>]',
  '       hours-axi note "<what>" [--task <id>] [--kind <kind>] [--ref <ticket>] [--session <id>]',
  "flags:",
  "  --task <id>: Internal task history only, separate from block notes. Defaults to progress.",
  "  --kind <kind>: intent, progress, finding, outcome, blocked or decision. Uses the selected task when --task is omitted.",
  "  --session <id>: Select a session for --kind when several are active.",
  "  --ref <ticket>: Ticket or issue id shown next to the note in reports, e.g. ABC-123",
  "  --block <id>: Label a specific block (ids from `hours-axi` or `hours-axi blocks`) instead of the current one",
  "  --project <name>: Repo or report name the note belongs to; defaults to the current directory's project",
  "notes:",
  "  Run it when you start a task or its direction changes, and once at the end with a one-line summary",
  "  Keep secrets out of all notes. Plain notes appear in daily reports, typed notes in internal task history and --detail",
  "  Without --block a plain note joins the current block of this project; repeating the same text is a no-op",
  "",
].join("\n");

export function noteCommand(deps: Deps): AxiCliCommand<undefined> {
  return (args) => {
    const { positionals, flags } = parseCommand("note", args, {
      task: { type: "string" },
      kind: { type: "string" },
      session: { type: "string" },
      ref: { type: "string" },
      block: { type: "string" },
      project: { type: "string" },
    });
    const text = positionals.join(" ").trim();
    if (!text) validation("note text is required", 'Run `hours-axi note "<what>"`');

    const blockId = flags.block as string | undefined;
    // Read once; blocks are only built before the write when a --block id needs checking.
    const settings = loadSettings(deps.env);
    const events = readEvents(eventsPath(deps.env));
    if (flags.task !== undefined || flags.kind !== undefined || flags.session !== undefined) {
      const hint = "Run `hours-axi note --help`";
      if (
        blockId ||
        (flags.task !== undefined && (flags.session !== undefined || flags.project !== undefined))
      )
        validation("choose either a task id or a session, without --block", hint);
      const kind = kinds.find((k) => k === (flags.kind ?? "progress"));
      if (!kind) validation("unknown note kind", hint);
      const state = stateFrom(settings, events);
      const tasks = tasksOf(state);
      let id = flags.task as string | undefined;
      if (id === undefined) {
        const project = flags.project
          ? projectName(settings, String(flags.project))
          : projectName(settings, detectProject(deps.cwd).project, deps.cwd);
        const session = selectSession(
          state,
          project,
          deps.now(),
          (flags.session as string | undefined) ?? deps.env.HOURS_AXI_SESSION_ID,
        );
        id = session && taskSwitches(tasks, events).get(project)?.get(session)?.at(-1)?.task;
      }
      if (!id) validation("no selected task", "Run `hours-axi task list` and specify --task <id>");
      requireTask(tasks, id);
      appendEvent(eventsPath(deps.env), {
        v: 1,
        type: "task",
        action: "note",
        id,
        ts: new Date(deps.now()).toISOString(),
        kind,
        text,
        ref: flags.ref as string | undefined,
      });
      return { task: id, kind, noted: text };
    }
    const target = blockId ? findBlock(stateFrom(settings, events), blockId) : undefined;
    if (blockId && !target) {
      notFound(`no block ${blockId}`, "Run `hours-axi blocks` to list block ids");
    }
    const anchor = target && anchorOf(target);
    const explicit = flags.project as string | undefined;
    const project = explicit ?? detectProject(deps.cwd).project;
    const cwd = explicit === undefined ? deps.cwd : undefined;
    const event: NoteEvent = {
      v: 1,
      type: "note",
      ts: new Date(deps.now()).toISOString(),
      project,
      ...(cwd ? { cwd } : {}),
      text,
      ...(flags.ref ? { ref: flags.ref as string } : {}),
      ...(blockId ? { block: blockId } : {}),
      ...(anchor ? { anchor } : {}),
    };
    appendEvent(eventsPath(deps.env), event);

    // Re-run the same matching rule buildBlocks used, limited to blocks that now hold this text,
    // so a repeated note ("Fix tests" again tomorrow) reports today's block, not the first one.
    const state = stateFrom(settings, [...events, event]);
    const block = blockId
      ? findBlock(state, blockId)
      : blockForNote(
          state.blocks.filter((b) => b.notes.includes(text)),
          projectName(state.settings, project, cwd),
          deps.now(),
          state.settings.idleGapMinutes * 60_000,
        );
    return {
      noted: text,
      project,
      // Notes are matched to blocks on read, so a note made before its block has two pings still lands.
      block: block?.id ?? "pending: joins the next block of this project that has activity",
    };
  };
}
