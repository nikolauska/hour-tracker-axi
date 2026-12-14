import type { AxiCliCommand } from "axi-sdk-js";
import { parseCommand } from "../args.js";
import { validation } from "../errors.js";
import { loadState, type Deps } from "../state.js";
import { periodFlags, range, normalizeMonth } from "../period.js";
import { projectName } from "../blocks.js";
import { addDays, clock, duration, localMidnight, dayKey } from "../time.js";

export const BLOCKS_HELP = [
  "usage: hours-axi blocks [--day <day> | --last-month | --month [YYYY-MM] | --from <day> --to <day>] [--project <name>] [--all]",
  "flags:",
  "  --day <day>: Local day to list; defaults to today",
  "  --project <name>: Limit to one project. Report date flags are accepted. Each local day has its own credited share.",
  "  --all: Also list dropped blocks, marked dropped: true, so they can be restored",
  "notes:",
  "  time is the block's credited share: overlap with another project's block is split evenly",
  "  manual: true marks blocks added with `hours-axi add`",
  "",
].join("\n");

export function blocksCommand(deps: Deps): AxiCliCommand<undefined> {
  return (args) => {
    const { positionals, flags } = parseCommand("blocks", normalizeMonth(args), {
      ...periodFlags,
      project: { type: "string" },
      all: { type: "boolean" },
    });
    if (positionals.length)
      validation(`unexpected argument: ${positionals[0]}`, "Run `hours-axi blocks --help`");
    if (!Object.keys(periodFlags).some((k) => flags[k] !== undefined)) flags.day = "today";
    const [from, to] = range(flags, deps.now());
    const state = loadState(deps);
    const project =
      flags.project === undefined ? undefined : projectName(state.settings, String(flags.project));
    const scope = from === to ? { day: from } : { range: { from, to } };
    const byId = new Map(state.blocks.map((b) => [b.id, b]));
    const pieces = state.allocations
      .filter((a) => a.day >= from && a.day <= to)
      .map((a) => ({ day: a.day, block: byId.get(a.blockId)!, ms: a.ms, dropped: false }));
    if (flags.all) {
      for (const block of state.dropped) {
        for (
          let day = dayKey(Math.max(block.start, localMidnight(from)));
          day <= to && localMidnight(day) < block.end;
          day = addDays(day, 1)
        ) {
          pieces.push({ day, block, ms: 0, dropped: true });
        }
      }
    }
    const rows = pieces
      .filter((p) => project === undefined || p.block.project === project)
      .map(({ day, block: b, ms, dropped }) => ({
        ...(from === to ? {} : { day }),
        id: b.id,
        project: b.project,
        start: clock(Math.max(b.start, localMidnight(day))),
        end: b.end >= localMidnight(addDays(day, 1)) ? "24:00" : clock(b.end),
        time: duration(ms),
        note: b.notes.join("; ") || "(none)",
        ref: b.refs.join(", ") || "(none)",
        manual: b.manual,
        ...(flags.all ? { dropped } : {}),
      }));
    if (!rows.length)
      return {
        ...scope,
        blocks: `0 ${flags.all ? "blocks, dropped or not," : "blocks"} on ${from === to ? from : from + " to " + to}`,
      };
    return {
      ...scope,
      blocks: rows,
      help: [
        'Run `hours-axi edit <id> --start HH:MM --end HH:MM --note "<text>" --project <name>` to fix a block (only when the user asks)',
        "Run `hours-axi drop <id>` to exclude a block from reports (only when the user asks)",
        ...(flags.all
          ? [
              "Run `hours-axi restore <id>` to count a dropped block again (only when the user asks)",
            ]
          : []),
      ],
    };
  };
}
