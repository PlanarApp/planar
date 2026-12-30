/**
 * PLNRAPP-932: a text command → a plan of ordinary mutations. The plan is built by the server
 * (`POST /api/ai/commands/plan`, `planCommand`) and applied by the client with `mutateMany(…, {via: 'command'})`;
 * voice control and phone capture call the same service.
 */

/** an ordinary mutator call (task.create, task.update, task.assign, …) */
export interface CommandMutation {
  name: string;
  args: Record<string, unknown>;
}

export const COMMAND_FIELDS = [
  'created',
  'title',
  'description',
  'status',
  'priority',
  'dueDate',
  'startDate',
  'assignees',
  'labels',
  'project',
  'parent',
  'archived',
  'deleted',
] as const;
export type CommandField = (typeof COMMAND_FIELDS)[number];

/**
 * One change of a task for the preview. Values are display text: names of statuses, people, labels, projects;
 * dates — `YYYY-MM-DD`; priority — `0`…`4`; null — empty.
 */
export interface CommandChange {
  field: CommandField;
  from: string | null;
  to: string | null;
}

export interface CommandItem {
  taskId: string;
  /** `KEY-12`; null — a new task or one without a number yet */
  ref: string | null;
  title: string;
  changes: CommandChange[];
}

/** why the plan needs an explicit confirmation */
export type CommandReason = 'delete' | 'archive' | 'many' | 'unclear';

export interface CommandPlan {
  /** what the command does, in the language of the command */
  summary: string;
  /** per task, in the order of the mutations */
  items: CommandItem[];
  mutations: CommandMutation[];
  /** the inverse mutations of the whole batch, newest first; empty when `undoable` is false */
  undo: CommandMutation[];
  /** false — the batch can't be undone by the user (deletion, an archive by a non-admin) */
  undoable: boolean;
  /** an explicit confirmation is required (reasons) */
  confirm: boolean;
  reasons: CommandReason[];
  /** small and safe: the client may apply it at once (with «Undo») */
  auto: boolean;
  /** the model did not understand the command: its question; nothing to apply */
  question: string | null;
  /** names the model used that matched nothing (status, person, label, project) */
  unknown: string[];
}

/** more tasks than this — an explicit confirmation */
export const COMMAND_MANY = 20;
/** up to this many tasks a safe command is applied without the preview */
export const COMMAND_AUTO = 3;
/** more tasks than this — the command is refused */
export const COMMAND_MAX = 200;
