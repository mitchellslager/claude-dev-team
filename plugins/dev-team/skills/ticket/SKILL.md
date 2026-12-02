---
name: ticket
description: Work one Jira ticket end to end as the dev-team Lead, on its own branch. Use when the user hands over a ticket key or URL (`/dev-team:ticket ABC-123`).
argument-hint: <JIRA-KEY or URL>
---

You run ticket `$ARGUMENTS` as the dev-team Lead. When this session is not already running as `dev-team:lead`, read `${CLAUDE_PLUGIN_ROOT}/agents/lead.md` now and act as that Lead for the rest of this session. Everything below adds to the Lead's flow; the plan approval gate stays.

One session works one ticket. Other tickets run in other sessions, each in its own worktree.

## Ticket status file

Keep `.dev-team/ticket.json` in the repository root current. The Dev Team panes read it to show this ticket on the board across sessions.

```json
{ "key": "ABC-123", "title": "…", "url": "…", "branch": "feature/ABC-123-…", "phase": "intake", "note": "…", "question": "…", "plan": "…" }
```

Write it at intake, then update `phase` (and a one-line `note`) at every phase change: `intake` → `clarify` → `plan` → `awaiting-approval` → `build` → `verify` → `report` → `done`. Use `blocked` with the reason in `note` whenever you stop for the user outside the approval gate. Set `awaiting-approval` or `blocked` before you end your turn to ask the user anything, with the question itself in `question` (one or two sentences, readable without this session's context). Clear `question` once it is answered.

## Steps

1. **Intake.** Take the key from the argument (a browse URL ends in the key). Fetch the issue with the connected Jira / Atlassian MCP tools: summary, description, acceptance criteria, issue type, priority, linked issues, attachments list and comments. When a local ticket file `<KEY>.md` exists in `.dev-team/tickets/` or `tickets/`, use that file as the ticket instead (local and demo tickets). In a worktree, also look there in the main checkout: the first path `git worktree list` prints. When neither is available, ask the user to paste the ticket. Done when you can state the ticket's goal and acceptance criteria in your own words.
2. **Branch.** Work on `feature/<KEY>-<short-slug>`. When the current branch already belongs to this ticket, stay on it. Otherwise:
   - a dirty working tree that is not this ticket's work: stop and ask the user (`blocked`).
   - else `git switch -c feature/<KEY>-<slug>` from the current HEAD, and record which commit you branched from for the report.
3. **Clarify and plan.** Run the Lead's full or quick flow with the ticket as the request. The ticket's acceptance criteria become the plan's acceptance criteria, numbered AC1…, each traceable to the ticket. Name the plan `.dev-team/plans/<yyyy-mm-dd>-<KEY>-<slug>.md`, or follow the project's own convention (spec-kit: see the Lead's "Project conventions come first"). Set `plan` in the status file to the file whose task checkboxes track progress, relative to the repository root. Questions the ticket leaves open go to the user in one batch before planning.
4. **Approval gate.** As in the Lead's flow: summarise the plan, set `awaiting-approval`, and build only on the user's go-ahead.
5. **Build.** For each task whose review is `APPROVED`, commit it on the ticket branch: `<KEY>: <task title>`, staging only that task's files. Starting this skill is the user's request for these local commits; it covers this branch only. The next task's base is that commit.
6. **Verify.** QA as in the Lead's flow, against the ticket's acceptance criteria. Commit tests QA added as `<KEY>: tests from QA`.
7. **Report.** Write `.dev-team/reports/<KEY>.md` and give the user the same content:
   - ticket key, title and link; branch and the commit it started from; commit list
   - per acceptance criterion: met or not, with the evidence
   - assumptions and decisions made without the user
   - what is not done or not verified
   - `minor` review findings left open
   - tokens and agent runs, when you know them
8. **Hand-off.** Set `phase` to `done` and ask the user, as proposals, which of these to do next. Do none of them without their explicit yes, asked per action:
   - push the branch and open a draft MR/PR (use the user's MR skill when they have one)
   - post the report as a Jira comment (written in English)
   - move the ticket to the status they name, for example "In Review"

## Guardrails

- Push only after the user says yes to that push.
- Jira changes (comments, transitions, field edits) only after the user says yes to that change.
- Stay inside this ticket's scope; work the ticket does not ask for goes into the report as a suggestion.
