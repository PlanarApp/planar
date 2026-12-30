---
title: Natural-language commands
description: How to change many tasks with one phrase from the command palette, the preview, undo and the command service API
---

# Natural-language commands

One phrase instead of a dozen clicks: "move my overdue tasks to Friday", "set high priority on the selected", "split PRJ-12 into subtasks". AI turns the phrase into a plan of ordinary task changes; you review it and apply.

You need the `ai` module on in the project and an AI connection (Settings → AI). A command changes only tasks of projects with the module on.

## 1. Giving a command

1. Open the palette: `Ctrl+K` (`Cmd+K` on a Mac), on a phone — the search button in the header.
2. Type the phrase.
3. Pick the last item "Run as a command: «…»" (arrows and `Enter`, or a click).

AI sees the current project, the tasks selected in the list, you ("me", "my"), the members, statuses and labels of the project.

## 2. What a command can do

- **Filter and bulk change**: status, priority, due and start dates, assignees (set, add, remove), labels (set, add, remove), a move to another project. Filter by assignee ("my", "unassigned", a name), status, overdue, due date, labels, priority, title text, project. "These", "selected" — the tasks selected in the list.
- **New tasks** with fields: "create a task «Call the client» for tomorrow, assign Ivan".
- **Subtasks**: "split the task into subtasks" — AI makes up the parts, they are created as subtasks.
- **Relative dates**: "Friday", "next Monday", "tomorrow", "in 3 days", "a week later" (from each task's current due date), "end of month"; in Russian too. Planar computes the dates, not the model, by your local day.
- **Archive and delete** — only when the phrase asks for it.

## 3. Preview and confirmation

- Up to 3 tasks, no delete or archive — the command is applied at once, with "Undo" at the bottom.
- More tasks — a "Tasks to change: N" window with every change of every task ("Due date: 12/20 → 01/01") and the "Apply" button.
- Delete, archive, more than 20 tasks or a not fully clear command — the button must be pressed twice ("Confirm: N").
- AI does not run a command it does not understand — it asks a question instead. Names that matched nothing (status, person, label, project) are shown in the window; those changes are skipped.

## 4. Undo and history

The whole batch is applied as one action and undone the same way with "Undo" in the notification: dates, statuses, assignees and labels come back, created tasks go to the archive. A deletion can't be undone; an archive is undone only by a project admin — otherwise the window warns there is no undo.

The task history records the changes under your name, marked "· by command".

## 5. Permissions and limits

A command can do what you can do by hand: tasks of projects where you are a member (not a guest); deletion — project admins only; the server checks every change again. Each command is an AI call: its tokens and cost count in the project's daily limits and in "AI tasks" (kind "command"). AI switched off or a limit spent — the command does not run.

## 6. Command service (API)

[Voice control](/voice) and phone capture call the same service.

`POST /api/ai/commands/plan` (a session or a write token):

```json
{
  "text": "move my overdue tasks to Friday",
  "projectId": "<uuid of the current project>",
  "selectedTaskIds": [],
  "today": "2026-12-30"
}
```

The answer is `{"plan": {...}}`: `summary`, `items` (per task: `taskId`, `ref`, `title`, `changes` — `{field, from, to}`), `mutations` and `undo` (ordinary mutators `task.create`, `task.update`, `task.assign`, …), `undoable`, `confirm`, `reasons` (`delete`, `archive`, `many`, `unclear`), `auto`, `question`, `unknown`. The service changes nothing: the client applies `mutations` through sync marked `via: "command"`. Errors: `409` — no AI connection, AI switched off or a limit spent; `403` — the `ai` module is off in the project; `422` — the command touches more than 200 tasks.

MCP agents don't need the service: they are AI themselves and change tasks with `update_task`, `batch_update_tasks` and other tools.
