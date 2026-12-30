// PLNRAPP-934: phone capture — a note (text, files, a voice note) → a draft of new tasks → one batch of mutations.
// The draft comes from the command layer (PLNRAPP-932, `POST /api/ai/commands/plan`, mode `capture`); without AI in
// the project — one task made here. The user edits the draft before anything is created.
import { textToDoc, type Row } from '@planar/shared';
import { ApiError, api } from '../api/http';
import { uploadFile, type Uploaded } from '../api/files';
import { enabledForProject } from '../modules/registry';
import { transcribeAudio } from '../speech/speech';
import { db, mutateMany, newId, rankBetween } from '../sync';
import { lastRank } from '../tasks/ops';
import { localToday } from '../views/filter';
import type { Capture, CaptureFile } from './queue';

/** a change line of the command plan (modules/ai CommandChange): display values */
export interface CommandChangeLike {
  field: string;
  from: string | null;
  to: string | null;
}

export interface DraftTask {
  id: string;
  include: boolean;
  title: string;
  description: string;
  /** task.create args from the plan: status, rank, dates, assignees, labels */
  args: Record<string, unknown>;
  /** what else the plan sets — read-only lines of the preview */
  changes: CommandChangeLike[];
}

export interface Draft {
  /** the command layer made it; false — the local fallback (no AI in the project) */
  ai: boolean;
  summary: string;
  tasks: DraftTask[];
  /** the model did not understand the note */
  question: string | null;
  unknown: string[];
}

interface PlanLike {
  summary: string;
  items: { taskId: string; title: string; changes: CommandChangeLike[] }[];
  mutations: { name: string; args: Record<string, unknown> }[];
  question: string | null;
  unknown: string[];
}

const SHOWN = new Set(['created', 'title', 'description']);

/** The plan of the command layer → the editable draft: only task.create, the description back to text. */
export function draftFromPlan(plan: PlanLike): Draft {
  const items = new Map(plan.items.map((i) => [i.taskId, i]));
  const tasks = plan.mutations
    .filter((m) => m.name === 'task.create')
    .map((m) => {
      const item = items.get(m.args.id as string);
      const changes = item?.changes ?? [];
      return {
        id: m.args.id as string,
        include: true,
        title: String(m.args.title ?? item?.title ?? ''),
        description: changes.find((c) => c.field === 'description')?.to ?? '',
        args: m.args,
        changes: changes.filter((c) => !SHOWN.has(c.field)),
      };
    });
  return {
    ai: true,
    summary: plan.summary,
    tasks,
    question: plan.question,
    unknown: plan.unknown,
  };
}

/** The first line — the title (≤ 500), the rest — the description; no text — `fallback` (a file name). */
export function splitNote(text: string, fallback: string): { title: string; description: string } {
  const lines = text.trim().split('\n');
  const first = (lines[0] ?? '').trim();
  if (!first) return { title: fallback.slice(0, 500), description: '' };
  if (first.length <= 500) return { title: first, description: lines.slice(1).join('\n').trim() };
  return { title: first.slice(0, 500), description: text.trim() };
}

/** Without AI: one task in the default status of the project (the first todo, else the first). */
export async function localDraft(
  text: string,
  projectId: string,
  fallback: string,
): Promise<Draft> {
  const st = (
    await db.table<Row<'statuses'>>('statuses').where('projectId').equals(projectId).toArray()
  ).sort((a, b) => (a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : 0));
  const status = st.find((s) => s.category === 'todo') ?? st[0];
  if (!status) throw new Error('no status');
  const { title, description } = splitNote(text, fallback);
  const id = newId();
  return {
    ai: false,
    summary: '',
    question: null,
    unknown: [],
    tasks: [
      {
        id,
        include: true,
        title,
        description,
        args: {
          id,
          projectId,
          statusId: status.id,
          rank: rankBetween(await lastRank(projectId, status.id), null),
        },
        changes: [{ field: 'status', from: null, to: status.name }],
      },
    ],
  };
}

/** network down — the capture waits in the queue */
export const isOffline = (e: unknown) =>
  (e instanceof ApiError && e.status === 0) ||
  (typeof navigator !== 'undefined' && navigator.onLine === false);

/**
 * Transcribes audio files not yet transcribed (the server engine only) and appends the text to the note.
 * Changes `c` in place; the caller saves it, so a retry does not transcribe twice.
 */
export async function transcribeFiles(c: Capture, locale: string): Promise<void> {
  for (const f of c.files) {
    if (f.transcribed || !f.type.startsWith('audio/')) continue;
    const t = (await transcribeAudio(f.blob, locale)).trim();
    f.transcribed = true;
    if (t) c.text = c.text.trim() ? `${c.text.trim()}\n${t}` : t;
  }
}

/** The draft: the command layer when AI is on in the project, else — or when it is not set up — the local one. */
export async function makeDraft(text: string, projectId: string, fallback: string): Promise<Draft> {
  if (text.trim() && enabledForProject('ai', projectId)) {
    try {
      const { plan } = await api<{ plan: PlanLike }>('POST', '/api/ai/commands/plan', {
        text: text.trim().slice(0, 2000),
        projectId,
        mode: 'capture',
        today: localToday(),
      });
      const d = draftFromPlan(plan);
      if (d.tasks.length || d.question) return d;
    } catch (e) {
      // no AI connection, a limit (409) or the module is off (module_disabled: 403 in the project, 404 instance-wide)
      // — the note still becomes a task
      const noAi = e instanceof ApiError && (e.status === 409 || e.code === 'module_disabled');
      if (!noAi) throw e;
    }
  }
  return localDraft(text, projectId, fallback);
}

/** The included tasks with the user's edits, each with every file attached: one batch (all or nothing). */
export function captureMutations(
  draft: Draft,
  files: (Uploaded & { name: string })[],
): { name: string; input: Record<string, unknown> }[] {
  const out: { name: string; input: Record<string, unknown> }[] = [];
  for (const t of draft.tasks) {
    const title = t.title.trim();
    if (!t.include || !title) continue;
    const description = t.description.trim();
    // the plan's description is replaced by the edited text (or dropped when emptied)
    const args = { ...t.args };
    delete args.description;
    out.push({
      name: 'task.create',
      input: {
        ...args,
        id: t.id,
        title: title.slice(0, 500),
        ...(description && { description: textToDoc(description, []) }),
      },
    });
    for (const f of files)
      out.push({
        name: 'attachment.create',
        input: {
          id: newId(),
          taskId: t.id,
          fileSha256: f.sha256,
          name: f.name,
          mime: f.mime,
          size: f.size,
          width: f.width,
          height: f.height,
        },
      });
  }
  return out;
}

const toFile = (f: CaptureFile) => new File([f.blob], f.name, { type: f.type });

/** Uploads the files and creates the tasks; returns the ids of the created tasks. */
export async function applyDraft(draft: Draft, files: CaptureFile[]): Promise<string[]> {
  const up: (Uploaded & { name: string })[] = [];
  for (const f of files) up.push({ ...(await uploadFile(toFile(f))), name: f.name });
  const muts = captureMutations(draft, up);
  await mutateMany(muts, { via: 'command' });
  return muts.filter((m) => m.name === 'task.create').map((m) => m.input.id as string);
}
