# What is recorded

hours-axi records the minimum it needs to work out time per project. Everything stays on your machine.

## Stored for each activity moment

- the time
- the agent session id
- the kind of moment (session start or end, prompt sent, tool finished, turn finished)
- the working directory, the repo name worked out from it, and the current git branch

## Stored when you or the agent act

- notes, with an optional ticket id
- corrections: edits, drops, and time you added by hand

## Never stored

Prompts, the agent's replies, tool input or output, file contents, and transcripts are never read into the record. They do pass through the hook as the host delivers them, but they are discarded.

## Where it lives

The record lives in `~/.local/share/hours-axi/` (or `$XDG_DATA_HOME/hours-axi/`). It is outside every repo, so it never shows up in a project's git status. Nothing is sent anywhere. Task reports can also show task ids, titles, status and descriptions. Detailed reports include internal task notes and block ids. Review these locally before sharing anything with a customer.

Directory paths and branch names can say more than you might expect, like a client's name. They stay in the local record and never appear in reports, except for a ticket id like `ABC-123` taken from a branch name (see [How hours are counted](how-hours-are-counted.md#notes)). The `branchRefs` setting turns that off.

## Turning it off

`hours-axi setup claude --remove` stops recording. Deleting the data folder removes everything that was recorded.

## Task history

Starting a task saves its id, title, project, optional ticket, and the working directory when the project was detected. Starting and resuming can record a session id. Completions, customer descriptions and typed notes are separate timestamped events. Task notes are internal summaries, available through task history. They stay out of ordinary block notes and customer descriptions. Keep secrets out of both.

Task updates store category, billing choices and block assignments in the local log. Task links store just a PR number, commit hash or ticket id. Linking never contacts another service. The detailed report includes these references. Customer names and project lists live in local configuration.

## Saved reports

When explicitly requested, `report save --customer alpha --last-month` writes a local snapshot under `reports/alpha/YYYY-MM.json` in the data directory. It records the customer, billing scope, rounding settings, task descriptions, daily allocations, block ids and totals. It excludes internal notes and task titles. Saving never overwrites an existing month. Use `report show` with the same customer and month to read it even if the configuration changes. Use `report diff` to compare against current data. Changed lines appear as a removal and an addition.

## Customer exports

Use `hours-axi report pdf --customer alpha --last-month --out alpha.pdf` with Typst installed. It includes all tracked time by default. Use `--billable` to apply billing choices or `--saved` to reproduce a snapshot. Positive lines need customer-facing descriptions. Review project names and descriptions before sharing. Neither internal notes nor ticket ids are included.

For the existing hours-pdf template, use `hours-axi report work --customer alpha --last-month --out work.json`. The file already contains the daily task splits. Fill any blank descriptions before rendering. The separate renderer checks against current unfiltered hours and requires matching customer ids, project names and rounding steps. Use the built-in PDF command if filtered or saved hours differ from the live report. Neither export replaces an existing file.
