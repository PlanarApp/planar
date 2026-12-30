// PLNRAPP-931: the time machine — the state of tasks at a past moment, by undoing the task journal (activity) from
// the current state. activity keeps [old, new] of every changed field, assignee/label events, creation and deletion,
// without a retention limit; rank is not in it — a journal snapshot (changes, 30 days) gives it when there is one.
import type { Row } from './contract/index.js';

export type PastTask = Row<'tasks'> & { assigneeIds: string[]; labelIds: string[] };
export type HistoryAct = Pick<Row<'activity'>, 'id' | 'taskId' | 'kind' | 'changes' | 'createdAt'>;

export interface StateAtInput {
  /** the moment, ISO */
  at: string;
  /** current rows of the tasks */
  tasks: readonly Row<'tasks'>[];
  assignees: readonly { taskId: string; userId: string }[];
  labels: readonly { taskId: string; labelId: string }[];
  /** activity of the tasks (rows at or before `at` are ignored) */
  activity: readonly HistoryAct[];
  /** the last journal row of a task at or before `at`: a row — its exact state then, null — it did not exist */
  snapshots?: ReadonlyMap<string, Row<'tasks'> | null>;
}

interface Item {
  row: Record<string, unknown>;
  as: Set<string>;
  ls: Set<string>;
}

const later = (a: HistoryAct, b: HistoryAct) =>
  a.createdAt === b.createdAt ? (a.id < b.id ? 1 : -1) : a.createdAt < b.createdAt ? 1 : -1;

/** Tasks as they were at `at`, with their assignees and labels (all projects; the caller filters). */
export function stateAt(i: StateAtInput): PastTask[] {
  const at = new Date(i.at).getTime();
  const items = new Map<string, Item>();
  for (const t of i.tasks) items.set(t.id, { row: { ...t }, as: new Set(), ls: new Set() });
  for (const a of i.assignees) items.get(a.taskId)?.as.add(a.userId);
  for (const l of i.labels) items.get(l.taskId)?.ls.add(l.labelId);
  // a task deleted after `at` comes back from its snapshot; without one its state is unknown — left out
  const gone = new Set<string>();
  const acts = i.activity.filter((a) => new Date(a.createdAt).getTime() > at).sort(later);
  for (const a of acts) {
    let it = items.get(a.taskId);
    if (!it) {
      const snap = gone.has(a.taskId) ? undefined : i.snapshots?.get(a.taskId);
      if (!snap) continue;
      it = { row: { ...snap }, as: new Set(), ls: new Set() };
      items.set(a.taskId, it);
    }
    const c = a.changes as Record<string, unknown>;
    switch (a.kind) {
      case 'created':
        items.delete(a.taskId);
        gone.add(a.taskId);
        break;
      case 'updated':
        for (const [k, v] of Object.entries(c)) if (Array.isArray(v)) it.row[k] = v[0];
        break;
      case 'assignee_added':
        it.as.delete(c.userId as string);
        break;
      case 'assignee_removed':
        it.as.add(c.userId as string);
        break;
      case 'label_added':
        it.ls.delete(c.labelId as string);
        break;
      case 'label_removed':
        it.ls.add(c.labelId as string);
        break;
    }
  }
  const out: PastTask[] = [];
  for (const [id, it] of items) {
    const snap = i.snapshots?.get(id);
    if (snap === null) continue;
    // the snapshot is the exact row then (rank included); fields undone from activity are the same values
    const row = snap ? { ...it.row, ...snap } : it.row;
    out.push({
      ...(row as Row<'tasks'>),
      assigneeIds: [...it.as].sort(),
      labelIds: [...it.ls].sort(),
    });
  }
  return out;
}

/** The tasks of a project at that moment, not archived then. */
export const projectStateAt = (i: StateAtInput, projectId: string): PastTask[] =>
  stateAt(i).filter((t) => t.projectId === projectId && !t.archivedAt);
