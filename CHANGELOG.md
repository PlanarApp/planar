# Changelog

All notable changes are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added

- «My day» → «Plan my day»: the day's tasks laid out in the working hours around the meetings of an ICS calendar subscription (Google, Outlook, Yandex, Nextcloud), by estimate (or a default one, marked in the plan), priority, due date and the Workload capacity; drag a block or press ↑/↓ to pin it (the task's start date and time) and the rest is rebuilt; overload is shown with «For tomorrow» / «Clear due date». REST `GET /api/v1/me/day-plan`, `GET|PUT /api/v1/me/day-plan/prefs`, MCP `get_day_plan`, `get_day_plan_prefs`, `set_day_plan_prefs`. Migration `0108` adds the `day_plan_prefs` table.

## [0.16.0] - 2026-12-29

**Upgrade note.** A reverse proxy of your own in front of Planar (not the bundled Caddy) must pass `/.well-known/oauth-*` to the API, as it does `/mcp`, or Claude cannot connect over OAuth. Migrations `0100`–`0107` only add tables, columns and a trigger.

### Added

- MCP over OAuth 2.1: Claude (claude.ai, Desktop, mobile) connects `/mcp` as a custom connector without a token — discovery metadata, dynamic client registration, PKCE, refresh tokens, the «Connect …» consent screen; the connection is listed and revoked in «API tokens». Existing `plnr_…` tokens work as before.
- GitHub: connections to github.com with a personal token (stored encrypted) at the workspace, space and project level, inherited like GitLab ones; `github` is a project module.
- GitHub repositories are linked to a project in project settings (search over the connection's repositories, no duplicates, unlink).
- GitHub PRs and commits on tasks by the task key in the branch, PR title or commit message; the «GitHub» tab of the task card (hidden while there are no links), a one-off sync from project settings and the tab.
- GitHub sync in the background: a poller with a cursor and ETag requests that waits out the token's rate limit, and webhooks `POST /api/github/webhook/:id` (`push`, `pull_request`, checked by `X-Hub-Signature-256`) registered on link and removed on unlink.
- The AI agent works with a linked GitHub repository: `gh` in the agent image, a PR with auto-merge (`gh pr merge --auto`) when the project has no GitLab link.
- The «AI» tab of a task shows the number of running and waiting AI runs; «in queue» and the counter update by a WebSocket signal instead of polling.

### Changed

- Quick task creation (global «+», a board column, a list row, subtasks) uses the task card's date picker: «Today» / «Tomorrow», start, due, time, reminder.
- List on a narrow desktop: columns (Git and AI included) take the width of their content for the filtered tasks; rows become cards when the title has less than 160 px.
- Sidebar on touch: a swipe scrolls, spaces, projects and favourites are dragged only after a long press; the mouse drags at once as before.

### Fixed

- Deleting a space with projects from the sidebar menu deletes it with its projects and tasks after a confirmation (before, nothing happened).
- The sidebar no longer fails to open with «Cannot access … before initialization».
- Completed tasks no longer flash for a moment when switching between lists.

## [0.15.0] - 2026-11-26

**Upgrade note.** Migration `0094_gitlab_servers` drops `gitlab_connections.base_url` and `token_enc` (moved to GitLab servers). If the upgrade fails, the automatic rollback to 0.14.0 runs on the new schema and its GitLab integration stops working: restore the backup made by `upgrade.sh` instead (see «Restore» in the deploy guide).

### Added

- Two-factor authentication (TOTP, backup codes, passkeys) and the app lock — «on every open» and «on idle» (with a 10 s countdown); «Lock» in the user menu; the locked app shows only the unlock form.
- Task dates: an optional time for the start and due date (REST/MCP, date picker, bulk actions), «remind N minutes before» (10 by default) with `due_soon` / `due_now` notifications.
- Import from Plane over its API: tasks and comments with formatting, attachments and images in text, Plane pages into the «Docs» module; trust of a self-signed certificate by its fingerprint.
- GitLab connections by level: several workspace connections, a space and a project inherit, pick the parent's or their own; repository links and GitLab calls go through the connection.
- AI connections: a list of connections in the workspace; a space and a project inherit, pick the parent's or their own.
- Space members: inherited from the Workspace or an own list (REST/MCP `set_space_members_mode`); «Sign in as» and «Remove» in the member row menu.
- Automations: export and import of rules as portable JSON (natural keys instead of ids, unbound fields empty, an imported rule starts disabled, import preview).
- Task time: the estimate next to the tracked time, coloured as it nears and exceeds the estimate.
- Task merge is recorded in the history of both tasks.
- One selection menu in editors: formatting, slash-command blocks and «to task / subtask».
- «About»: the app and version at the bottom of the sidebar, links to the site, GitLab and GitHub, the data size on the device, collapsed version history.
- Replica storage is requested as persistent after sign-in; out of space — the status «Low storage on device» instead of an error, the edit queue is still sent.
- Sidebar: spaces and the projects of a space are dragged to change their order — the order is shared by everyone; a space is moved by its admin, a project by its admin.
- Moving a project to another space — the project menu «Move to space» in the sidebar, REST `POST /api/v1/projects/:id/move` and MCP `move_project`. Statuses, labels, fields, tasks with comments, files and time, module rows go along; task keys stay. People who are not members of the new space lose their project role, assignments and watching; a subtask in another project of the old space is cut off.
- Bulk move of tasks to a project of any space — «Move to project» in the bulk action bar; the status of the same name (else the same category) is kept, subtasks go along. REST/MCP: `projectId` in `PATCH /api/v1/tasks/:task` (`update_task`) and in the `patch` of `batch_update_tasks`.

### Changed

- Faster start: a warm PWA start shows the screen at once for a known user (not with the app lock or required 2FA), a lean first sync without task descriptions (loaded in a second phase, resumable), pull in pages, WebSocket pokes only to the affected users, the task form opens in one frame, a loading screen with the logo before Vue mounts.
- Fewer network requests: debounced task history, the AI indicator only for the open task.
- Workspace settings: the «Settings» tab of «All» (`/settings` leads there, admins only); automations, forms and templates are set up in project and space settings; the «Projects» tab of a space is gone (projects are managed in space settings).
- «My day», the «Subtasks» tab and the List share one list with «View» settings; «My day» has «Today / Tomorrow / Later» sections and «All to tomorrow».
- Dates: past in red, today in green, future in the text colour; start and due each in its own colour; «Today» and «Tomorrow» always in the due picker.
- List without column headers; Board: sorting, key, label names and fields in the «View» menu; labels as an icon, with names on demand.
- Task context menu and the «…» menu are the same: fields open the form pickers, archive with «Undo», delete with a confirmation.
- Roles: the instance role caps the workspace role (a guest stays a guest), only the owner creates and assigns admins, leaving the Workspace removes from spaces and projects with own members; an instance admin sees and manages all spaces; project update/archive/delete need a project admin; the UI does not offer what is not allowed.
- Dependencies: NestJS 12, AI SDK 7, nodemailer 10, web-push 4, `@lucide/vue` instead of the deprecated `lucide-vue-next`, updates within major versions (fastify, vite, vue, tiptap, hocuspocus, dexie, pg-boss).

### Fixed

- Due reminders fire once per trigger: a deleted notification no longer comes back every 15 minutes (every minute with push).
- Signing in as another user on a device clears the previous replica before any screen is shown; their unsent edits are kept only after a dialog. Clearing the replica in one tab stops sync in the others.
- A hidden tab is not reloaded for an update while text is typed; the fallback cache reset no longer runs offline (the app opened offline again).
- A subtask can no longer be created or moved under an archived task (the nightly archive purge deleted it with the parent).
- Moving a task or page between projects of one space when one is custom no longer leaves a «ghost» for people who cannot see the new project.
- Deleting a space with members' personal views no longer fails with forbidden.
- The digest skips archived tasks and tasks of projects the assignee cannot access.
- A parallel push of the same client no longer applies mutations twice.
- REST/MCP import with the import module off returns `module_disabled`.

### Security

- Handoff accepts only a one-time handoff token: an MFA/setup/locked session can no longer become a full one bypassing 2FA; the handoff token is not accepted as a cookie.
- Sign-in, 2FA and passkey attempts are counted before the secret is checked, so parallel requests cannot bypass 10 attempts a minute; a TOTP step or backup code is spent by a conditional update — of two parallel requests with one code only one passes.
- An icon `file:<sha>` of a space, project, template or workspace may be only one's own upload or one already used in that space (it could open another user's private file).
- A saved AI key is sent only to the same provider and address; the agent's AI proxy uses the connection's model, not the one sent by the agent.
- Push connects to the endpoint address checked by `safeAddress`, without a second DNS lookup.
- A custom project hidden from the caller gives no access (not the space role); the automation run log of a custom project is visible only to its members; other users' email is hidden from an instance guest.

