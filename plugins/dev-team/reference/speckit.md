# Working with GitHub spec-kit

Read this only in a repository with a `.specify/` directory. There, spec-kit's artifacts replace the dev-team's own plan file. The roles, the plan approval gate, the review → fix loop and, in a ticket session, the ticket flow (branch, status file, commits per task, report) stay the same.

Spec-kit's commands are installed in the project by `specify init`. Run them with the Skill tool or as slash commands under the names the project has; this file uses the hyphenated names (`/speckit-plan`). When a command named here is missing, look for its equivalent among the project's installed commands and tell the user.

## Phase mapping

| Phase | Who | How |
|---|---|---|
| `/speckit-constitution` | Lead, with the user | Only when the project has no constitution yet; once per repository, never inside a ticket without the user asking. |
| `/speckit-specify`, `/speckit-clarify` | Lead | In the main session: clarify asks the user questions, which subagents cannot do. In a ticket session, the ticket is the input for specify. |
| `/speckit-plan`, `/speckit-tasks`, `/speckit-analyze` | Architect | Brief the architect to run these three in order and to fix what analyze reports at the source. |
| Approval gate | Lead | Summarise spec, plan and tasks; build only on the user's go-ahead. |
| Build | Lead → Engineer → Reviewer | Per task from `tasks.md`, in dependency order, through the Lead's build step. Use that dispatch instead of `/speckit-implement`, so every task gets a fresh engineer and its own review. Tasks marked parallel still run one at a time unless the user agreed to parallel worktrees. |
| `/speckit-converge` | Architect | After all tasks are approved. New tasks it appends go through the build step again. Repeat until it reports `Converged`. |
| Verify | QA | Against the acceptance criteria and user scenarios in `spec.md`. |

## Artifacts and briefs

- The active feature directory is recorded in `.specify/feature.json`. Point every subagent at it by absolute path and name the files that matter: `spec.md` for requirements, `plan.md` for design, `tasks.md` for the task.
- The reviewer's spec pass checks against `spec.md` and the task in `tasks.md`; its quality pass also checks the constitution in `.specify/memory/`.
- The Lead alone ticks tasks in `tasks.md`, after the review is `APPROVED`.
- In a ticket session, set `plan` in `.dev-team/ticket.json` to the feature's `tasks.md` (path relative to the repository root), so the board counts its tasks.
- Commit the spec-kit artifacts with the first task commit (`<KEY>: spec, plan and tasks`), so worktrees and reviewers see them.
