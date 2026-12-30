---
type: guide
status: active
module: radar
updated: 2026-12-30
summary: Risk radar (radar module) — signals of stuck and burning work, their rules and thresholds, «Not important», the daily digest, REST/MCP
related: ["docs/guides/mcp.md"]
---

# Risk radar

The risk radar (data module `radar`, PLNRAPP-935) finds what is stuck or burning in a project before it becomes a
missed deadline. It is turned on per project in **Project settings → Modules** (new projects get it with the other
data modules). The feed is computed on the server from the project's data at every request; nothing is cached.

## Where it is shown

- **My work → My day**: the «Risk radar» block above the day's list — the signals of the level's projects with the
  module on. «Refresh» recomputes the feed (the digest by the button).
- **Daily digest**: at 9:xx in the user's time zone (profile; unknown — UTC), once a day, a `risk_radar`
  notification with the counts by kind, if the user has signals in projects whose setting «Morning digest» is on.
  It goes to push and, by the user's mail setting «notifications by e-mail», to e-mail (email module).
- **Chat** (optional): the project's digest into a channel chosen in the settings — once a day at 9:xx in the time
  zone of the admin who saved the settings, on their behalf. Only an open channel of the project's space; a project
  with its own member list (`custom`) cannot send to a space-wide channel. Dismissals are personal and do not apply.

Only projects the user has access to are in the feed (the project access rule `project_role`, PJ-11).

## Signals

Every signal has `facts` — the data it fired on (dates, counts, task keys), shown under «Data» in the block — and a
`fingerprint`, the part of the facts that matters. The rules are pure functions in `modules/radar/shared`
(`evaluate`), so a signal is reproducible from its facts.

| Kind | Fires when | Default thresholds | Fingerprint |
|---|---|---|---|
| `stale` — no movement | a task in an «in progress» status has no activity (any change or comment) for N days | 5 days | last activity |
| `overdue` | an open task's due date is before today (user's zone) | — | due date |
| `blocking` — blocks others | an open task blocks at least N open tasks over the chain of `blocks` links (cycles are safe) | 2 | blocked tasks |
| `milestone` — at risk | a milestone (goals module) is at most N days away and has at least M open tasks; passed milestones up to 14 days back are included | 7 days, 3 tasks | date and open count |
| `overload` | an assignee's open tasks of the project due within 7 days: estimates (time module) above the weekly capacity (workload module, default 40 h); without estimates — more than N tasks. Needs the workload module | 10 tasks | hours/capacity or count |
| `reopens` — more reopens | tasks reopened (done → back to work) in the last 7 days: at least N and more than in the 7 days before | 3 | both counts |
| `tone` — tension in comments | the AI rated the last 3 days of comments of an open task at least N of 10 | off, 7 | the rated comments |

Open = status category not `done` / `cancelled`, not archived.

### AI tone

Off by default. It works only when the project has the setting «tension in comments» on **and** the `ai` module on
(and AI is on in the workspace). Once a day the ai module (job `ai.radar.tone`) sends up to 30 tasks with their recent
comments (up to 10 per task, bots excluded) to the project's LLM connection and stores the scores in `radar_tone`;
the call is an `ai_runs` row of kind `radar_tone`, so the project's daily AI limits apply. Assessments older than two
days are ignored. Turning the module or the setting off hides the signal at once.

## «Not important»

«Not important» hides a signal for the user only: the pair (signal key, fingerprint) is stored in
`radar_dismissals`. The signal does not come back while the fingerprint is the same; when its data changes (the due
date moved, another task got blocked, a new comment was rated) it comes back. The feed reports the number of hidden
signals (`hidden`).

## Quick actions

Open the task; Reassign (opens the task with the assignee picker); Move a week later (due date = today + 7);
Message the assignee (direct chat, chat module); Not important.

## Settings

Per project, changed by a project admin (the settings dialog in the block, or the API). Fields: `stale`, `staleDays`,
`overdue`, `blocking`, `blockingMin`, `milestone`, `milestoneDays`, `milestoneOpen`, `overload`, `overloadTasks`,
`reopens`, `reopensMin`, `tone`, `toneMin`, `notify`, `chatChannelId`. A partial update changes only the given fields.

## REST v1 and MCP

| REST | MCP tool | Access |
|---|---|---|
| `GET /api/v1/radar[?projectId=]` | `risk_radar` | read |
| `POST /api/v1/radar/dismiss` `{key, fingerprint}` | `dismiss_risk_signal` | write |
| `GET /api/v1/projects/{id}/radar-settings` | `get_radar_settings` | read, project member |
| `PUT /api/v1/projects/{id}/radar-settings` | `set_radar_settings` | write, project admin |

A signal in the feed: `key` (kind and object, e.g. `overdue:<taskId>`), `kind`, `projectId`, `taskId`, `userId`,
`facts`, `fingerprint`, `why` (the facts in words, Russian).

## Storage

Server-only tables of the module (not synced): `radar_settings`, `radar_dismissals`, `radar_digests` (marks of the
sent daily digests and AI passes, kept 7 days), `radar_tone`.
