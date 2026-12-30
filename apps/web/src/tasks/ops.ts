import { db, mutate, newId, rankBetween } from '../sync';
import type { Row } from '@planar/shared';
import { confirmDone } from './closeOpen';

export interface CreateTaskArgs {
  projectId: string;
  statusId: string;
  title: string;
  /** ProseMirror JSON; null/undefined — без описания */
  description?: Row<'tasks'>['description'];
  after?: string | null;
  before?: string | null;
  parentId?: string | null;
  priority?: number;
  dueDate?: string | null;
  startDate?: string | null;
  dueTime?: string | null;
  startTime?: string | null;
  dueRemindMin?: number | null;
  assigneeIds?: string[];
  labelIds?: string[];
}

/** dates of a task being created (TaskDatesPicker in quick creation, PLNRAPP-922) */
export type TaskDates = Pick<
  Row<'tasks'>,
  'startDate' | 'dueDate' | 'startTime' | 'dueTime' | 'dueRemindMin'
>;
export const noDates = (): TaskDates => ({
  startDate: null,
  dueDate: null,
  startTime: null,
  dueTime: null,
  dueRemindMin: null,
});

/** rank of the last task of the project in the status */
export async function lastRank(projectId: string, statusId: string): Promise<string | null> {
  let max: string | null = null;
  await db
    .table<Row<'tasks'>>('tasks')
    .where('projectId')
    .equals(projectId)
    .each((t) => {
      if (t.statusId === statusId && (max === null || t.rank > max)) max = t.rank;
    });
  return max;
}

export async function createTask(a: CreateTaskArgs): Promise<string> {
  const id = newId();
  const rank =
    a.after === undefined && a.before === undefined
      ? rankBetween(await lastRank(a.projectId, a.statusId), null)
      : rankBetween(a.after ?? null, a.before ?? null);
  await mutate('task.create', {
    id,
    projectId: a.projectId,
    statusId: a.statusId,
    title: a.title,
    ...(a.description && { description: a.description }),
    rank,
    parentId: a.parentId,
    priority: a.priority,
    dueDate: a.dueDate,
    startDate: a.startDate,
    // a time without its date (the date cleared in the picker) — dropped: the mutator refuses it
    dueTime: a.dueDate ? a.dueTime : undefined,
    startTime: a.startDate ? a.startTime : undefined,
    dueRemindMin: a.dueDate && a.dueTime ? a.dueRemindMin : undefined,
    assignees: a.assigneeIds?.map((userId) => ({ id: newId(), userId })),
    labels: a.labelIds?.map((labelId) => ({ id: newId(), labelId })),
  });
  return id;
}

export type TaskPatch = Partial<
  Pick<
    Row<'tasks'>,
    | 'title'
    | 'description'
    | 'statusId'
    | 'priority'
    | 'dueDate'
    | 'startDate'
    | 'dueTime'
    | 'startTime'
    | 'dueRemindMin'
    | 'projectId'
    | 'parentId'
    | 'fields'
  >
>;
/** ask — completing with open subtasks/comments asks first (PLNRAPP-138); bulk changes pass false */
export async function updateTask(id: string, patch: TaskPatch, ask = true): Promise<void> {
  if (ask && patch.statusId && !(await confirmDone(id, patch.statusId))) return;
  await mutate('task.update', { id, ...patch });
}

export async function moveTask(
  id: string,
  to: { statusId?: string; after: string | null; before: string | null },
): Promise<void> {
  if (to.statusId && !(await confirmDone(id, to.statusId))) return;
  await mutate('task.update', {
    id,
    rank: rankBetween(to.after, to.before),
    ...(to.statusId !== undefined && { statusId: to.statusId }),
  });
}

export const deleteTask = (id: string): Promise<void> => mutate('task.delete', { id });
export const archiveTask = (id: string): Promise<void> => mutate('task.archive', { id });
export const restoreTask = (id: string): Promise<void> => mutate('task.restore', { id });

/** The difference between the wanted set and the links in the replica → add/remove mutations. */
async function diff(
  table: 'taskAssignees' | 'taskLabels',
  field: 'userId' | 'labelId',
  taskId: string,
  want: string[],
  add: (v: string) => Promise<void>,
  remove: (v: string) => Promise<void>,
) {
  const rows = await db
    .table<Record<string, string>>(table)
    .where('taskId')
    .equals(taskId)
    .toArray();
  const have = new Set(rows.map((r) => r[field]));
  const w = new Set(want);
  for (const v of w) if (!have.has(v)) await add(v);
  for (const v of have) if (!w.has(v)) await remove(v);
}

export const setAssignees = (taskId: string, userIds: string[]): Promise<void> =>
  diff(
    'taskAssignees',
    'userId',
    taskId,
    userIds,
    (userId) => mutate('task.assign', { id: newId(), taskId, userId }),
    (userId) => mutate('task.unassign', { taskId, userId }),
  );

export const setLabels = (taskId: string, labelIds: string[]): Promise<void> =>
  diff(
    'taskLabels',
    'labelId',
    taskId,
    labelIds,
    (labelId) => mutate('task.addLabel', { id: newId(), taskId, labelId }),
    (labelId) => mutate('task.removeLabel', { taskId, labelId }),
  );
