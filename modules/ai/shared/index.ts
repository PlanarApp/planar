import { z } from 'zod';
import {
  MutatorError,
  defineMutator,
  needProjectAdmin,
  type EntityName,
  type SharedModuleManifest,
  type Tx,
} from '@planar/shared';

/** The bot user: login and display name (PLNRAPP-167). */
export const AI_BOT_LOGIN = 'ai';
export const AI_BOT_NAME = 'ИИ';

export const AI_PROVIDERS = ['openai', 'anthropic', 'openai-compatible'] as const;
export type AiProvider = (typeof AI_PROVIDERS)[number];
/** PLNRAPP-189: ready providers for the settings form; a connection stores only provider + baseUrl. */
export const AI_PRESETS: readonly {
  id: string;
  name: string;
  provider: AiProvider;
  baseUrl: string | null;
}[] = [
  { id: 'openai', name: 'OpenAI', provider: 'openai', baseUrl: null },
  { id: 'anthropic', name: 'Anthropic', provider: 'anthropic', baseUrl: null },
  {
    id: 'gemini',
    name: 'Google Gemini',
    provider: 'openai-compatible',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai/',
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    provider: 'openai-compatible',
    baseUrl: 'https://openrouter.ai/api/v1',
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    provider: 'openai-compatible',
    baseUrl: 'https://api.deepseek.com/v1',
  },
  {
    id: 'mistral',
    name: 'Mistral',
    provider: 'openai-compatible',
    baseUrl: 'https://api.mistral.ai/v1',
  },
  {
    id: 'groq',
    name: 'Groq',
    provider: 'openai-compatible',
    baseUrl: 'https://api.groq.com/openai/v1',
  },
];
/** levels as in the core group settings (PLNRAPP-193: was 'instance') */
export const AI_SCOPES = ['workspace', 'space', 'project'] as const;
export type AiScope = (typeof AI_SCOPES)[number];
/** scopeId of the workspace level (the column is not null: one connection per level) */
export const WORKSPACE_SCOPE_ID = '00000000-0000-0000-0000-000000000000';

/** Connection as the client sees it: the key is never returned, only whether it is set. */
export interface AiConnectionView {
  id: string;
  scope: AiScope;
  scopeId: string;
  provider: AiProvider;
  baseUrl: string | null;
  model: string;
  /** USD per 1M tokens; null — unknown, cost is not counted */
  priceIn: number | null;
  priceOut: number | null;
  keySet: true;
  updatedAt: string;
}

const ts = z.iso.datetime();
const uuid = z.uuid();

export const AI_RUNTIMES = ['llm', 'agent'] as const;
export const AI_ACTION_KEY_RE = /^[a-z][a-z0-9_-]{0,49}$/;

/**
 * An AI action of a project (PLNRAPP-168): what a rule `ai_run` runs. The prompt is not stored here — it is
 * the text of the docs page `pageId`, read at the moment of the run.
 */
export const aiActions = z.object({
  id: uuid,
  spaceId: uuid,
  projectId: uuid,
  key: z.string().regex(AI_ACTION_KEY_RE),
  name: z.string().min(1).max(100),
  description: z.string().max(2000).nullable(),
  pageId: uuid.nullable(),
  runtime: z.enum(AI_RUNTIMES),
  /** overrides the model of the connection in force */
  model: z.string().min(1).max(200).nullable(),
  /** «Уточнение»: where a task goes while the AI waits for an answer; null — the status is not changed */
  questionStatusId: uuid.nullable(),
  /** readiness criteria (as in `dpcli accept`): the engine accepts the result by them (PLNRAPP-404);
   * «$ command» — run in the agent's container, exit code 0 passes; the rest — checked by the LLM */
  checks: z.array(z.string().min(1).max(500)).max(20),
  maxOutputTokens: z.number().int().min(100).max(64_000).nullable(),
  /** PLNRAPP-404: runs before the question to a person; null — AI_MAX_ATTEMPTS (3) */
  maxAttempts: z.number().int().min(1).max(10).nullable(),
  /** PLNRAPP-405: every done result also goes through the engine's LLM review with a fresh context */
  review: z.boolean(),
  createdAt: ts,
  updatedAt: ts,
});
export type AiAction = z.infer<typeof aiActions>;

