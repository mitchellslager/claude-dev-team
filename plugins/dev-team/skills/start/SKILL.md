---
name: start
description: Start several Jira tickets in parallel, one Lead session per ticket, each in its own git worktree. Use when the user hands over more than one ticket (`/dev-team:start ABC-101 ABC-102`).
argument-hint: <JIRA-KEY> [JIRA-KEY ...]
---

Start one session per ticket in `$ARGUMENTS`. You only launch them: each session runs `/dev-team:ticket <KEY>` on its own and asks the user for its own plan approval.

## Steps

1. **Check.** Confirm this is a git repository and list the keys you will start. Keys with a session already running for them (a worktree or branch named after the key) are skipped and named to the user.
2. **Launch** each ticket, in this order of preference:
   - **Claude desktop app**, when a tool to start a new session is available: start one session per ticket with its own worktree, the prompt `/dev-team:ticket <KEY>`, and the key as its title. Starting them is what the user asked for.
   - **Terminal**: give the user one command per ticket to run in its own terminal tab, each in its own code block:
     ```bash
     claude -w <KEY> -n <KEY> "/dev-team:ticket <KEY>"
     ```
3. **Queue the rest.** For each ticket you do not start now (a later batch, or waiting on another ticket), write a board entry so it shows in the Backlog column of `/board`: `~/.claude/dev-team/board/<repo-folder-name>__<KEY>.json` with
   ```json
   { "key": "<KEY>", "title": "<summary>", "phase": "queued", "note": "<why it waits>", "project": "<repo-folder-name>", "cwd": "<repo root>", "updatedAt": <epoch ms>, "runs": 0, "running": 0, "fixRounds": 0, "tokens": 0, "planDone": 0, "planTotal": 0 }
   ```
   The ticket's own session overwrites the entry once it starts.
4. **Report** which tickets started, which are queued and how. Point the user at `/board` for the overview across all ticket sessions.

## Before many at once

Each ticket costs roughly what one Lead flow costs, and they share the user's rate limits. When the user starts more than four, say so once and suggest starting in batches. When the project's QA runs the app or a database, check the project's CLAUDE.md for how parallel worktrees avoid port and data clashes, and warn the user when it says nothing.
