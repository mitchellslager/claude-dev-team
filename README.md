# claude-dev-team

A Claude Code plugin marketplace with an orchestrated team of agents. You talk to one **Lead**; the Lead plans, delegates and holds the quality gates.

| Agent | Role | Model | Writes code |
|---|---|---|---|
| `dev-team:lead` | Main session agent. Clarifies, delegates, reports | your session model | planning files only |
| `dev-team:architect` | Explores and writes a plan with tasks and acceptance criteria | opus | plan only |
| `dev-team:engineer` | Implements one task, runs checks, self-reviews | inherit | yes |
| `dev-team:reviewer` | Spec compliance, then code quality. Read-only | opus | no |
| `dev-team:qa` | Verifies acceptance criteria with real evidence | sonnet | tests only |

The design borrows from [BMAD](https://github.com/bmad-code-org/BMAD-METHOD) (file-based hand-offs between roles), [Superpowers](https://github.com/obra/superpowers) (a fresh implementer per task, spec review before quality review) and [MetaGPT](https://github.com/FoundationAgents/MetaGPT) (the role split).

## Flow

```
user ─► Lead ─► Architect ─► plan ─► user approves
                 │
                 └─► per task: Engineer ─► Reviewer ─┐
                               ▲                      │ CHANGES_REQUESTED (max 3 rounds)
                               └──────────────────────┘
                 └─► QA ─► Lead reports
```

Small, unambiguous changes skip the Architect (quick flow).

## Tickets, in parallel

One ticket is one Lead session in its own worktree, on its own branch.

| Command | What it does |
|---|---|
| `/dev-team:ticket ABC-123` | Fetches the Jira ticket (or a local `tickets/ABC-123.md` / `.dev-team/tickets/ABC-123.md`), creates `feature/ABC-123-<slug>`, runs the Lead's flow with the plan approval gate, commits each approved task on that branch and writes a report to `.dev-team/reports/ABC-123.md`. It never pushes or changes Jira on its own: it proposes those and asks. |
| `/dev-team:start ABC-101 ABC-102` | Starts one ticket session per key, each in its own worktree (desktop app), or prints one `claude -w <KEY> …` command per ticket for the terminal. |
| `/board` | A Trello-style board of every ticket on this machine, per project: *Backlog*, *In progress*, *Needs you* and *Done*. Each card shows the phase, the open question or note, task progress, what running agents do now, runs, fix rounds and tokens. Cards without activity for 6 hours turn grey; quiet and done cards can be hidden. Open it in any session where the plugin is enabled. |

The ticket skill makes any session act as the Lead, so a project does not need `"agent": "dev-team:lead"` for it.

## Dev Team pane

The `dev-team` plugin ships a pane that follows the team live, in the Claude desktop app and the fullscreen terminal. It opens by itself when the Lead dispatches its first agent, or with `/team`. It shows:

- totals: runs, running agents, fix rounds (reviews with `CHANGES_REQUESTED`) and tokens
- the plan's progress: ticked tasks in the file the ticket names (`plan` in `.dev-team/ticket.json`, such as a spec-kit `tasks.md`), else in the newest `.dev-team/plans/*.md`
- one row per agent run: role, task, duration, tool calls, tokens and outcome (`APPROVED`, `CHANGES_REQUESTED`, `DONE`, `BLOCKED`, QA pass/fail)
- what running agents are doing right now
- click a row for its brief and report

The pane is a mod (`plugins/dev-team/hooks/register.tsx`) and only sees the session it runs in, from the moment the plugin loaded.

## Plans and spec-kit

By default the Architect writes plans to `.dev-team/plans/` (kept out of git via `.git/info/exclude`).

In a repository with a `.specify/` directory, the Lead works with [GitHub spec-kit](https://github.com/github/spec-kit) instead: it reads [`reference/speckit.md`](plugins/dev-team/reference/speckit.md), which maps the spec-kit phases onto the roles, and the board counts the feature's `tasks.md`. Other repositories never load that file. Nothing to enable.

## Install

```bash
claude plugin marketplace add mitchellslager/claude-dev-team
claude plugin install dev-team@dev-team-marketplace
```

The marketplace source can be a GitHub `owner/repo` shorthand or any git URL; private repositories work with your own git credentials. For local development, add the checkout instead: `claude plugin marketplace add ./claude-dev-team`. Edits then apply on the next session or after `/reload-plugins`.

## Use it in a project

Add to the project's `.claude/settings.json`:

```json
{
  "agent": "dev-team:lead"
}
```

Every session in that repository now starts as the Lead. Without this setting the project behaves as before; you can still start a single session with `claude --agent dev-team:lead`.

Project knowledge (build and test commands, architecture, conventions) belongs in the project's `CLAUDE.md` or `AGENTS.md`: every agent reads it.

## Customise per project

Put project-specific instructions in the project's `CLAUDE.md` or `AGENTS.md`; the agents follow them over their own prompts. Plugin agents are namespaced (`dev-team:engineer`), so a project agent named `engineer` does not replace them. Change a role for every project in this repository instead.

## Develop

```bash
claude plugin validate .
claude plugin validate ./plugins/dev-team
claude plugin test ./plugins/dev-team
```
