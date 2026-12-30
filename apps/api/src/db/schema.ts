// Tables per C-schema v1 (docs/contracts/core.md). Property name = wire field; column — snake_case.
import { sql, type SQL } from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigint,
  bigserial,
  boolean,
  check,
  customType,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

/** rank: fractional-indexing keys are compared byte by byte. */
const rank = customType<{ data: string }>({ dataType: () => 'text COLLATE "C"' });

const id = () =>
  uuid()
    .primaryKey()
    .default(sql`uuidv7()`);
const ts = () => timestamp({ withTimezone: true, mode: 'string' });
const createdAt = () => ts().notNull().defaultNow();
const updatedAt = () => ts().notNull().defaultNow();
// values are contract literals; parameters are not allowed in DDL
const inList = (col: unknown, vals: string[]): SQL =>
  sql`${col} in (${sql.raw(vals.map((v) => `'${v}'`).join(', '))})`;
const doc = () => jsonb().$type<Record<string, unknown>>();
const obj = () => jsonb().$type<Record<string, unknown>>();

export const users = pgTable(
  'users',
  {
    id: id(),
    login: text().notNull(),
    name: text().notNull(),
    email: text(),
    role: text().notNull(),
    avatarFile: text(),
    /** IANA zone (PLNRAPP-160): not synced — only own profile (/api/auth/me); null — not set yet */
    timezone: text(),
    /** PLNRAPP-933: do not show my presence (who has a task open): only own profile, like timezone */
    hidePresence: boolean().notNull().default(false),
    deactivatedAt: ts(),
    /** AI bot (PLNRAPP-167): active, no sign-in; skipped by reminders, notifications, byHuman */
    bot: boolean().notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    passwordHash: text().notNull(),
  },
  (t) => [
    uniqueIndex().on(t.login),
    check('users_role_check', inList(t.role, ['owner', 'admin', 'member', 'guest'])),
  ],
);

