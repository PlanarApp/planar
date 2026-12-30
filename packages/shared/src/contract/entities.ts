// Entities from docs/contracts/core.md, section «Entities». Changed only by the core coordinator.
import { z } from 'zod';

const uuid = z.uuid();
const ts = z.iso.datetime();
const tiptapDoc = z.looseObject({
  type: z.literal('doc'),
  content: z.array(z.unknown()).optional(),
});
/** deepest checklist item nesting (PLNRAPP-143) */
export const CHECKLIST_MAX_INDENT = 4;

export const entitySchemas = {
  users: z.object({
    id: uuid,
    login: z.string(),
    name: z.string(),
    email: z.string().nullable(),
    role: z.enum(['owner', 'admin', 'member', 'guest']),
    avatarFile: z.string().nullable(),
    deactivatedAt: ts.nullable(),
    /** the AI bot (C-schema v28): no sign-in; old replica rows have no field */
    bot: z.boolean().default(false),
    createdAt: ts,
    updatedAt: ts,
  }),
  spaces: z.object({
    id: uuid,
    name: z.string(),
    description: z.string().nullable(),
    color: z.string().nullable(),
    icon: z.string().nullable(),
    /** the space lead (PLANARAPP-3); old replica rows have no field */
    leadId: uuid.nullable().default(null),
    /** members of the space: mirror of the root space's or its own; old replica rows have no field */
    membersMode: z.enum(['inherit', 'custom']).default('custom'),
    rank: z.string().min(1),
    createdBy: uuid,
    createdAt: ts,
    updatedAt: ts,
  }),
  spaceMembers: z.object({
    id: uuid,
    spaceId: uuid,
    userId: uuid,
    role: z.enum(['admin', 'member', 'guest']),
    createdAt: ts,
    updatedAt: ts,
  }),
  projects: z.object({
    id: uuid,
    spaceId: uuid,
    name: z.string(),
    key: z.string(),
    description: tiptapDoc.nullable(),
    color: z.string().nullable(),
    icon: z.string().nullable(),
    leadId: uuid.nullable(),
    /** assigned to a new task created without assignees (PLANARAPP-4); old replica rows have no field */
    defaultAssigneeId: uuid.nullable().default(null),
    rank: z.string().min(1),
    archivedAt: ts.nullable(),
    /** ids of data modules enabled for the project (C-schema v16); old replica rows have no field */
    modules: z.array(z.string()).default([]),
    /** members of the project: as in the space or its own (C-schema v17); old replica rows have no field */
    membersMode: z.enum(['inherit', 'custom']).default('inherit'),
    createdAt: ts,
    updatedAt: ts,
  }),
  projectMembers: z.object({
    id: uuid,
    spaceId: uuid,
    projectId: uuid,
    userId: uuid,
    role: z.enum(['admin', 'member', 'guest']),
    createdAt: ts,
    updatedAt: ts,
  }),
  statuses: z.object({
    id: uuid,
    spaceId: uuid,
    projectId: uuid,
    name: z.string(),
    category: z.enum(['backlog', 'todo', 'in_progress', 'done', 'cancelled']),
    color: z.string(),
    rank: z.string().min(1),
    createdAt: ts,
    updatedAt: ts,
  }),
  tasks: z.object({
    id: uuid,
    spaceId: uuid,
    projectId: uuid,
    number: z.number().int().nullable(),
    parentId: uuid.nullable(),
    statusId: uuid,
    title: z.string(),
    description: tiptapDoc.nullable(),
    priority: z.number().int(),
    rank: z.string().min(1),
    dueDate: z.iso.date().nullable(),
    startDate: z.iso.date().nullable(),
    // optional time of day 'HH:MM' for the dates; old rows and client cache — without the fields
    dueTime: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
      .nullable()
      .default(null),
    startTime: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
      .nullable()
      .default(null),
    dueRemindMin: z.number().int().min(0).max(10080).nullable().default(null),
    createdBy: uuid,
    completedAt: ts.nullable(),
    fields: z.record(z.string(), z.unknown()),
    cycleId: uuid.nullable(),
    archivedAt: ts.nullable().default(null),
    archivedBy: uuid.nullable().default(null),
    /** C-schema v30 (PLNRAPP-576): assigned comments of the task (any assignee), written only by the server */
    commentsAssigned: z.number().int().min(0).default(0),
    /** of them resolved */
    commentsResolved: z.number().int().min(0).default(0),
    /** assignees of the open (not resolved) assigned comments, in id order */
    commentsOpenAssignees: z.array(uuid).default([]),
    createdAt: ts,
    updatedAt: ts,
  }),
  taskAssignees: z.object({
    id: uuid,
    spaceId: uuid,
    taskId: uuid,
    userId: uuid,
    createdAt: ts,
  }),
  taskWatchers: z.object({
    id: uuid,
    spaceId: uuid,
    taskId: uuid,
    userId: uuid,
    createdAt: ts,
  }),
  labels: z.object({
    id: uuid,
    spaceId: uuid,
    projectId: uuid,
    name: z.string(),
    color: z.string(),
    createdAt: ts,
    updatedAt: ts,
  }),
  taskLabels: z.object({
    id: uuid,
    spaceId: uuid,
    taskId: uuid,
    labelId: uuid,
    createdAt: ts,
  }),
  fieldDefs: z.object({
    id: uuid,
    spaceId: uuid,
    projectId: uuid,
    name: z.string().min(1).max(100),
    type: z.enum(['text', 'number', 'date', 'select', 'user', 'url', 'money']),
    options: z.record(z.string(), z.unknown()),
    rank: z.string().min(1),
    createdAt: ts,
    updatedAt: ts,
  }),
  taskLinks: z.object({
    id: uuid,
    spaceId: uuid,
    taskId: uuid,
    targetId: uuid,
    kind: z.enum(['blocks', 'relates', 'duplicates']),
    createdBy: uuid,
    createdAt: ts,
  }),
  checklistItems: z.object({
    id: uuid,
    spaceId: uuid,
    taskId: uuid,
    text: z.string(),
    done: z.boolean(),
    rank: z.string().min(1),
    /** assigned item (PLNRAPP-140): an open one makes the task «mine» */
    assigneeId: uuid.nullable().default(null),
    /** the item was turned into this task (PLNRAPP-142): the text is a link to it */
    linkedTaskId: uuid.nullable().default(null),
    /** nesting level, as in a document list (PLNRAPP-143): 0 — top, ≤ CHECKLIST_MAX_INDENT */
    indent: z.number().int().min(0).max(CHECKLIST_MAX_INDENT).default(0),
    createdAt: ts,
    updatedAt: ts,
  }),
  comments: z.object({
    id: uuid,
    spaceId: uuid,
    taskId: uuid,
    authorId: uuid,
    /** thread: a reply to a top-level comment; null — the root itself */
    parentId: uuid.nullable().default(null),
    body: tiptapDoc,
    mentions: z.array(uuid),
    /** assigned comment: assignee and the "done" mark (only on the thread root) */
    assigneeId: uuid.nullable().default(null),
    resolvedAt: ts.nullable().default(null),
    resolvedBy: uuid.nullable().default(null),
    editedAt: ts.nullable(),
    createdAt: ts,
    updatedAt: ts,
  }),
  commentReactions: z.object({
    id: uuid,
    spaceId: uuid,
    commentId: uuid,
    userId: uuid,
    emoji: z.string().min(1).max(32),
    createdAt: ts,
  }),
  attachments: z.object({
    id: uuid,
    spaceId: uuid,
    taskId: uuid,
    commentId: uuid.nullable(),
    fileSha256: z.string(),
    name: z.string(),
    mime: z.string(),
    size: z.number().int(),
    width: z.number().int().nullable(),
    height: z.number().int().nullable(),
    uploadedBy: uuid,
    createdAt: ts,
  }),
  activity: z.object({
    id: uuid,
    spaceId: uuid,
    taskId: uuid,
    actorId: uuid,
    kind: z.enum([
      'created',
      'updated',
      'deleted',
      'assignee_added',
      'assignee_removed',
      'label_added',
      'label_removed',
      'commented',
      'merged_into',
      'merged_from',
    ]),
    changes: z.record(z.string(), z.unknown()),
    viaTokenId: uuid.nullable(),
    via: z.enum(['command']).nullable(),
    createdAt: ts,
  }),
  notifications: z.object({
    id: uuid,
    userId: uuid,
    spaceId: uuid.nullable(),
    kind: z.enum([
      'assigned',
      'mentioned',
      'commented',
      'status_changed',
      'chat_mention',
      'chat_dm',
      'chat_reply',
      'comment_assigned',
      'doc_mention',
      'trial_ending',
      'checklist_assigned',
      'due_today',
      'start_today',
      'doc_comment_assigned',
      'due_changed',
      'due_soon',
      'due_now',
      'risk_radar',
    ]),
    taskId: uuid.nullable(),
    url: z.string().nullable(),
    body: z.string().max(140).nullable(),
    commentId: uuid.nullable(),
    /**
     * status_changed: {statusId: [old, new]}, due_changed: {dueDate: [old, new]} (PLNRAPP-710),
     * as in activity.changes; otherwise null
     */
    changes: z.record(z.string(), z.unknown()).nullable().default(null), // old rows and client cache — without the field
    actorId: uuid,
    readAt: ts.nullable(),
    createdAt: ts,
  }),
  /**
   * Favourites (PLNRAPP-124): personal, in the user's order; refId — the entity id ('w' for the workspace),
   * name and url — a snapshot at the time of adding (nodes show their live name)
   */
  favorites: z.object({
    id: uuid,
    userId: uuid,
    kind: z.enum(['workspace', 'space', 'project', 'doc', 'chat', 'task']),
    refId: z.string().min(1).max(100),
    name: z.string().max(500),
    url: z.string().min(1).max(2000),
    rank: z.string().min(1),
    createdAt: ts,
    updatedAt: ts,
  }),
  savedViews: z.object({
    id: uuid,
    spaceId: uuid,
    userId: uuid.nullable(),
    createdBy: uuid,
    name: z.string(),
    icon: z.string().nullable().optional(), // replica rows before C-schema v13 — without the field
    layout: z.string(),
    node: z.string().nullable().optional(), // replica rows before C-schema v14 — without the field
    filter: z.record(z.string(), z.unknown()),
    config: z.record(z.string(), z.unknown()),
    rank: z.string().min(1),
    createdAt: ts,
    updatedAt: ts,
  }),
  settings: z.object({
    id: z.string(),
    value: z.json(),
    updatedAt: ts,
  }),
} as const;