// Tx is typed with core entities; module entities are cast (C-modules)
interface MTx {
  get(e: string, id: string): Promise<unknown>;
  scan(e: string, o: { index: string; eq: unknown }): Promise<unknown[]>;
  put(e: string, row: unknown): Promise<void>;
  patch(e: string, id: string, p: unknown): Promise<void>;
  del(e: string, id: string): Promise<void>;
}
const mtx = (tx: Tx) => tx as unknown as MTx;
const E = 'aiActions' as EntityName;
const bad = (m: string) => new MutatorError('invalid_args', m);

async function need(tx: Tx, id: string) {
  const a = (await mtx(tx).get(E, id)) as AiAction | undefined;
  if (!a) throw new MutatorError('not_found', `aiActions ${id}`);
  return a;
}

/** key is unique in the project; the status and the page — of this project. */
async function check(tx: Tx, a: Pick<AiAction, 'id' | 'projectId'> & Partial<AiAction>) {
  if (a.key !== undefined) {
    const same = (await mtx(tx).scan(E, { index: 'projectId', eq: a.projectId })) as AiAction[];
    if (same.some((x) => x.key === a.key && x.id !== a.id)) throw bad(`key ${a.key} уже есть`);
  }
  if (a.questionStatusId) {
    const s = await tx.get('statuses', a.questionStatusId);
    if (s?.projectId !== a.projectId) throw bad('questionStatusId другого проекта');
  }
  if (a.pageId) {
    const p = (await mtx(tx).get('docsPages', a.pageId)) as
      { projectId: string | null } | undefined;
    if (p?.projectId !== a.projectId) throw bad('pageId: страница другого проекта');
  }
}

const fields = {
  description: aiActions.shape.description.optional(),
  pageId: aiActions.shape.pageId.optional(),
  runtime: aiActions.shape.runtime.optional(),
  model: aiActions.shape.model.optional(),
  questionStatusId: aiActions.shape.questionStatusId.optional(),
  checks: aiActions.shape.checks.optional(),
  maxOutputTokens: aiActions.shape.maxOutputTokens.optional(),
  maxAttempts: aiActions.shape.maxAttempts.optional(),
  review: aiActions.shape.review.optional(),
};

export const mutators = [
  defineMutator({
    name: 'ai.action.create',
    args: z.object({
      id: uuid,
      projectId: uuid,
      key: aiActions.shape.key,
      name: aiActions.shape.name,
      ...fields,
    }),
    async run(tx, a, ctx) {
      const project = await tx.get('projects', a.projectId);
      if (!project) throw new MutatorError('not_found', `project ${a.projectId}`);
      await needProjectAdmin(tx, project.spaceId, a.projectId, ctx.userId);
      await check(tx, a);
      const row: AiAction = {
        id: a.id,
        spaceId: project.spaceId,
        projectId: a.projectId,
        key: a.key,
        name: a.name,
        description: a.description ?? null,
        pageId: a.pageId ?? null,
        runtime: a.runtime ?? 'llm',
        model: a.model ?? null,
        questionStatusId: a.questionStatusId ?? null,
        checks: a.checks ?? [],
        maxOutputTokens: a.maxOutputTokens ?? null,
        maxAttempts: a.maxAttempts ?? null,
        review: a.review ?? false,
        createdAt: ctx.now,
        updatedAt: ctx.now,
      };
      await mtx(tx).put(E, row);
    },
  }),
  defineMutator({
    name: 'ai.action.update',
    args: z.object({
      id: uuid,
      key: aiActions.shape.key.optional(),
      name: aiActions.shape.name.optional(),
      ...fields,
    }),
    async run(tx, { id, ...a }, ctx) {
      const old = await need(tx, id);
      await needProjectAdmin(tx, old.spaceId, old.projectId, ctx.userId);
      const patch = Object.fromEntries(Object.entries(a).filter(([, v]) => v !== undefined));
      if (!Object.keys(patch).length) throw bad('нечего менять');
      await check(tx, { id, projectId: old.projectId, ...patch });
      await mtx(tx).patch(E, id, { ...patch, updatedAt: ctx.now });
    },
  }),
  defineMutator({
    name: 'ai.action.delete',
    args: z.object({ id: uuid }),
    async run(tx, a, ctx) {
      const old = await need(tx, a.id);
      await needProjectAdmin(tx, old.spaceId, old.projectId, ctx.userId);
      await mtx(tx).del(E, a.id);
    },
  }),
];

