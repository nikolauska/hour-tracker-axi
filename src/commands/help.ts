import { REVIEW_HELP, SEARCH_HELP } from "./query.js";
import { TASK_HELP } from "./task.js";
import { ADD_HELP } from "./add.js";
import { BLOCKS_HELP } from "./blocks.js";
import { DROP_HELP, EDIT_HELP, RESTORE_HELP } from "./edit.js";
import { NOTE_HELP } from "./note.js";
import { REPORT_HELP } from "./report.js";
import { SETUP_HELP } from "./setup.js";

// Agent-facing usage lives here, not in the skill, so it can't drift from what the CLI does.
const COMMANDS: Record<string, string> = {
  "(none)": "Show today's tracked time, the running block, and blocks without a note",
  "search <text> [--last-month]": "Search internal notes, links and historical blocks",
  "review [--last-month] [--customer]":
    "Find missing context and time that needs review before billing",
  "task <action>":
    "Find, start, resume or complete work across sessions. See hours-axi task --help",
  'note "<what>"':
    "Describe the work in the current block (agents: run at task start, on direction change, and at the end)",
  "blocks [--day <day>|--last-month] [--project] [--all]":
    "List blocks with ids, times, notes and refs; --all includes dropped ones",
  "report [--week|--last-week|--month [YYYY-MM]|--last-month|--day|--from --to] [--project] [--customer] [--billable] [--by] [--detail] [--format]":
    "Rounded hours per day and project, as TOON or pasteable CSV",
  "report pdf|work": "Write a customer PDF or hours-pdf work file locally with --out",
  "report save|show|diff":
    "Save a monthly customer report only when asked, read it or compare later corrections",
  "edit <id> [--start] [--end] [--project] [--note] [--ref]":
    "Correct a block (only when the user asks)",
  "drop <id>": "Exclude a block from reports (only when the user asks)",
  "restore <id>": "Undo a drop (only when the user asks)",
  "add --from HH:MM --to HH:MM [--day] [--project] [--note] [--ref]":
    "Add time no agent saw, like meetings (only when the user asks)",
  "setup claude [--remove]":
    "Install or remove the Claude Code hooks that record time (edits user settings; only when the user asks)",
};

const NOTES = [
  "Working time is recorded automatically by Claude Code hooks; there is no timer to start or stop",
  "Agents: check task list before creating a task. Resume existing work and record an outcome with note --kind outcome before task done",
  "Use note --kind intent at task start, --kind progress on changes, and --kind outcome for results",
  "Plain block notes end up in the user's hour report: plain outcome-focused words, a ticket id via --ref when there is one, no secrets",
  "A block is a stretch of activity in one session; pauses longer than the idle gap (default 15 min) end it",
  "task assign, billing changes, edit, drop, restore, add and setup change the user's hours or settings: run them only when the user asks",
  "Empty results say so with their scope, e.g. `0 blocks on <day>`",
  "Exit codes: 0 success, 1 operational failure, 2 invalid usage",
  "Run `hours-axi <command> --help` for a command's flags and notes",
];

const EXAMPLES = [
  "hours-axi",
  'hours-axi note "Fix login redirect loop" --ref ABC-123',
  "hours-axi report --week",
  "hours-axi report --last-month --detail",
  "hours-axi report --last-month --by task --format csv",
];

export function topLevelHelp(): string {
  return [
    "usage: hours-axi [command] [flags]",
    `commands[${Object.keys(COMMANDS).length}]:`,
    ...Object.entries(COMMANDS).map(([command, summary]) => `  ${command}: ${summary}`),
    `notes[${NOTES.length}]:`,
    ...NOTES.map((note) => `  ${note}`),
    `examples[${EXAMPLES.length}]:`,
    ...EXAMPLES.map((example) => `  ${example}`),
    "",
  ].join("\n");
}

const COMMAND_HELP: Record<string, string> = {
  review: REVIEW_HELP,
  search: SEARCH_HELP,
  task: TASK_HELP,
  setup: SETUP_HELP,
  add: ADD_HELP,
  edit: EDIT_HELP,
  drop: DROP_HELP,
  restore: RESTORE_HELP,
  report: REPORT_HELP,
  blocks: BLOCKS_HELP,
  note: NOTE_HELP,
};

export function commandHelp(command: string): string | undefined {
  return COMMAND_HELP[command];
}
