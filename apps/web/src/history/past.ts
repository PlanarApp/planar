// PLNRAPP-931: the time machine — a project's tasks at a past moment. Online — the server (REST v1 project_history:
// activity + the changes journal, rank and deleted tasks); offline — the same stateAt over the replica, which holds
// the activity since its bootstrap (`_meta.bootstrapAt`).
import {
  computed,
  inject,
  ref,
  shallowRef,
  toValue,
  watch,
  type InjectionKey,
  type MaybeRefOrGetter,
  type Ref,
} from 'vue';
import { projectStateAt, type HistoryAct, type PastTask, type Row } from '@planar/shared';
import { ApiError, api } from '../api/http';
import { db } from '../sync';
import type { TaskView } from '../tasks';
import { assignedCommentsView, readLinks } from '../tasks/projection';

/** Days the server journal is kept (CHANGES_DAYS): the earliest moment of the picker. */
export const HISTORY_DAYS = 30;

export type PastResult =
  | { tasks: TaskView[]; local: boolean }
  /** offline — the replica has no history that far back; range — before the server journal */
  | { error: 'offline' | 'range' };

const view = (t: PastTask, key: string): TaskView => ({
  ...t,
  key,
  assignedComments: assignedCommentsView(t),
});

/** The tasks of the project at `at` (ISO), not archived then, in their order of then. */
export async function loadProjectPast(projectId: string, at: string): Promise<PastResult> {
  try {
    const r = await api<{ data: { tasks: (PastTask & { key: string })[] } }>(
      'GET',
      `/api/v1/projects/${projectId}/history?at=${encodeURIComponent(at)}`,
    );
    return { tasks: r.data.tasks.map((t) => view(t, t.key)), local: false };
  } catch (e) {
    if (e instanceof ApiError && e.status === 400) return { error: 'range' };
    if (!(e instanceof ApiError && e.status === 0)) throw e;
  }
  return localProjectPast(projectId, at);
}

/** The same from the replica; its activity starts at the bootstrap — an earlier moment is `offline`. */
export async function localProjectPast(projectId: string, at: string): Promise<PastResult> {
  const since = (await db._meta.get('bootstrapAt'))?.value as string | undefined;
  if (!since || since > at) return { error: 'offline' };
  const tasks = db.table<Row<'tasks'>>('tasks');
  const acts = (await db.table<Row<'activity'>>('activity').toArray()).filter(
    (a) => a.createdAt > at,
  );
  const cur = await tasks.where('projectId').equals(projectId).toArray();
  const have = new Set(cur.map((t) => t.id));
  const extra = (
    await tasks.bulkGet([...new Set(acts.map((a) => a.taskId))].filter((id) => !have.has(id)))
  ).filter((t): t is Row<'tasks'> => !!t);
  const all = [...cur, ...extra];
  const ids = all.map((t) => t.id);
  const [as, ls, projects] = await Promise.all([
    readLinks<Row<'taskAssignees'>>('taskAssignees', ids),
    readLinks<Row<'taskLabels'>>('taskLabels', ids),
    db.table<Row<'projects'>>('projects').toArray(),
  ]);
  const key = new Map(projects.map((p) => [p.id, p.key]));
  const past = projectStateAt(
    { at, tasks: all, assignees: as, labels: ls, activity: acts as HistoryAct[] },
    projectId,
  ).sort((a, b) => (a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : a.id < b.id ? -1 : 1));
  return {
    tasks: past.map((t) => view(t, `${key.get(t.projectId) ?? '?'}-${t.number ?? '…'}`)),
    local: true,
  };
}

/**
 * The moment the project screen shows (ISO), null — now. One per tab: the project screen resets it when the
 * project changes; a task opened from the past view shows its history at the same moment.
 */
export const pastAt = ref<string | null>(null);

/** The past of the project at `pastAt`: undefined — now or loading. */
export function useProjectPast(projectId: MaybeRefOrGetter<string>) {
  const past = shallowRef<PastResult>();
  let seq = 0;
  watch(
    [pastAt, () => toValue(projectId)],
    async ([at, pid]) => {
      const my = ++seq;
      past.value = undefined;
      if (!at) return;
      const r = await loadProjectPast(pid, at).catch(() => ({ error: 'offline' as const }));
      if (my === seq) past.value = r;
    },
    { immediate: true },
  );
  return past;
}

/** The project screen provides the tasks of the past: null — now (live), undefined — loading. */
export const PAST_TASKS: InjectionKey<Readonly<Ref<TaskView[] | null | undefined>>> =
  Symbol('pastTasks');

/** The tasks a view shows: its live ones, or the past ones of the project screen. */
export function withPast(live: Readonly<Ref<TaskView[] | undefined>>) {
  const past = inject(PAST_TASKS, null);
  return computed(() => (!past || past.value === null ? live.value : past.value));
}
