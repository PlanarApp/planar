---
title: Time machine
description: A project and a task at a past moment, Restore, While you were away
---

# Time machine

## The project in the past

In a project's List and Board, the clock button on the view toolbar turns on the past mode. A bar appears under the toolbar, "Past: <date> · read-only", with a slider over the last 30 days (15-minute steps) and an exact date and time field. The view shows the project's tasks at that moment: statuses, assignees, labels, titles and order.

- The past is read-only: dragging, creating, editing, the context menu and the view's hotkeys are off. A click on a task opens its card with the History tab at the same moment.
- "Now" returns to the present. Going to another project or view (Table, Calendar) leaves the past too.
- Only tasks of projects you can access now are shown: a task later moved to a project closed to you is not shown in the past.
- The limit is the retention of the server change log (30 days). The server refuses an earlier moment.

### Offline

Without a connection the state is computed from the device's data. The device keeps task history since the last full data load; for an earlier moment the view is replaced by a "no history for that moment" message. Offline, the task order is the current one and deleted tasks do not come back: that data lives on the server only.

## A task in the past and Restore

The History tab of a task card: a slider over the task's whole life (from creation to now, without the 30-day limit). Below it, the fields that differed at that moment: title, status, assignees, labels, priority, due, start, project, as "then → now".

Each differing field has a Restore button: an ordinary task change (it goes to the history, others see it). The notification has Undo, which puts back the value from before the click. The project is not restored by the button (projects have different statuses); the status only when the task was in the same project then.

## While you were away

If you have not opened Planar for longer than the threshold (8 hours by default), a banner appears at the bottom left on entry: "While you were away — tasks changed: N". Show opens the replay:

- a summary: how many tasks were created, closed, moved (another status or project) and how many people took part;
- other people's changes grouped by task in the order of the first change; your own are not shown;
- back, play/pause and next buttons and a rewind slider; Open goes to the task.

The banner closes with the cross. To open the replay by hand, use the "While you were away" command in the palette (Cmd/Ctrl+K): since the start of the last absence or for the last day. The threshold is set in the profile → Notifications (2–48 hours or Never) and is kept in this browser. The replay works offline too, from the device's data.

## API

`GET /api/v1/projects/{id}/history?at=<ISO>` and the MCP tool `project_history {id, at}` (a `read` token): the project's tasks at `at` with `assigneeIds`, `labelIds` and `key`, in the order of that moment; `from` is the earliest available moment. Older than 30 days: `400 invalid_request`; a foreign or hidden project: `404`.