export const AI_RUN_STATES = [
  'queued',
  'running',
  'waiting_human',
  /** PLNRAPP-405: the run laid the work out into the AI's subtasks; a subtask's outcome runs the action again */
  'waiting_subtasks',
  'done',
  'failed',
  'cancelled',
] as const;
export type AiRunState = (typeof AI_RUN_STATES)[number];
export const AI_RUN_KINDS = [
  'action',
  'comment',
  'mention',
  'checklist',
  'chat',
  'retro',
  'doc_comment',
  'doc_mention',
  // PLNRAPP-932: a text command turned into a plan (no task; tokens and cost count in the limits)
  'command',
  // PLNRAPP-937: a server transcription of speech (no task, no tokens; the log has no words)
  'speech',
] as const;
export type AiRunKind = (typeof AI_RUN_KINDS)[number];
/** A chain of manual restarts (restartOf) is at most this long; more — 409. */
export const MAX_RESTARTS = 3;

/** A run as the client sees it (api/ai); the log is only in the details. */
export interface AiRunView {
  id: string;
  /** null — a chat run */
  taskId: string | null;
  /** a run over a page comment (doc_comment, doc_mention) */
  pageId: string | null;
  projectId: string | null;
  kind: AiRunKind;
  actionId: string | null;
  actionName: string | null;
  state: AiRunState;
  chainDepth: number;
  restartOf: string | null;
  inputTokens: number;
  outputTokens: number;
  cost: number | null;
  /** the model of the run (action, rule or connection); null — unknown (older runs) */
  model: string | null;
  createdAt: string;
  updatedAt: string;
}
export type AiRunDetails = AiRunView & { log: string };
/** PLNRAPP-829: a rule of the task's project with AI actions — a person starts a run by it in the «AI» tab. */
export interface AiTaskRule {
  id: string;
  name: string;
  /** names of the rule's AI actions, in the rule's order */
  actions: string[];
}
/**
 * PLNRAPP-202: the AI works in the background — the indicator on a task, its comment / checklist item and in a chat.
 * Not the run's details: those are in the «AI» tab for those who may see the runs.
 */
export interface AiActivity {
  /** the run */
  id: string;
  kind: AiRunKind;
  /** the comment / checklist item / chat message the run answers; null — the task itself (an action by a rule) */
  itemId: string | null;
  /**
   * failed — the last run of this item failed recently (it was not restarted); queued — the job is not started yet
   * (the debounce, all agents busy): id is the job's, startedAt — when it was queued (PLNRAPP-310)
   */
  state: 'queued' | 'running' | 'waiting_human' | 'waiting_subtasks' | 'failed' | 'done';
  /** an agent in a container: «агент работает N мин» */
  agent: boolean;
  /** the bot user who answers */
  actorId: string | null;
  /** the start of the run (the agent — of its container) */
  startedAt: string;
  /** queued: the rule with an AI action fired and has not run yet (no AI job yet) — not cancellable */
  trigger?: boolean;
}
/** PLNRAPP-319: the AI status of a task in a list row / a board card. */
export const AI_TASK_STATUSES = [
  'queued',
  'running',
  'waiting_human',
  'waiting_subtasks',
  'failed',
  'done',
  'none',
] as const;
export type AiTaskStatus = (typeof AI_TASK_STATUSES)[number];
/**
 * PLNRAPP-319: the state of the task's last AI flow for the list and the board — running while any run of the task
 * runs, else failed when its last finished run (done | failed) failed: failed holds until the next successful run.
 * Tasks with `none` are not listed.
 */
