---
title: Voice control
description: Commands and navigation by voice in the palette, speech recognition engines, browsers, server transcription setup and audio storage
---

# Voice control

Say "move my overdue tasks to Friday", "open PLNRAPP-123" or "show my day" — Planar recognizes the speech, shows the text and runs it as a [natural-language command](/ai-commands) or a navigation.

## 1. How to say a command

1. Open the palette: `Ctrl+K` (`Cmd+K` on a Mac), on a phone — the search button in the header.
2. Press the microphone button to the right of the field and speak. To start listening at once — `Ctrl+Shift+K` (`Cmd+Shift+K`).
3. Recording stops by itself at the end of the phrase (browser recognition) or when you press the button again; it never lasts more than a minute.
4. The recognized text appears in the palette field. You can correct it; nothing runs by itself.
5. A navigation item or "Run as a command: «…»" is selected — press `Enter` or the item.

From there it is a text command: the preview of the changes, confirmation of dangerous ones, "Undo" in the notice.

## 2. Navigation by voice

These phrases work without AI — spoken or typed:

| Phrase                                      | Where                                                     |
| ------------------------------------------- | --------------------------------------------------------- |
| "open PLNRAPP-123", "open task PLNRAPP 123" | the task by its key                                       |
| "open task 12", "open task number 12"       | a task of the current project                             |
| "show my day", "what is overdue"            | My work → My day (overdue tasks are in the "Today" block) |
| "open my tasks"                             | My work → assigned to me                                  |
| "show inbox", "open notifications"          | My work → inbox                                           |
| "open mentions"                             | My work → mentions                                        |

Anything else is a command for the AI: it needs the `ai` module in the project and an AI connection.

## 3. Browsers and engines

| Browser                                 | In the browser                                       | Server transcription |
| --------------------------------------- | ---------------------------------------------------- | -------------------- |
| Chrome, Edge on the desktop and Android | yes                                                  | yes                  |
| Safari on Mac, iPhone, iPad             | partly, depends on the version and the Siri settings | yes                  |
| Firefox                                 | no                                                   | yes                  |

- **In the browser** (Web Speech API). Nothing to set up. The speech is recognized by the browser vendor's service (Google in Chrome, Apple in Safari); Planar gets only the text.
- **On the server.** The browser records the audio, Planar sends it to a transcription provider (Whisper and the like) and returns the text. Works wherever audio can be recorded, with the same quality everywhere.

When there is no engine (Firefox without server transcription, for example) the palette says so: "This browser does not recognize speech…" and that an admin can turn on server transcription. Without microphone access it asks to allow it in the browser settings.

## 4. Setup (instance admin)

Settings → AI (workspace level) → "Connection" tab → "Speech recognition".

- **Engine**: "Auto" (default: the browser where it can, else the server), "Browser only", "Server only" (the same everywhere) or "Off" (no microphone button).
- **Transcription connection** — one of the workspace AI connections: OpenAI or OpenAI-compatible (Groq, your own Whisper server such as faster-whisper-server). The key and the address come from the connection. Anthropic has no transcription and is not listed.
- **Transcription model**: OpenAI — `whisper-1` or `gpt-4o-transcribe`, Groq — `whisper-large-v3-turbo`, your own server — its model. Default `whisper-1`.

For a separate transcription key, add one more connection to the workspace list and choose it here.

## 5. Audio storage and privacy

- Audio is **not stored**: with server transcription the recording lives only in the memory of one request and is gone after the answer; it is never written to disk or the database. The exception is phone capture, where a voice note is attached to the task as a file by your choice.
- "AI tasks" lists every server transcription as a "speech transcription" record: who, the recording size and the text length, without the words. Transcriptions count toward the instance's daily AI limits; with AI switched off there is no transcription.
- The recognized text then goes on as an ordinary command: its text and result are logged in the "command" record, as when typed.

## 6. Rights

Voice is just another way to enter text. A command can do what you can do by hand and what a text command can: tasks of the projects you are a member of (not a guest), deletion — project admins only; the server checks every change again.

## 7. Transcription API

The shared speech module is used by voice control and phone capture.

`POST /api/ai/speech/transcribe` (a session or a write token), `multipart/form-data`:

- `lang` — the language of the speech, `ru` or `en` (optional; the first field);
- `audio` — a recording up to 10 MB (webm, ogg, mp4/m4a, wav, mp3).

Answer — `{"text": "show my day"}`. Errors: `409` — server transcription is off or not set up, AI is off or a limit is reached; `413` — the recording is over 10 MB; `502` — the provider did not answer.

In web modules — the SDK `@planar/web/modules`: `useSpeech({locale})` (listen/stop, interim text, errors), `recordAudio()` and `transcribeAudio(blob, locale)` — recording and transcription separately, when the recording must be kept as well.