## [0.14.0] - 2026-11-24

### Added

- harness-retro: an obviously useful edit of an existing instruction goes in at once and the admin gets the diff (new actions and rules still wait for the admin's decision); an edit of an instruction changed meanwhile is carried over onto the current text by the AI instead of failing; weekly (and by hand — the engine monitor, «Harness rules optimization») a pass over the whole pack shortens it and removes duplicates and contradictions. Any reply or @ai in a proposal's subtask goes to the retro, a decided proposal opens again. The retro edits only the pack's pages in the tracker, never the repository.
- Task comments: photos and any files attach to a comment, a reply and an edited comment — the paperclip button, drag & drop onto the comment field, paste (Ctrl+V of a screenshot); each file uploads at once with progress and can be cancelled. Photos (`image/*` the browser can show) are thumbnails: a click opens a gallery of the comment's photos with flipping (arrows, swipe), zoom (buttons, wheel, double click, pinch) and download; other files have an icon and are downloaded. On edit files are added and removed; a deleted comment takes its files. Notifications (inbox, push, email) list the files of a new comment. `MAX_UPLOAD_MB` defaults to 100.
- Board: dragging a selected card moves the whole selection — the drag preview shows the card with a «+N» badge, the tasks go in a row to the drop point in their board order (between columns and inside one), the board updates at once and rolls back with a message if the server refuses; dragging an unselected card moves only it and clears the selection. Works on a status board of one project.
- The AI indicator shows a run waiting its turn — «Waiting» in the task card, «AI is waiting its turn» on the assigned comment or checklist item (the first open item of the AI, the one the run takes): the 10 s delay after a rule fired, or all agents busy (`AI_AGENT_MAX_REPLICAS`, the project's limit). Before, such tasks showed nothing until the run started.
- List: group drag-n-drop in «Manual» order — dragging a selected task takes all the selected tasks to the drop point in a row, keeping their order, within a group or to another one; a «+N» badge follows the pointer. Grouped by status, the move goes through the atomic `POST /api/v1/tasks/move` (one project): on an error nothing moves and a message names each problem task by key with the reason, as on the board. Dragging an unselected task moves it alone and resets the selection.
- REST `POST /api/v1/tasks/move` and MCP `move_tasks`: an atomic group move — tasks of one project go to a status in a row at the drop point, keeping their order; all checks (access, project, archive) come first, a refusal lists every problem task with a reason and changes nothing.
- Board and list: the multi-select mode turns on by Cmd/Ctrl+click, Shift+click (a range: within a column on the board, consecutive rows in the list) or «Select» in the task context menu. Checkboxes and the bulk action bar are shown only in this mode; Escape, a click on an empty place or unselecting the last task leave it. Without it the view looks and clicks as before.
- AI knows Planar itself: every AI run (task actions, agent, chat, page comments) gets a short block with link templates built from `PUBLIC_URL` and the main entities, so it answers with ready links instead of ids; details by section — the MCP tool `ai_kb` (MCP tools, runs, automations, permissions, views, recipes), the tool list is generated from the registry.
- REST `/api/v1` and MCP: project settings (statuses, labels, fields, automations, AI actions, project, modules), filters `labelId`/`priority`/`dueBefore`/`dueAfter`/`unassigned`/`archived` in `GET /tasks` and `search_tasks`, batches `POST /api/v1/tasks/batch` (`dryRun`), and the tool `search_docs_site`.
- Harness packs and AI event bindings through a `write` token of a project admin (REST `api/ai/packs`, `api/ai/harness`; MCP `ai_*`); AI connections and limits stay session-only.
- Personal AI chat: answers from the documentation, sets up a project (rules, AI actions, statuses, labels, fields, packs, modules) and processes tasks in bulk, always with the author's permissions and only after a «yes» to the list of changes. Limits: `AI_CHAT_MAX_STEPS` (10) and `AI_CHAT_MAX_TOKENS` (100000).
- Forms: a personal one-time or expiring link bound to an existing task; the answer is added to the task as a comment. Created in the form settings.
- New module `ai` (turns on together with `automations`): the bot «ИИ» — an active member of the space without sign-in, visible in assignee and mention pickers, skipped by due reminders, notifications and «only people» automation triggers.
- Settings → AI: a connection to an AI provider (OpenAI, Anthropic, OpenAI-compatible) per level — instance, space, project; the nearest level applies. The key is stored encrypted and never shown, a test call checks the connection on save.
- AI actions of a project and the automation action "Run AI" (admins only): when a task with the AI among its assignees fits the rule, the AI reads the instruction from a project document and the task, then comments, writes a plan into the description, sets status, labels and fields, creates subtasks, postpones, escalates to the project lead or writes documents. If it needs an answer, it asks in comments assigned to a person and moves the task to «Clarify»; answering in those threads returns the task and the work goes on.
- Assignments to the AI without rules: a comment assigned to the AI, `@ai` in a comment, a checklist item on the AI (done in order). The AI answers in the thread. A number field «Budget» on a task caps what the AI may spend on it; when it is used up, the AI asks to extend it.
- Documents: version history — the page menu "Version history" lists versions (when, who, editor / API / restore), shows a version read-only and restores it. Edits of one author from one source within 10 minutes form one version; the last 100 versions of a page are kept.
- REST `PATCH /api/v1/docs/:id` and MCP `update_doc`: `replace: {find, replace}` changes one fragment of the markdown without sending the whole document (an error if the fragment is missing or not unique).
- REST `GET /api/v1/docs/:id?section=` and MCP `get_doc` `section`: only the section under the given heading.
- Comments through REST and MCP: a reply and an assignee on creation; REST `PATCH /api/v1/comments/:id` and MCP `update_comment` assign or unassign, complete or reopen a comment and edit its text.
- MCP tools for every REST function: `unlink_tasks`, `list_time_entries`, `get_timer`, `list_sprints`, `list_automations`; `get_task` also returns the task links.
- AI agent runs: a live log in the task's «AI» tab and in «AI tasks» — the agent's thinking, tool calls, commands and their shortened output, as in the Claude Code chat. Secrets and tokens are masked by the server; only the last 500 events of a run are kept.
- Settings → AI and the setup wizard: pick a ready provider (OpenAI, Anthropic, Google Gemini, OpenRouter, DeepSeek, Mistral, Groq) — the API URL is filled in; «Custom API URL» keeps the manual fields. After the key is entered, the model is picked from the provider's list; typing a name still works.
- Task merge: «Merge into task…» in the task menu and «Merge…» in the bulk action bar of the list, board and table (2+ selected tasks of one space — mark the target, the others merge into it). Comments, attachments, time, links, subtasks, assignees and watchers move to the target; merged tasks get the «Cancelled» status and the link «duplicates». Mutator `task.merge` takes `ids` and `linkIds` lists.
- AI harness-retro: the task «harness-retro» (created when the AI is set up in a project, again after a deletion) collects subtasks — what got in the way of a run (the new result field `friction`), results of assignments and chat, admins' answers to the bot («не так», a status rolled back by hand after a run). Every N frictions or every N days the AI groups them and proposes an edit of an instruction of the active pack (or a new action with a rule): a subtask in «Clarify» on an admin with the diff in a comment; the answer in its thread — «применить», «закрыть» or what to redo. Settings → AI → harness-retro: the switch and the frequency.
- Documents: comments on a page — threads with replies, mentions, assignment to a person and «Resolve», as in tasks; visible to whoever sees the page, written by members. A mention and an assignment notify the person, the link opens the page at the comment.
- AI in document comments: `@ai` in a comment, a comment assigned to the AI or a reply under its comment starts a run; the AI answers in the thread, edits the page with a patch (a new entry in the version history; only on an assignment, not on pages with mentions) and resolves the assignment. An indicator in the comment shows that the AI is working.
- Harness pack instructions for the `comment` and `mention` events also apply to page comments.
- REST `GET|POST /api/v1/docs/:pageId/comments`, `POST …/comments/:id/resolve`, `POST /api/v1/docs/:pageId/patch` and MCP `list_doc_comments`, `add_doc_comment`, `resolve_doc_comment`, `patch_doc`.
- Full instance management through REST `/api/v1` and MCP (module mcpall): every area has its own operations with the caller's permissions — spaces (spaces, projects, members and roles), instance (users, workspace, modules; admin only), tasks (delete, archive, merge, watchers, checklists, reactions, activity), attachments, views (views, favorites, My day, notifications), planning (sprints, goals and key results, milestones), time (entries, estimates, report, workload, recurring), templates, forms (forms and dashboards with widgets), docs (move, archive, lock, versions, comment edits), chat, integrations (automation runs, webhooks `list_webhooks`/`create_webhook`/`ping_webhook`, import) and mailgit (email preferences, `create_task_branch`, `create_task_mr`). Secrets, API tokens and signing in as another user are not managed. The personal AI chat gets the same operations and, as before, asks for a «yes» to the list of changes and deletions.

### Changed

- Documents: the «AI chat» panel on a page is removed — page comments replace it.
- Setup wizard «Adapt with AI» works through an assignment — a page comment assigned to the AI — instead of `api/ai/wizard/adapt`; the AI patches the pack page itself.
- The key encryption of GitLab, email and AI connections lives in one place (`packages/server-kit`).
- Settings → AI tasks: when the runner is not set up, a notice says that agent actions will not start and how to turn the runner on.

### Fixed

- Documents: a page changed through REST/MCP while closed no longer gets its text doubled when opened in a browser that had it open before.
- AI setup wizard: a project with its own AI connection is shown as connected.
- Documents: a page opened from a task has a "Back" button, and the browser's back returns to the task again (the first jump into a module used to replace the task in history).

## [0.13.0] - 2026-11-10

### Added

- Time tracking: duration and estimate as `30m`, `2h`, `1d`, `1w` (1d = 8h, 1w = 5d); a "Billable" flag on entries; the task's time entries of every user, own ones are edited in the same form and deleted.
- Time export to CSV for a period: admins pick the people, everyone else exports own entries (date, project, task, user, minutes, comment, billable).
- Checklist: an assignee on an item (a task with my open item is mine, a notification on assignment); an item turns into a task or a subtask; nested items with Tab / Shift+Tab, the menu and drag and drop.
- Selected text in a description or a comment turns into a task or a subtask.
- Completing a task shows its unfinished subtasks and open assigned comments.
- "My day": "Add to my day", "Tomorrow" and "Remove from day" in the "Due" menu; a regular task view under the planner.
- List: a "…" button at the right of a row opens the task actions menu.
- Counters on the "My work" tabs: open comments, unread mentions, activity, "My day", "Assigned", "Created", "Watching".
- "Sign in as" any member of a node and from the "Users" list.
- Favorites are stored on the server and follow you across devices.

### Changed

- Task time control: start/stop and "+" are small and frameless like the other properties; the top bar timer stops on the time and opens the task on the title.
- Assigned comments: "Complete" on the left, the assignee on the right opens the assign menu with avatars; replies of any depth can be assigned and completed; a collapsed assigned comment shows only the assignee's name.
- "Assignee = me" and the MCP `my_tasks` tool include assigned comments and checklist items.
- `@@` / `@@@` inserts look like links and open in the app.
- "My day" cards: key and status, the date with a reschedule menu on the right, the title in up to two lines; the task list uses the same cards.
- Mobile task header: narrower "back" and "favorite" buttons, smaller indents.
- Demo: shared modules (chat, import, email, webhooks, plugins) are on, every feature has demo data.

### Fixed

- Mobile chat: the app shrinks above the keyboard, the page no longer jumps up.
- Arrow navigation in the list works right after opening "Tasks" and after picking a status.
- "Reports › Time" on narrow screens: the header wraps, the table scrolls inside its block.

## [0.12.0] - 2026-11-07

### Added

- Task window tabs: subtasks, checklist, attachments and links are tabs with done/total counters; GitLab tab with icons.
- Task history shows what changed from what to what.
- Custom fields in the task window are property rows, no setup needed.
- Assigned comments: a card in the task and a mobile view in "My work".
- Comments: input above the feed, newest first, sorting and a filter by type; long comments and descriptions collapse under "Expand", consecutive photos show as thumbnails.
- Formatting in task descriptions and comments as in Docs; `@@` and `@@@` work in descriptions as in comments.
- "My day": tasks marked with a sun in the list, the D key adds/removes; overdue and today's tasks first, undated below; cards in two lines.
- Views: "Hide empty groups" in the "View" menu; saved views are reordered by drag and drop; the "Tasks" tab opens the last selected view.
- Favorites in the sidebar are reordered by drag and drop, also in the collapsed sidebar.
- Hotkeys: j/k switch tasks in the side panel, f — quick view filter by title/description, s/a/m/d act on the selected task; hotkeys work on non-English keyboard layouts.
- Side panel: a pin button, copy task key and link.
- "Import/Export" settings section: module import, cloud data export/import, backup and restore for self-hosted.
- "About" shows the release version and the version history.
- Install the app: a bottom sheet on every visit until the app is installed.
- A node color can be cleared ("No color").

### Changed

- "My work": sections are tabs with icons, "My day" first; view switching moved to the "View" menu, view tabs removed from "Tasks" too.
- Table: column selection moved to the "View" menu.
- Changed view: "Save for me" for everyone, "Save for everyone" for admins only.
- A saved view opens a task in a window; switching layout stays in the view.
- Chat input looks like a messenger composer.
- List: smaller left indent, drag handle inside the row; inline title editing is multiline; assignee column shows avatars only.
- Comment actions in one row of icons; "Done · Assigned: avatar" on the comment header line.
- Collapsed sidebar: favorites above projects, a project without an icon shows the first two letters of its key.
- Trial badge shows only the number of days, the full text in a tooltip.
- "Cloud" and "About" at the bottom of settings; a login hint after the first sign-in.
- Favorite star on the left of the task header; empty "Docs" and "Chat" are centered with a create button.
- Update toast shows an animated progress bar.

### Fixed

- Esc closes an open picker instead of the task window.
- List focus is kept when a task drops out of the view; the side panel switches to the next task.
- List navigation no longer outlines the whole list.
- Cloud archive upload: CSP allows `CLOUD_URL`.
- The "Upload" button is enabled when the instance name is correct.

## [0.11.0] - 2026-11-05

### Added

- Cloud link (Planar Cloud instances): one-time sign-in from the cloud dashboard (`GET /api/auth/handoff`), trial state, the "Cloud" settings section with own-domain binding (paid subscription only), data export and import from an export archive.
- "About" section in settings.
- "My day": a plan of tasks for today, ordered by drag and drop, "Move to tomorrow"; a section on top of "My work" and a tab in every node.
- Space and project lead, project default assignee.
- Time tracking as a task property: start/stop, tracked time, a menu with a form and entries; time on cards and rows of views.
- Dashboard templates on creation (overview, my work, current sprint).
- Comments: replies of any depth (deleting removes the subtree); collapsed comments show assignee, status and reply count.
- Notifications: a "Read" mark on each item; status changes shown as "before → after" in the bell and push.
- Views: "Show task key" for list and board; "Wrap titles" on list, board and table.
- Project settings: show and change the project key.
- MCP: project vocabulary, status names, filter by status category.
- Goals: explanation and an example in the empty state, hints for key result types.

### Changed

- "My work": a new task is assigned to yourself; project views show only that project's statuses and labels.
- The task side panel pushes the screen aside instead of covering it; a closed panel leaves no empty space.
- Task card: description right under the title; record counts on module tabs.
- "Instance modules" is a section of settings instead of a profile menu item.
- View "Save for everyone" / "Reset" is a badge in the bottom right corner.
- Settings fit on a 390 px mobile screen.
- Static files are served with Cache-Control so the PWA picks up new releases.
- `.env.example` lists every variable with its possible values.

### Fixed

- Dashboard, automation and goal filters by status or label match same-named statuses of all projects.
- Hotkeys no longer fire while typing in a field inside shadow DOM (emoji search).
- The last word is kept when Enter is pressed on a mobile keyboard.
- The demo banner takes the reset interval from `/api/setup`.

## [0.10.0] - 2026-11-02

### Added

- `start.sh` and `compose.prod.yml`: run from ready images in the registry, data in `./data`, missing secrets generated into `.env`.
- GitLab: connections are set in a project's settings, and a project can have several (GitLab URL, token, repository each). Merge requests link only to tasks of the connection's project.

### Changed

- Navigation: no breadcrumbs and task keys in the header; the favourites star is in the header and in chat; "Mine" replaces Me Mode.
- A node remembers its last tab, "My work" is the default; the sections of "My work" are a menu on its tab.
- The view of a node's tab is saved on the server with a button.

### Removed

- The workspace-wide GitLab settings. The migration moves the existing connection to every project that already has linked merge requests from its repository; repositories without linked merge requests have to be connected again. The poll interval is fixed at 120 s.

## [0.9.0] - 2026-10-30 (public beta)

### Added

- Local-first sync: IndexedDB replica, optimistic shared mutators, `changes` log, pull/push, WebSocket poke, offline queue.
- Authentication with login and password, sessions, roles (owner, admin, member, guest), first-run owner setup.
- Core task model: spaces, projects, statuses, tasks, subtasks, checklists, labels, assignees, comments, attachments, activity.
- Notifications and Web Push (VAPID).
- Personal API tokens, REST API `/api/v1` and an MCP server `/mcp`.
- Module system and the bundled modules in `modules/*`; sandboxed plugin pages.
- Self-hosting with `docker compose` (PostgreSQL 18, API, Caddy), backup, restore and upgrade scripts in `ops/`.
- `SETUP_TOKEN` protects first-run owner setup, `DB_POOL_MAX` limits database connections, `DEMO_MODE` runs a resettable demo instance with an English demo seed.
- Documentation site (`docs-site/`, VitePress, English and Russian) and English contract documents.

### Known limitations

- Issuing ACME certificates for a public domain has not been tested; see `docs/guides/deploy.md`.

[Unreleased]: https://gitlab.com/planarhq/planar/-/compare/v0.16.0...main
[0.16.0]: https://gitlab.com/planarhq/planar/-/compare/v0.15.0...v0.16.0
[0.15.0]: https://gitlab.com/planarhq/planar/-/compare/v0.14.0...v0.15.0
[0.14.0]: https://gitlab.com/planarhq/planar/-/compare/v0.13.0...v0.14.0
[0.13.0]: https://gitlab.com/planarhq/planar/-/compare/v0.12.0...v0.13.0
[0.12.0]: https://gitlab.com/planarhq/planar/-/compare/v0.11.0...v0.12.0
[0.11.0]: https://gitlab.com/planarhq/planar/-/compare/v0.10.0...v0.11.0
[0.10.0]: https://gitlab.com/planarhq/planar/-/compare/v0.9.0...v0.10.0
[0.9.0]: https://gitlab.com/planarhq/planar/-/tags/v0.9.0