export interface AiTaskRunStatus {
  taskId: string;
  status: Exclude<AiTaskStatus, 'none'>;
  /** the run: the running one, or the failed one */
  runId: string;
  startedAt: string;
  /** failed — when it failed; running — null */
  finishedAt: string | null;
  /** failed — the last line of the run's log; only for those who see the runs of the task (D7), else null */
  error: string | null;
  usage: AiUsage;
}
/** PLNRAPP-402: the cost of the AI's runs of a task; seconds = Σ(finished_at − started_at) of the finished runs */
export interface AiUsage {
  runs: number;
  seconds: number;
  inputTokens: number;
  outputTokens: number;
  /** USD; null — no run has a price */
  cost: number | null;
}
/** PLNRAPP-403: GET api/ai/reports/usage — the cost of the finished runs by task or by day (UTC) */
export interface AiUsageReport {
  groupBy: 'task' | 'day';
  /** key — task id | YYYY-MM-DD; label — «KEY-1 title» | the day */
  rows: (AiUsage & { key: string; label: string })[];
  total: AiUsage;
}
/** Agent log events (PLNRAPP-199): what the agent does in its container, as in the Claude Code chat. */
export const AI_RUN_EVENT_TYPES = ['thought', 'tool_call', 'command', 'output', 'result'] as const;
export type AiRunEventType = (typeof AI_RUN_EVENT_TYPES)[number];
export interface AiRunEvent {
  /** the cursor: `after` of the next request */
  id: number;
  type: AiRunEventType;
  /** the tool of tool_call / command / output, if known */
  tool: string | null;
  /** shortened, secrets masked */
  text: string;
  createdAt: string;
}
export interface AiRunEvents {
  events: AiRunEvent[];
  /** the run's state: the client polls while it is running */
  state: AiRunState;
}
export type AiMonitorRun = AiRunView & { taskKey: string; taskTitle: string; projectName: string };
export interface AiLimits {
  dailyTokens: number | null;
  dailyCost: number | null;
  /** PLNRAPP-408: tasks the AI creates in the project per UTC day */
  dailyTasks: number | null;
}
export interface AiMonitor {
  runs: AiMonitorRun[];
  /** createdAt of the last run, to pass as `cursor`; null — the end */
  next: string | null;
  load: { running: number; waiting: number };
  today: { tokens: number; cost: number };
  enabled: boolean;
  limits: AiLimits;
  /** AI_RUNNER_URL is set: agent actions can start (llm actions do not need it) */
  runner: boolean;
}

// Connections and runs are server tables outside the module gate (ai_connections, ai_runs).
/** PLNRAPP-500: the engines of the monitor — task control (with CI) and harness processing */
export const ENGINE_IDS = ['tasks', 'harness'] as const;
export type EngineId = (typeof ENGINE_IDS)[number];
export const ENGINE_RUN_STATES = ['running', 'done', 'failed', 'aborted'] as const;
export type EngineRunState = (typeof ENGINE_RUN_STATES)[number];
/** running — a pass at work; idle — waits for the schedule; error — the last pass failed; stalled — no passes on schedule */
export type EngineStatus = 'running' | 'idle' | 'error' | 'stalled';

export interface EngineRunView {
  id: string;
  engine: EngineId;
  job: string;
  projectId: string | null;
  projectName: string | null;
  trigger: 'cron' | 'event' | 'manual';
  userName: string | null;
  state: EngineRunState;
  processed: number;
  error: string | null;
  startedAt: string;
  finishedAt: string | null;
}

export interface EngineEventView {
  id: string;
  runId: string;
  engine: EngineId;
  projectId: string | null;
  taskId: string | null;
  level: 'info' | 'action' | 'error';
  text: string;
  at: string;
}

export interface EngineCard {
  engine: EngineId;
  status: EngineStatus;
  /** the current action of the running pass (hidden when it is about another project) */
  current: string | null;
  runningSince: string | null;
  /** the last pass of any result, and the last one that handled something */
  lastRunAt: string | null;
  lastActionAt: string | null;
  lastError: string | null;
  /** PLNRAPP-657: tasks left on the AI without a run (the task control only; 0 for the others) */
  stuck: number;
  /** the schedule in minutes: a pass is expected at least this often */
  everyMin: number;
}

export interface EngineMonitorView {
  /** the AI switch of the instance: off — the engines skip their work */
  enabled: boolean;
  /** a workspace admin: may start a pass by hand */
  canRun: boolean;
  engines: EngineCard[];
  /** the live log: new events after the cursor, oldest first */
  events: EngineEventView[];
}

export interface EngineHistory {
  runs: EngineRunView[];
  next: string | null;
}

export const shared: SharedModuleManifest = {
  id: 'ai',
  mutators,
  entities: {
    aiActions: {
      schema: aiActions,
      meta: { scope: 'space', write: 'admin', bootstrap: true, indexes: ['spaceId', 'projectId'] },
    },
  },
};

export * from './harness.js';
export * from './diff.js';
export * from './command.js';
