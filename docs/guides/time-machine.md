---
type: guide
status: active
module: core
updated: 2026-12-30
summary: Time machine (PLNRAPP-931) — a project and a task at a past moment, Restore, While you were away; how the state is reconstructed from activity and the changes journal
related: ["docs/guides/mcp.md", "docs-site/en/time-machine.md"]
---

# Time machine

User-facing description: `docs-site/en/time-machine.md` (ru: `docs-site/ru/time-machine.md`). This guide covers how it works.

## Reconstruction

The state at a moment `T` is the current state with the task journal after `T` undone — `stateAt` in `packages/shared/src/history.ts`, the same code on the server and in the browser.

- `activity` (kept without a limit) holds `[old, new]` for every changed task field, `assignee_added/removed`, `label_added/removed`, `created`, `deleted`. Events after `T`, newest first: `updated` puts back the old values, assignee and label events are reversed, `created` removes the task (it did not exist yet).
- `rank` is not written to `activity`, and a deleted task has no row to undo from. Both come from the `changes` journal (full rows after every write, `CHANGES_DAYS` = 30): the last journal row of a task at or before `T` is its exact state then (`put`) or its absence (`del`). Without such a row (the task did not change in the 30 days before `T`) the order is the current one.
- No periodic snapshots: a snapshot table would duplicate `changes` for the same result.

## Server

`GET /api/v1/projects/{id}/history?at=<ISO>` = MCP `project_history` (C-ext operation in `apps/api/src/rest/ext/tasks.ts`, `projectHistory` in `tasks.service.ts`):

1. the project must be visible to the user now (`visibleProject`, 404 otherwise); `T` older than `CHANGES_DAYS` → `400 invalid_request` (`from` = now − 30 days; `activity` itself reaches further, the limit keeps rank and deleted tasks honest);
2. tasks of the project now + `activity` after `T` of those tasks, of tasks deleted in the space and of tasks moved out of the project (`changes->'projectId'->>0 = project`); index `activity(created_at)` (migration `0110_activity_created_at`);
3. tasks moved out to projects the user cannot see now are dropped entirely;
4. `changes` snapshots at or before `T` for these tasks; `projectStateAt` keeps the tasks of the project not archived at `T`.

Answer: `{at, from, tasks}` — task rows with `assigneeIds`, `labelIds`, `key`, `description: null`, sorted by the rank of then.

## Web

- `apps/web/src/history/past.ts` — `pastAt` (the moment of the project screen, null — now), `loadProjectPast` (server; a network error → `localProjectPast` over the replica), `PAST_TASKS`/`withPast` (List and Board take the past tasks from the project screen instead of the live ones).
- Offline: the replica receives `activity` through pull since its bootstrap (`activity` is not in the bootstrap); `_meta.bootstrapAt` marks that moment. `T` earlier → `{error: 'offline'}`, the screen shows a message instead of the view. Offline there are no `changes` snapshots: current order, deleted tasks are not shown.
- `ProjectScreen.vue` — the clock button (List and Board only), `TimeBar.vue`, read-only: capture handlers on the view container stop pointer, mouse, click, key, drag and context-menu events; a click on `[data-task]` opens the task; window hotkeys of the views are stopped while the past is shown (inputs and dialogs are not affected).
- `TaskHistory.vue` — the task card tab «История»: `GET /api/tasks/:id/activity` (the full history; offline — the replica since bootstrap), `stateAt` over one task, «Вернуть как было» = `updateTask` / `setAssignees` / `setLabels` with «Отменить» in the toast. The project is not reverted; the status — only when the task was in the same project then.
- «Пока тебя не было» — `away.ts`, `AwayReplay.vue` (mounted in `AppShell`): `planar.lastSeen` in localStorage is updated every minute while the tab is visible; on start and on return to the tab an absence longer than `planar.awayHours` (default 8, 0 — off; Profile → Notifications) shows the banner. The replay reads the replica's `activity` after that moment, others' actions only, grouped by task (`groupAway`: created, closed — a status of category done/cancelled, moved — another status or project). The command «Пока тебя не было» in Cmd+K opens it since `planar.lastAway` or for the last day.

## Tests

`packages/shared/test/history.test.ts` (stateAt), `apps/api/test/mcp/ext-tasks.test.ts` (REST/MCP, PARITY, rights, range), `apps/web/src/history/__tests__/` (replica, server fallback, project screen, task history and Restore, away).
