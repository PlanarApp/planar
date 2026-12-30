---
title: Phone capture
description: Share → Planar with a link, a screenshot or a voice note, the quick capture screen, processing into tasks, the offline queue, platform limits
---

# Phone capture

Send a thought, a bug or a link to Planar from any app in a couple of seconds: Share → Planar. Planar turns the note into one or more tasks, shows what will be created and creates them once you confirm. Screenshots, files and voice notes are attached to the tasks.

## 1. Sharing

1. Install Planar as an app (PWA): in the browser — menu → "Install app" or "Add to Home screen"; more in About → App.
2. In any app (gallery, browser, messenger, voice recorder) tap Share and pick **Planar**.
3. The Quick capture screen opens with the text and files you shared.

Text, links, images, audio, video, PDF and text files are accepted. Repeats of the link in the text are dropped: many apps put the link into both.

The capture screen also opens without sharing: Create → Quick capture in the sidebar, a long press on the Planar icon → Quick capture (Android), or the address `/capture`.

## 2. The quick capture screen

- **Project** — by default the one last picked for a capture, else the last one of New task, else the first by name. Planar has no separate "Inbox" project: create a project for raw notes if you prefer to sort them later.
- **Note** — the text; add to it or fix it.
- **File or photo** — more attachments (on the phone — a camera shot too). Images and audio are shown on the screen; remove extras with the cross.
- **Voice note** — record right on the screen (section 4).
- **Process** — the note is processed and the preview appears.

## 3. Processing and the preview

When the AI module is on in the project and an AI connection is set up, the note is processed by the [natural-language command layer](/ai-commands) in capture mode: AI turns it into one or more **new** tasks — a title, a description (links kept as they are), due dates and assignees when the text names them ("by Friday", "let Ivan look"). A capture never changes existing tasks: changes, removal and subtasks of other tasks are dropped by the server, whatever the model answers.

Without AI (the module is off in the project, or no connection) the note becomes one task: the first line is the title, the rest is the description. The screen says so.

In the preview, every future task has:

- the Create checkbox — clear it if the task is not needed;
- the title and the description — editable;
- the status, due date, priority, assignees and labels from processing — to check.

Create (N) creates the checked tasks in one batch; every file of the capture is attached to every created task. One task — its card opens; several — the project. The task history marks the creation as made "by command". Back returns to the note, nothing lost.

## 4. Voice note

The shared speech recognition of [voice control](/voice) is used:

- **Server transcription** (the admin turned it on in the AI settings): the Voice note button records, a second tap stops. The recording is attached to the note as an audio file and transcribed — the text is appended to the note. Audio shared into Planar (from a voice recorder, say) is transcribed on processing too.
- **Browser recognition** (Chrome, Edge; Safari — partly): the text appears in the note, but the browser does not give the sound, so there is no audio file.
- No way to recognize (e.g. Firefox without server transcription) — no button; an audio file can still be attached with File or photo, without transcription.

Russian speech is recognized with the Russian interface, English — with the English one.

## 5. Offline

Everything shared is saved on the device (IndexedDB) at once — before the screen even opens. Offline the button reads Save to the queue: the note, the files and the voice recording wait on the device.

- When the network is back on the capture screen, the oldest waiting capture is processed by itself and shows the preview — tasks are created only after you confirm.
- Elsewhere in the app, at start and when the network is back — a reminder "Captures waiting to be processed: N" with Open.
- The Waiting list at the bottom of the screen: Open — process, the bin — delete.

A capture leaves the queue only once its tasks are created; a processing or upload error does not lose it. The queue lives in the browser of this device: clearing the site data removes it too.

## 6. Platforms

| Platform               | Share → Planar                                           | Capture screen and voice |
| ---------------------- | -------------------------------------------------------- | ------------------------ |
| Android: Chrome, Edge  | yes, for the installed app                               | yes                      |
| Desktop: Chrome, Edge  | for the installed app, where the system has a Share menu | yes                      |
| iPhone, iPad (Safari)  | no — Safari does not support Web Share Target            | yes                      |
| Firefox (every system) | no                                                       | yes                      |

**A workaround for iPhone and iPad.** The capture screen takes text from the address: `/capture?text=…&url=…&title=…`.

1. Add Planar to the Home Screen (Safari → Share → Add to Home Screen) — the capture screen is at `/capture`.
2. For the Share menu, make a shortcut in the Shortcuts app: "Receive input from Share Sheet" (text and URLs) → "URL Encode" → "Open URL" `https://<your Planar address>/capture?text=<encoded input>`. The shortcut appears in the Share menu of every app.

On iOS, screenshots and files are added on the capture screen itself with File or photo.

## 7. Rights and data

- Tasks are created with your rights: in projects where you are a member (not a guest); the server checks every change again.
- Processing a note with AI is a "capture" record in AI runs (the note text and the result) and counts in the daily AI limit, like a text command.
- Files go to the Planar server only when the tasks are created — a cancelled capture never reaches the server.

## 8. For developers

- PWA manifest: `share_target` — `POST /capture/share` (`multipart/form-data`: `title`, `text`, `url`, `files`), a shortcut to `/capture`. The service worker (`apps/web/public/capture-sw.js`) takes the request and puts the capture into IndexedDB `planar-capture`.
- Processing: `POST /api/ai/commands/plan` with `"mode": "capture"` and a required `projectId` — a plan of `task.create` only (the `description` field carries the note text); applied as ordinary `task.create` and `attachment.create` mutations through sync. MCP agents need no separate tool: they create tasks and attachments with the existing ones.