export const spaces = pgTable(
  'spaces',
  {
    id: id(),
    name: text().notNull(),
    description: text(),
    color: text(),
    icon: text(),
    leadId: uuid().references(() => users.id),
    rank: rank().notNull(),
    /** members: mirror of the root space (inherit) or own list (custom); existing spaces keep theirs */
    membersMode: text().notNull().default('custom'),
    createdBy: uuid()
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [check('spaces_members_mode_check', inList(t.membersMode, ['inherit', 'custom']))],
);

const spaceId = () =>
  uuid()
    .notNull()
    .references(() => spaces.id);
const userRef = () => uuid().references(() => users.id);

export const spaceMembers = pgTable(
  'space_members',
  {
    id: id(),
    spaceId: spaceId(),
    userId: userRef().notNull(),
    role: text().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex().on(t.spaceId, t.userId),
    index().on(t.userId),
    check('space_members_role_check', inList(t.role, ['admin', 'member', 'guest'])),
  ],
);

export const projects = pgTable(
  'projects',
  {
    id: id(),
    spaceId: spaceId(),
    name: text().notNull(),
    key: text().notNull(),
    description: doc(),
    color: text(),
    icon: text(),
    leadId: userRef(),
    defaultAssigneeId: userRef(),
    rank: rank().notNull(),
    archivedAt: ts(),
    modules: text()
      .array()
      .notNull()
      .default(sql`'{}'`),
    membersMode: text().notNull().default('inherit'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    taskCounter: integer().notNull().default(0),
  },
  (t) => [
    uniqueIndex().on(t.key),
    index().on(t.spaceId),
    check('projects_members_mode_check', inList(t.membersMode, ['inherit', 'custom'])),
  ],
);

export const projectMembers = pgTable(
  'project_members',
  {
    id: id(),
    spaceId: spaceId(),
    projectId: uuid()
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    userId: userRef().notNull(),
    role: text().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex().on(t.projectId, t.userId),
    index().on(t.userId),
    check('project_members_role_check', inList(t.role, ['admin', 'member', 'guest'])),
  ],
);

export const statuses = pgTable(
  'statuses',
  {
    id: id(),
    spaceId: spaceId(),
    projectId: uuid()
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    name: text().notNull(),
    category: text().notNull(),
    color: text().notNull(),
    rank: rank().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index().on(t.spaceId),
    index().on(t.projectId),
    check(
      'statuses_category_check',
      inList(t.category, ['backlog', 'todo', 'in_progress', 'done', 'cancelled']),
    ),
  ],
);

export const tasks = pgTable(
  'tasks',
  {
    id: id(),
    spaceId: spaceId(),
    projectId: uuid()
      .notNull()
      .references(() => projects.id),
    number: integer(),
    parentId: uuid().references((): AnyPgColumn => tasks.id),
    statusId: uuid()
      .notNull()
      .references(() => statuses.id),
    title: text().notNull(),
    description: doc(),
    priority: integer().notNull(),
    rank: rank().notNull(),
    dueDate: date({ mode: 'string' }),
    startDate: date({ mode: 'string' }),
    dueTime: text(),
    startTime: text(),
    // remind this many minutes before dueDate+dueTime; null with a dueTime — 10, 0 — only at the due time
    dueRemindMin: integer(),
    createdBy: userRef().notNull(),
    completedAt: ts(),
    fields: obj().notNull().default({}),
    cycleId: uuid(),
    archivedAt: ts(),
    archivedBy: userRef(),
    // PLNRAPP-576: assigned comments of the task itself (not subtasks); maintained by ServerTx
    commentsAssigned: integer().notNull().default(0),
    commentsResolved: integer().notNull().default(0),
    commentsOpenAssignees: uuid()
      .array()
      .notNull()
      .default(sql`'{}'`),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex().on(t.projectId, t.number),
    index().on(t.spaceId),
    index().on(t.parentId),
    index().on(t.statusId),
    index().on(t.cycleId),
  ],
);

const taskRef = () =>
  uuid()
    .notNull()
    .references(() => tasks.id);

export const taskAssignees = pgTable(
  'task_assignees',
  {
    id: id(),
    spaceId: spaceId(),
    taskId: taskRef(),
    userId: userRef().notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex().on(t.taskId, t.userId), index().on(t.userId)],
);

export const taskWatchers = pgTable(
  'task_watchers',
  {
    id: id(),
    spaceId: spaceId(),
    taskId: taskRef(),
    userId: userRef().notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex().on(t.taskId, t.userId), index().on(t.userId)],
);

export const labels = pgTable(
  'labels',
  {
    id: id(),
    spaceId: spaceId(),
    projectId: uuid()
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    name: text().notNull(),
    color: text().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index().on(t.spaceId), index().on(t.projectId)],
);

export const taskLabels = pgTable(
  'task_labels',
  {
    id: id(),
    spaceId: spaceId(),
    taskId: taskRef(),
    labelId: uuid()
      .notNull()
      .references(() => labels.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex().on(t.taskId, t.labelId), index().on(t.labelId)],
);

export const fieldDefs = pgTable(
  'field_defs',
  {
    id: id(),
    spaceId: spaceId(),
    projectId: uuid()
      .notNull()
      .references(() => projects.id),
    name: text().notNull(),
    type: text().notNull(),
    options: obj().notNull(),
    rank: rank().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index().on(t.spaceId),
    index().on(t.projectId),
    check(
      'field_defs_type_check',
      inList(t.type, ['text', 'number', 'date', 'select', 'user', 'url', 'money']),
    ),
  ],
);

export const taskLinks = pgTable(
  'task_links',
  {
    id: id(),
    spaceId: spaceId(),
    taskId: taskRef(),
    targetId: taskRef(),
    kind: text().notNull(),
    createdBy: userRef().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    // one row per pair in either direction
    uniqueIndex('task_links_pair_uq').on(
      sql`least(${t.taskId}, ${t.targetId})`,
      sql`greatest(${t.taskId}, ${t.targetId})`,
    ),
    index().on(t.taskId),
    index().on(t.targetId),
    check('task_links_kind_check', inList(t.kind, ['blocks', 'relates', 'duplicates'])),
    check('task_links_self_check', sql`${t.taskId} <> ${t.targetId}`),
  ],
);

export const checklistItems = pgTable(
  'checklist_items',
  {
    id: id(),
    spaceId: spaceId(),
    taskId: taskRef(),
    text: text().notNull(),
    done: boolean().notNull(),
    rank: rank().notNull(),
    assigneeId: uuid(),
    linkedTaskId: uuid(),
    indent: integer().notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index().on(t.taskId), index().on(t.assigneeId)],
);

export const comments = pgTable(
  'comments',
  {
    id: id(),
    spaceId: spaceId(),
    taskId: taskRef(),
    authorId: userRef().notNull(),
    parentId: uuid(),
    body: jsonb().$type<Record<string, unknown>>().notNull(),
    mentions: uuid()
      .array()
      .notNull()
      .default(sql`'{}'`),
    assigneeId: uuid(),
    resolvedAt: ts(),
    resolvedBy: uuid(),
    editedAt: ts(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index().on(t.taskId), index().on(t.assigneeId)],
);

export const commentReactions = pgTable(
  'comment_reactions',
  {
    id: id(),
    spaceId: spaceId(),
    commentId: uuid()
      .notNull()
      .references(() => comments.id),
    userId: userRef().notNull(),
    emoji: text().notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex().on(t.commentId, t.userId, t.emoji)],
);

export const attachments = pgTable(
  'attachments',
  {
    id: id(),
    spaceId: spaceId(),
    taskId: taskRef(),
    commentId: uuid().references(() => comments.id),
    fileSha256: text().notNull(),
    name: text().notNull(),
    mime: text().notNull(),
    size: bigint({ mode: 'number' }).notNull(),
    width: integer(),
    height: integer(),
    uploadedBy: userRef().notNull(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.taskId), index().on(t.commentId)],
);

export const activity = pgTable(
  'activity',
  {
    id: id(),
    // the space's journal and notifications go with it (space.delete with content)
    spaceId: uuid()
      .notNull()
      .references(() => spaces.id, { onDelete: 'cascade' }),
    taskId: uuid().notNull(),
    actorId: userRef().notNull(),
    kind: text().notNull(),
    changes: obj().notNull(),
    viaTokenId: uuid(),
    // PLNRAPP-932: 'command' — made by a text command
    via: text(),
    createdAt: createdAt(),
  },
  (t) => [
    index().on(t.taskId, t.createdAt),
    // PLNRAPP-931: the time machine reads the activity after a moment across a project's tasks
    index().on(t.createdAt),
    check(
      'activity_kind_check',
      inList(t.kind, [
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
    ),
  ],
);

// Favourites (PLNRAPP-124): personal; refId without FK — the entity can be of any kind (node, doc, chat, task)
export const favorites = pgTable(
  'favorites',
  {
    id: id(),
    userId: userRef().notNull(),
    kind: text().notNull(),
    refId: text().notNull(),
    name: text().notNull(),
    url: text().notNull(),
    rank: rank().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex().on(t.refId, t.userId, t.kind), // refId first: Tx.scan({index: 'refId'})
    check(
      'favorites_kind_check',
      inList(t.kind, ['workspace', 'space', 'project', 'doc', 'chat', 'task']),
    ),
  ],
);

export const notifications = pgTable(
  'notifications',
  {
    id: id(),
    userId: userRef().notNull(),
    spaceId: uuid().references(() => spaces.id, { onDelete: 'cascade' }),
    kind: text().notNull(),
    taskId: uuid(),
    url: text(),
    body: text(),
    commentId: uuid(),
    changes: obj(),
    actorId: userRef().notNull(),
    readAt: ts(),
    createdAt: createdAt(),
  },
  (t) => [
    index().on(t.taskId),
    index().on(t.userId, t.createdAt),
    check(
      'notifications_kind_check',
      inList(t.kind, [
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
    ),
  ],
);

export const savedViews = pgTable(
  'saved_views',
  {
    id: id(),
    spaceId: spaceId(),
    userId: userRef(),
    createdBy: userRef().notNull(),
    name: text().notNull(),
    icon: text(),
    layout: text().notNull(),
    node: text(),
    filter: obj().notNull(),
    config: obj().notNull(),
    rank: rank().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index().on(t.spaceId)],
);

export const settings = pgTable('settings', {
  id: text().primaryKey(),
  value: jsonb().$type<unknown>().notNull(),
  updatedAt: updatedAt(),
});

// Non-syncable tables (server only): references to users — ON DELETE CASCADE.
const cascadeUser = () =>
  uuid()
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' });

export const sessions = pgTable(
  'sessions',
  {
    id: text().primaryKey(),
    userId: cascadeUser(),
    createdAt: createdAt(),
    expiresAt: ts().notNull(),
    lastSeenAt: ts().notNull().defaultNow(),
    userAgent: text(),
    /** null — full session; 'mfa' — password accepted, waiting for the second factor; 'setup' — 2FA is required by policy, not set up yet; 'handoff' — one-time sign-in token, not a cookie */
    state: text(),
    /** app lock: set — the session is locked until unlock (passkey/TOTP) */
    lockedAt: ts(),
  },
  (t) => [
    index().on(t.userId),
    check(
      'sessions_state_check',
      sql`${t.state} is null or ${t.state} in ('mfa', 'setup', 'handoff')`,
    ),
  ],
);

/** 2FA and app lock settings of a user (secrets — not in users: users is synced to clients). */
export const userSecurity = pgTable('user_security', {
  userId: uuid()
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  /** base32 TOTP secret; totpEnabled false — set up, not confirmed with a code yet */
  totpSecret: text(),
  totpEnabled: boolean().notNull().default(false),
  /** last accepted TOTP time step: a code is not accepted twice */
  totpStep: bigint({ mode: 'number' }),
  /** sha256 of unused recovery codes */
  recoveryCodes: text()
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  /** app lock on every open of the app */
  lockOnOpen: boolean().notNull().default(false),
  /** app lock after N minutes of inactivity; null — off */
  lockMinutes: integer(),
  /** on lock the client clears its local replica */
  lockWipe: boolean().notNull().default(false),
  updatedAt: updatedAt(),
});

export const passkeys = pgTable(
  'passkeys',
  {
    /** credential id, base64url */
    id: text().primaryKey(),
    userId: cascadeUser(),
    name: text().notNull(),
    publicKey: text().notNull(),
    counter: bigint({ mode: 'number' }).notNull().default(0),
    transports: text().array(),
    createdAt: createdAt(),
    lastUsedAt: ts(),
  },
  (t) => [index().on(t.userId)],
);

/** WebAuthn challenges (5 minutes, one use); userId null — passwordless sign-in. */
export const authChallenges = pgTable('auth_challenges', {
  id: text().primaryKey(),
  challenge: text().notNull(),
  userId: uuid().references(() => users.id, { onDelete: 'cascade' }),
  expiresAt: ts().notNull(),
});

/** Y.Doc state of collaborative editing (P3-ydoc): doc_id = `docs:<uuid>` | `task:<uuid>`. */
const bytea = customType<{ data: Buffer }>({ dataType: () => 'bytea' });
export const ydocs = pgTable('ydocs', {
  docId: text().primaryKey(),
  state: bytea().notNull(),
  updatedAt: updatedAt(),
});

export const files = pgTable('files', {
  sha256: text().primaryKey(),
  size: bigint({ mode: 'number' }).notNull(),
  mime: text().notNull(),
  width: integer(),
  height: integer(),
  createdBy: uuid()
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  createdAt: createdAt(),
});

export const fileUploads = pgTable(
  'file_uploads',
  {
    sha256: text()
      .notNull()
      .references(() => files.sha256, { onDelete: 'cascade' }),
    userId: cascadeUser(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.sha256, t.userId] })],
);

/** sha256 of attachments deleted in the app (trigger on attachments delete) — the night purge queue, jobs/files.ts. */
export const filesDeleted = pgTable('files_deleted', {
  sha256: text().primaryKey(),
  deletedAt: ts().notNull().defaultNow(),
});

/** Due reminders already sent (jobs/due.ts): deleting the notification does not make it fire again. */
export const dueReminders = pgTable(
  'due_reminders',
  {
    userId: cascadeUser(),
    taskId: uuid()
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    kind: text().notNull(),
    /** the firing: the local day (due_today/start_today) or the moment (due_soon/due_now) */
    mark: text().notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.taskId, t.kind, t.mark] })],
);

export const loginAttempts = pgTable('login_attempts', {
  key: text().primaryKey(),
  attempts: integer().notNull(),
  windowStartedAt: ts().notNull(),
});

export const pushSubscriptions = pgTable(
  'push_subscriptions',
  {
    id: id(),
    userId: cascadeUser(),
    endpoint: text().notNull().unique(),
    p256dh: text().notNull(),
    auth: text().notNull(),
    userAgent: text(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.userId)],
);

export const clientMutations = pgTable('client_mutations', {
  clientId: uuid().primaryKey(),
  userId: cascadeUser(),
  lastMutationId: bigint({ mode: 'number' }).notNull(),
  /** recent rejections: a retry whose answer was lost gets the refusal again, not ok */
  rejected: jsonb()
    .$type<{ id: number; code: string; message: string }[]>()
    .notNull()
    .default(sql`'[]'::jsonb`),
  updatedAt: updatedAt(),
});

export const changes = pgTable(
  'changes',
  {
    seq: bigserial({ mode: 'number' }).primaryKey(),
    spaceId: uuid(),
    userId: uuid(),
    /** project of the row (PJ-11): pull skips rows of projects hidden from the user */
    projectId: uuid(),
    entity: text().notNull(),
    id: text().notNull(),
    op: text().notNull(),
    data: jsonb(),
    createdAt: createdAt(),
  },
  (t) => [
    index().on(t.spaceId, t.seq),
    index().on(t.userId, t.seq),
    check('changes_op_check', inList(t.op, ['put', 'del'])),
  ],
);

export const apiTokens = pgTable(
  'api_tokens',
  {
    id: id(),
    userId: cascadeUser(),
    name: text().notNull(),
    tokenSha256: text().notNull().unique(),
    prefix: text().notNull(),
    scope: text().notNull(),
    expiresAt: ts(),
    lastUsedAt: ts(),
    revokedAt: ts(),
    createdAt: createdAt(),
    /** OAuth grant (MCP connectors, docs/guides/mcp.md): the access token is this row, rotated by refresh */
    oauthClientId: uuid().references(() => oauthClients.id, { onDelete: 'cascade' }),
    refreshSha256: text().unique(),
  },
  (t) => [
    index().on(t.userId),
    check('api_tokens_scope_check', inList(t.scope, ['read', 'write'])),
  ],
);

/** OAuth clients from dynamic registration (RFC 7591): public clients, PKCE only. */
export const oauthClients = pgTable('oauth_clients', {
  id: id(),
  name: text().notNull(),
  redirectUris: jsonb().$type<string[]>().notNull(),
  createdAt: createdAt(),
});

/** One-time authorization codes (10 minutes); only sha256 is stored. */
export const oauthCodes = pgTable('oauth_codes', {
  codeSha256: text().primaryKey(),
  clientId: uuid()
    .notNull()
    .references(() => oauthClients.id, { onDelete: 'cascade' }),
  userId: cascadeUser(),
  redirectUri: text().notNull(),
  codeChallenge: text().notNull(),
  scope: text().notNull(),
  expiresAt: ts().notNull(),
  createdAt: createdAt(),
});

/** PLNRAPP-936: own day plan settings (server only; the ICS link holds a secret — never sent back) */
export const dayPlanPrefs = pgTable('day_plan_prefs', {
  userId: uuid()
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  /** working hours, 'HH:MM' */
  workStart: text().notNull().default('09:00'),
  workEnd: text().notNull().default('18:00'),
  /** estimate of a task without one, minutes */
  defaultMinutes: integer().notNull().default(60),
  icsUrl: text(),
  updatedAt: updatedAt(),
});