export interface EntityMeta {
  scope: string;
  write: string;
  bootstrap: boolean;
  indexes: string[];
  /** scope 'space|members' (C-sync v2): container members, rows without spaceId */
  members?: { entity: string; key: string; container: string; via: string };
  /**
   * detail entity (C-sync v3): the rows belong to a task, the client keeps them only for tasks in `_held`;
   * the task id — `changes[].taskId` of pull and the `tasks[]` item of `POST /sync/tasks`. Absent — core.
   */
  detail?: 'tasks';
}

export const ENTITIES = {
  users: { scope: 'global', write: 'server', bootstrap: true, indexes: ['login'] },
  spaces: { scope: 'space', write: 'admin', bootstrap: true, indexes: [] },
  spaceMembers: { scope: 'space', write: 'admin', bootstrap: true, indexes: ['spaceId', 'userId'] },
  projects: { scope: 'space', write: 'member', bootstrap: true, indexes: ['spaceId'] },
  projectMembers: {
    scope: 'space',
    write: 'server',
    bootstrap: true,
    indexes: ['projectId', 'userId'],
  },
  statuses: {
    scope: 'space',
    write: 'admin',
    bootstrap: true,
    indexes: ['spaceId', 'projectId'],
  },
  tasks: {
    scope: 'space',
    write: 'member',
    bootstrap: true,
    indexes: ['spaceId', 'projectId', 'parentId', 'statusId', 'cycleId'],
  },
  taskAssignees: {
    scope: 'space',
    write: 'member',
    bootstrap: true,
    indexes: ['taskId', 'userId'],
  },
  taskWatchers: { scope: 'space', write: 'guest', bootstrap: true, indexes: ['taskId', 'userId'] },
  labels: {
    scope: 'space',
    write: 'member',
    bootstrap: true,
    indexes: ['spaceId', 'projectId'],
  },
  taskLabels: { scope: 'space', write: 'member', bootstrap: true, indexes: ['taskId', 'labelId'] },
  fieldDefs: {
    scope: 'space',
    write: 'member',
    bootstrap: true,
    indexes: ['spaceId', 'projectId'],
  },
  taskLinks: { scope: 'space', write: 'member', bootstrap: true, indexes: ['taskId', 'targetId'] },
  checklistItems: {
    scope: 'space',
    write: 'member',
    bootstrap: true,
    indexes: ['taskId', 'assigneeId'],
  },
  comments: {
    scope: 'space',
    write: 'guest',
    bootstrap: true,
    indexes: ['taskId', 'assigneeId'],
    detail: 'tasks',
  },
  commentReactions: {
    scope: 'space',
    write: 'guest',
    bootstrap: true,
    indexes: ['commentId'],
    detail: 'tasks',
  },
  attachments: {
    scope: 'space',
    write: 'member',
    bootstrap: true,
    indexes: ['taskId', 'commentId'],
  },
  activity: { scope: 'space', write: 'server', bootstrap: false, indexes: ['taskId'] },
  notifications: { scope: 'user', write: 'self', bootstrap: true, indexes: ['taskId', 'userId'] },
  favorites: { scope: 'user', write: 'self', bootstrap: true, indexes: ['refId'] },
  savedViews: { scope: 'space|user', write: 'member|self', bootstrap: true, indexes: ['spaceId'] },
  settings: { scope: 'global', write: 'instance_admin', bootstrap: true, indexes: [] },
} satisfies Record<keyof typeof entitySchemas, EntityMeta>;
