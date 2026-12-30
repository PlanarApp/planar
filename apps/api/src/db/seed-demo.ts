// Demo seed (C-launch-demo v1): tsx --conditions=source src/db/seed-demo.ts [--reset]; in the image: node dist/db/seed-demo.js [--reset]
// English, deterministic (ids and values are derived from fixed keys, dates are offsets from `now`).
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { eq, sql } from 'drizzle-orm';
import { generateNKeysBetween } from 'fractional-indexing';
import { dashboardsBoards, dashboardsWidgets } from '@planar/module-dashboards/api/schema';
import {
  docsComments,
  docsPages,
  docsTaskLinks,
  docsVersions,
} from '@planar/module-docs/api/schema';
import {
  chatChannels,
  chatMembers,
  chatMessages,
  chatReactions,
  chatReads,
} from '@planar/module-chat/api/schema';
import {
  goalsGoals,
  goalsKeyResults,
  goalsMilestones,
  goalsMilestoneTasks,
} from '@planar/module-goals/api/schema';
import { automationsRules } from '@planar/module-automations/api/schema';
import { gitlabBranches, gitlabMrs, gitlabProjectSettings } from '@planar/module-gitlab/api/schema';
import { githubCommits, githubPrs } from '@planar/module-github/api/schema';
import {
  aiActions,
  aiEmailBatches,
  aiHarnessPacks,
  aiEngineEvents,
  aiEngineRuns,
  aiProjectLimits,
  aiRetro,
  aiRetroProposals,
  aiRunEvents,
  aiRuns,
  aiSettings,
} from '@planar/module-ai/api/schema';
import {
  catalogTitle,
  diffBlock,
  PACKS_ROOT_TITLE,
  RETRO_TITLE,
  packPages,
  parsePack,
  plainText,
  readCatalogPack,
} from '@planar/module-ai/api';
import { markdownToDoc } from '@planar/editor/markdown';
import { formsForms, formsLinks } from '@planar/module-forms/api/schema';
import { recurringRules } from '@planar/module-recurring/api/schema';
import { templatesTemplates } from '@planar/module-templates/api/schema';
import { workloadCapacities } from '@planar/module-workload/api/schema';
import { radarSettings } from '@planar/module-radar/api/schema';
import { sprintsCycles, sprintsSettings } from '@planar/module-sprints/api/schema';
import { timeEntries, timeEstimates } from '@planar/module-time/api/schema';
import {
  DATA_MODULE_IDS,
  extractMentions,
  isDataModule,
  textToDoc,
  WORKSPACE_DATA_MODULE_IDS,
} from '@planar/shared';
import { installed } from '../modules/installed.js';
import { recountAssignedComments } from './comment-counters.js';
import { createDb, migrate, type Db } from './index.js';
import { filePath } from '../files/store.js';
import * as s from './schema.js';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/** Deterministic uuid from a key. */
const uid = (key: string) => {
  const h = createHash('sha1').update(`planar-demo:${key}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
};
/** Fixed-seed PRNG (mulberry32). */
function prng(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const USERS = [
  ['maya', 'Maya Chen', 'owner', '#6366f1'],
  ['demo', 'Demo User', 'admin', '#0ea5e9'],
  ['liam', 'Liam Walker', 'member', '#10b981'],
  ['sofia', 'Sofia Rossi', 'member', '#f43f5e'],
  ['noah', 'Noah Kim', 'member', '#f59e0b'],
  ['ava', 'Ava Patel', 'member', '#8b5cf6'],
  ['omar', 'Omar Haddad', 'member', '#14b8a6'],
  ['emma', 'Emma Larsen', 'member', '#ec4899'],
  ['jack', 'Jack Turner', 'member', '#64748b'],
  ['nina', 'Nina Volkova', 'guest', '#84cc16'],
] as const;

const STATUSES = [
  ['Backlog', 'backlog', '#94a3b8'],
  ['Todo', 'todo', '#3b82f6'],
  ['In progress', 'in_progress', '#f59e0b'],
  ['Done', 'done', '#22c55e'],
  ['Cancelled', 'cancelled', '#ef4444'],
] as const;
const LABELS = [
  ['bug', '#ef4444'],
  ['feature', '#3b82f6'],
  ['improvement', '#22c55e'],
  ['docs', '#a855f7'],
  ['research', '#f59e0b'],
] as const;

// Workspace = root space (settings root_space, workspace): without it group tabs have no scope
const WORKSPACE = { name: 'Brightwave', color: '#6366f1', icon: '🌊' };
/** Every installed shared module except the example one (hello), and the workspace switches of data modules (PLNRAPP-241) */
const SHARED_MODULES = installed
  .map((m) => m.api.id)
  .filter((id) => (!isDataModule(id) || WORKSPACE_DATA_MODULE_IDS.includes(id)) && id !== 'hello');
/** `space` of DOCS / CHANNELS at the Workspace level */
const ROOT = -1;
// node icons are emoji (NodeIcon)
const SPACES = [
  ['Product', 'Roadmap, discovery and customer feedback', '#6366f1', '🧭'],
  ['Engineering', 'Platform and mobile development', '#0ea5e9', '⚙️'],
  ['Marketing', 'Campaigns, content and launch', '#ec4899', '📣'],
  ['Design', 'Design system and product design', '#8b5cf6', '🎨'],
  ['Support', 'Help center and customer success', '#10b981', '🛟'],
] as const;

// task: [title, status 0-4, priority 0-4, due offset in days | null, assignees, labels, parent index | undefined]
type T = [string, number, number, number | null, string, string, number?];
const PROJECTS: { space: number; name: string; key: string; icon: string; tasks: T[] }[] = [
  {
    space: 0,
    name: 'Roadmap',
    key: 'RDM',
    icon: '🗺️',
    tasks: [
      ['Define Q4 product goals', 3, 3, -12, 'maya', 'research'],
      ['Customer interview synthesis', 3, 2, -6, 'demo,sofia', 'research'],
      ['Public beta announcement plan', 2, 4, 0, 'maya,demo', 'feature'], // due today: due_today (PLNRAPP-161)
      ['Pricing page experiments', 2, 3, 9, 'sofia', 'improvement'],
      ['Onboarding checklist for new workspaces', 1, 3, 12, 'demo', 'feature'],
      ['Reduce time-to-first-task', 1, 2, 18, 'demo,liam', 'improvement'],
      ['Import from CSV: edge cases', 2, 3, -2, 'noah', 'bug'],
      ['Usage analytics dashboard spec', 1, 2, 25, 'sofia', 'docs'],
      ['Collect feature requests from forum', 0, 1, null, 'demo', 'research'],
      ['Dark mode polish', 0, 1, 38, 'ava', 'improvement'],
      ['Draft customer survey', 1, 2, 16, 'sofia', 'research', 8],
      ['Define survey audience', 3, 1, -3, 'demo', 'research', 10],
      ['Prepare in-app banner', 3, 2, -1, 'ava', 'feature', 2],
    ],
  },
  {
    space: 1,
    name: 'Platform',
    key: 'PLT',
    icon: '🧱',
    tasks: [
      ['Migrate sessions to Redis-free store', 3, 3, -18, 'liam', 'improvement'],
      ['Rate limiting for public API', 3, 3, -16, 'noah', 'feature'],
      ['Fix webhook retry backoff', 3, 2, -15, 'omar', 'bug'],
      ['Add API v2 pagination', 2, 4, 3, 'liam,demo', 'feature'],
      ['Search index rebuild is slow', 2, 4, -1, 'noah', 'bug'],
      ['Audit log export', 2, 3, 6, 'omar', 'feature'],
      ['Write API v2 migration guide', 1, 2, 0, 'demo,maya', 'docs'], // My day: today
      ['Upgrade Postgres to 17', 1, 3, 20, 'liam', 'improvement'],
      ['Flaky e2e test on Safari', 1, 2, 5, 'jack', 'bug'],
      ['Background job dashboard', 1, 2, 0, 'omar,maya', 'feature'], // My day: today
      ['Reduce Docker image size', 0, 1, null, 'jack', 'improvement'],
      ['Support SAML SSO', 0, 3, 40, 'noah', 'feature'],
      ['Cursor tokens for pagination', 2, 3, 4, 'liam', 'feature', 3],
      ['Update OpenAPI examples', 1, 1, 7, 'demo', 'docs', 3],
      // merged into «Search index rebuild is slow» (PLNRAPP-117, bulk): cancelled + link:3, link:4 «duplicates»
      ['Reindex takes minutes after deploy', 4, 2, null, 'noah', 'bug'],
      ['Search results stale after reindex', 4, 2, null, 'liam', 'bug'],
      // a closed subtask of «Add API v2 pagination»: the «Closed N» accordion in the card (PLNRAPP-542)
      ['Draft cursor pagination RFC', 3, 2, -4, 'liam', 'docs', 3],
      // today, closed: not in My day — it shows only unfinished tasks (PLNRAPP-868)
      ['Review API v2 changelog', 3, 2, 0, 'demo,maya', 'docs'],
      ['Benchmark legacy pagination', 4, 1, 0, 'demo,maya', 'improvement'],
    ],
  },
  {
    space: 1,
    name: 'Mobile',
    key: 'MOB',
    icon: '📱',
    tasks: [
      ['Offline mode for task list', 2, 4, 10, 'ava,jack', 'feature'],
      ['Push notification permissions flow', 1, 3, 14, 'ava', 'feature'],
      ['Crash on cold start (Android 12)', 2, 4, -4, 'jack', 'bug'],
      ['Biometric unlock', 0, 2, 35, 'ava', 'feature'],
      ['App store screenshots', 1, 2, 17, 'emma', 'docs'],
      ['Swipe actions on tasks', 3, 2, -9, 'jack', 'improvement'],
      ['Tablet layout', 0, 1, null, 'ava', 'improvement'],
      ['Share sheet integration', 1, 2, 24, 'jack', 'feature'],
    ],
  },
  {
    space: 2,
    name: 'Launch',
    key: 'MKT',
    icon: '🚀',
    tasks: [
      ['Launch landing page copy', 2, 4, 3, 'emma,demo', 'docs'],
      ['Press kit and logos', 2, 3, 8, 'emma,maya', 'docs'], // My day: later
      ['Product Hunt launch plan', 1, 4, 20, 'sofia,emma', 'feature'],
      ['Launch webinar outline', 1, 3, 1, 'demo,maya', 'research'], // My day: tomorrow
      ['Email sequence for beta users', 2, 3, -3, 'emma', 'feature'],
      ['Partner outreach list', 3, 2, -11, 'sofia', 'research'],
      ['Case study: Northwind Logistics', 1, 2, 30, 'emma', 'docs'],
      ['Social media calendar', 3, 2, -7, 'emma', 'docs'],
      ['Blog: how we plan sprints', 0, 1, 42, 'demo', 'docs'],
      ['Newsletter signup A/B test', 1, 2, 13, 'sofia', 'improvement'],
    ],
  },
  {
    space: 3,
    name: 'Design System',
    key: 'DSG',
    icon: '🧩',
    tasks: [
      ['Audit button variants', 3, 2, -14, 'ava', 'research'],
      ['Spacing and typography tokens', 3, 3, -8, 'ava,nina', 'feature'],
      ['Empty states illustrations', 2, 3, 7, 'nina', 'feature'],
      ['Accessible color contrast pass', 2, 4, 2, 'ava', 'improvement'],
      ['Icon set cleanup', 1, 2, 15, 'nina', 'improvement'],
      ['Board card redesign', 1, 3, 21, 'ava,demo', 'feature'],
      ['Mobile navigation patterns', 0, 2, null, 'nina', 'research'],
      ['Document component usage rules', 1, 2, 28, 'ava', 'docs'],
    ],
  },
  {
    space: 4,
    name: 'Help Center',
    key: 'SUP',
    icon: '💬',
    tasks: [
      ['Article: connecting GitLab', 3, 2, -10, 'jack', 'docs'],
      ['Article: setting up recurring tasks', 2, 2, -1, 'demo,maya', 'docs'], // My day: overdue
      ['Refund request from Acme Corp', 2, 4, -1, 'omar', 'bug'],
      ['Triage backlog of old tickets', 1, 3, 4, 'jack,omar', 'improvement'],
      ['Chatbot answers review', 1, 2, 19, 'demo', 'research'],
      ['Weekly support triage', 1, 3, 2, 'omar', 'improvement'],
      ['Customer says exports are empty', 2, 4, -2, 'jack', 'bug'],
      ['Translate top 10 articles', 0, 1, 45, 'nina', 'docs'],
      ['Update status page template', 3, 1, -5, 'omar', 'docs'],
    ],
  },
  // no tasks: exists for the catalog pack «Продажи» (AIP-5)
  { space: 2, name: 'Продажи', key: 'SLS', icon: '💼', tasks: [] },
];

const COMMENTS: [string, number, string, string][] = [
  // [project key, task index, author, text]
  ['RDM', 2, 'maya', 'Draft is ready. @demo can you review the timeline section before Friday?'],
  ['RDM', 2, 'demo', 'On it. I will also check the dates against the @emma launch calendar.'],
  [
    'RDM',
    6,
    'noah',
    'Reproduced with a 50k row file. Quoted fields with line breaks are the culprit.',
  ],
  ['PLT', 3, 'liam', 'Cursor format is final. @demo please update the docs once this lands.'],
  ['PLT', 3, 'demo', 'Will do. Adding a migration guide section for it.'],
  [
    'PLT',
    4,
    'noah',
    'Rebuild takes 11 min on staging. Profiling shows the tokenizer is the hot spot, @liam.',
  ],
  ['PLT', 4, 'liam', 'Let us batch updates in chunks of 500 and see.'],
  ['MOB', 2, 'jack', 'Only on Pixel 6 with Android 12. @ava have you seen this on iOS?'],
  ['MOB', 0, 'ava', 'Sync conflict strategy: last write wins per field. Thoughts, @maya?'],
  ['MKT', 0, 'emma', 'Headline v2 tests better in the quick poll. @demo please take a look.'],
  ['MKT', 4, 'sofia', 'Sequence is 5 emails over 3 weeks. Subject lines are in the doc.'],
  ['DSG', 3, 'ava', 'Three tokens fail AA on dark backgrounds. List is attached to the doc.'],
  ['SUP', 2, 'omar', 'Customer is on the annual plan. @maya do we approve a prorated refund?'],
  ['SUP', 2, 'maya', 'Yes, prorated is fine. Please confirm with finance.'],
  [
    'SUP',
    6,
    'jack',
    'Looks like exports fail when a custom field name contains a slash. Filing a fix.',
  ],
];

// checklist item `key:task:item` turned into a subtask (PLNRAPP-142): its text links to the task
const CHECK_LINKS: Record<string, [string, number]> = { 'RDM:2:1': ['RDM', 12] };
// nested checklist items `key:task:item` (PLNRAPP-143): under the item above
const CHECK_NESTED = new Set(['RDM:2:1', 'PLT:3:3']);

const CHECKLISTS: [string, number, [string, boolean][]][] = [
  [
    'RDM',
    2,
    [
      ['Write announcement post', true],
      ['Prepare in-app banner', true],
      ['Notify beta users', false],
      ['Schedule social posts', false],
    ],
  ],
  [
    'PLT',
    3,
    [
      ['Design cursor format', true],
      ['Implement list endpoints', true],
      ['Update OpenAPI spec', false],
      ['Add contract tests', false],
    ],
  ],
  [
    'MOB',
    0,
    [
      ['Local database schema', true],
      ['Queue for pending changes', false],
      ['Conflict resolution UI', false],
    ],
  ],
  [
    'MKT',
    0,
    [
      ['Hero section', true],
      ['Feature grid', false],
      ['Pricing teaser', false],
      ['Legal review', false],
    ],
  ],
  [
    'DSG',
    3,
    [
      ['Audit light theme', true],
      ['Audit dark theme', false],
      ['Fix failing tokens', false],
    ],
  ],
  [
    'SUP',
    1,
    [
      ['Outline article', true],
      ['Record short video', false],
      ['Publish to help center', false],
    ],
  ],
];

// space ROOT — Workspace; project — project key (the page lives in that project's space)
const DOCS: {
  space: number;
  project?: string;
  title: string;
  icon: string;
  paras: string[];
  parent?: number;
  /** in the project's Archive since N days ago (PLNRAPP-154) */
  archived?: number;
}[] = [
  {
    space: 0,
    title: 'Product vision',
    icon: '🧭',
    paras: [
      'Brightwave helps small teams plan, track and ship work in one place.',
      'Our focus this year: faster onboarding, reliable sprints and a calm interface.',
    ],
  },
  {
    space: 0,
    title: 'Q4 goals',
    icon: '🎯',
    parent: 0,
    paras: [
      'Reach 1,000 active teams.',
      'Launch the public beta and collect 100 pieces of feedback.',
    ],
  },
  {
    space: 1,
    title: 'Architecture overview',
    icon: '🏗️',
    paras: [
      'The API is a NestJS service on Postgres. Clients sync through a change log.',
      'Modules extend the core with their own tables and mutators.',
    ],
  },
  {
    space: 1,
    title: 'On-call runbook',
    icon: '🚨',
    parent: 2,
    paras: [
      '1. Check the health endpoint.',
      '2. Look at slow queries in the last hour.',
      '3. Page the platform lead if errors stay above 2% for 10 minutes.',
    ],
  },
  {
    space: 2,
    title: 'Launch messaging',
    icon: '📣',
    paras: ['Tagline: Plan less, ship more.', 'Audience: product teams of 5 to 50 people.'],
  },
  {
    space: 3,
    title: 'Design principles',
    icon: '🎨',
    paras: ['Calm, dense, keyboard friendly.', 'Every screen has a clear primary action.'],
  },
  {
    space: 4,
    title: 'Support playbook',
    icon: '🛟',
    paras: [
      'First response within 4 working hours.',
      'Escalate refunds above 500 USD to the owner.',
    ],
  },
  {
    space: ROOT,
    title: 'Welcome to Brightwave',
    icon: '👋',
    paras: [
      'Brightwave is a 10-person product team. Everything we plan, discuss and ship lives here.',
      'Start with My work: your tasks for today, mentions and things waiting for you.',
      'Each space has its own projects, docs and chats. Company-wide pages and #general live at the top level.',
    ],
  },
  {
    space: ROOT,
    title: 'Team handbook',
    icon: '📘',
    parent: 7,
    paras: [
      'We plan in two-week sprints and demo every other Thursday.',
      'Ask in chat first, write it down in docs second, track it as a task third.',
      'Core hours: 11:00 to 16:00 in your time zone.',
    ],
  },
  {
    space: 1,
    project: 'PLT',
    title: 'API v2 spec',
    icon: '📐',
    paras: [
      'List endpoints return cursor tokens instead of page numbers.',
      'Every response carries a request id for support.',
      'v1 stays available for 12 months after the v2 release.',
    ],
  },
  {
    space: 2,
    project: 'MKT',
    title: 'Launch checklist',
    icon: '✅',
    paras: [
      'T-14: landing page and press kit ready.',
      'T-7: email sequence scheduled, partners briefed.',
      'T-0: Product Hunt post at 00:01 PT, team on chat all day.',
    ],
  },
  {
    space: 1,
    project: 'PLT',
    title: 'API v1 deprecation notes (old)',
    icon: '🗄️',
    paras: ['Superseded by the API v2 spec.', 'Kept for reference until the v1 sunset.'],
    archived: 4,
  },
];

const CHANNELS: {
  space: number;
  project?: string;
  name: string;
  topic: string;
  msgs: [string, string, number?][];
  /** in the project's Archive since N days ago (PLNRAPP-154) */
  archived?: number;
}[] = [
  {
    space: ROOT,
    name: 'general',
    topic: 'Company news and quick questions',
    msgs: [
      ['maya', 'Good morning team! Beta announcement is scheduled for next week.'],
      ['sofia', 'Survey results are in. 82% said onboarding felt easy.'],
      ['demo', 'Nice work @sofia! I will add the numbers to the Q4 goals page.'],
      ['maya', 'Reminder: planning on Thursday at 10:00.'],
    ],
  },
  {
    space: 1,
    name: 'dev',
    topic: 'Engineering chatter',
    msgs: [
      ['liam', 'Pagination PR is up for review. @noah @omar'],
      ['noah', 'Looking now. Left a couple of questions on the cursor encoding.'],
      ['omar', 'Staging deploy is green. Search rebuild still slow though.'],
      ['jack', 'Safari e2e flake is back. I will bisect today.'],
      ['liam', 'Thanks all. Merging after CI.'],
    ],
  },
  {
    space: 2,
    name: 'launch',
    topic: 'Everything about the launch',
    msgs: [
      ['emma', 'Landing page draft is in the docs. Feedback welcome!'],
      ['sofia', 'Product Hunt slot is booked for the 3rd Tuesday.'],
      ['demo', 'Great. @emma I can write the FAQ section.'],
    ],
  },
  {
    space: 4,
    name: 'help',
    topic: 'Support escalations',
    msgs: [
      ['omar', 'Acme Corp asked for a refund, see SUP tasks.'],
      ['maya', 'Approved. Please follow up with finance.'],
    ],
  },
  {
    space: 0,
    name: 'product',
    topic: 'Discovery, feedback and roadmap',
    msgs: [
      ['sofia', 'Top request this week: recurring tasks with custom intervals.'],
      ['maya', 'Good signal. Let us add it to the roadmap review.'],
      ['demo', 'I will collect the forum threads into one task.'],
    ],
  },
  {
    space: 1,
    project: 'PLT',
    name: 'api-v2',
    topic: 'API v2 rollout',
    msgs: [
      ['liam', 'Cursor pagination is merged behind a flag.'],
      ['demo', 'Migration guide draft is in the project docs. @liam please review.'],
      ['noah', 'Rate limits for v2 are the same as v1 for now.'],
    ],
  },
  {
    space: 1,
    project: 'MOB',
    name: 'mobile',
    topic: 'Mobile releases',
    msgs: [
      ['jack', 'Android crash fix is in beta. Crash-free sessions back to 99.6%.'],
      ['ava', 'Offline mode demo on Thursday, bring your phones!'],
    ],
  },
  {
    space: 1,
    project: 'PLT',
    name: 'api-v1-sunset',
    topic: 'API v1 sunset (done)',
    msgs: [['liam', 'All v1 clients are migrated, archiving this channel.']],
    archived: 2,
  },
];

const cap = (n: number, a: number, b: number) => Math.max(a, Math.min(b, n));

export async function seedDemo(db: Db, now: Date = new Date()): Promise<void> {
  await db.transaction((tx) => insertAll(tx, now));
}

/** Empties all application tables (except the migration journal in schema drizzle) and seeds again, in one transaction. */
export async function resetDemo(db: Db, now: Date = new Date()): Promise<void> {
  await db.transaction(async (tx) => {
    const { rows } = await tx.execute(
      sql`select quote_ident(tablename) as t from pg_tables where schemaname = 'public'`,
    );
    if (rows.length)
      await tx.execute(
        sql.raw(`truncate ${rows.map((r) => `public.${r.t}`).join(', ')} restart identity cascade`),
      );
    await insertAll(tx, now);
  });
}

async function insertAll(tx: Tx, now: Date) {
  const [{ n }] = (
    await tx.execute(sql`select count(*)::int as n from users where login <> 'automation'`)
  ).rows as { n: number }[];
  if (n > 0) throw new Error('demo seed: database is not empty');

  const rnd = prng(20240601);
  const MS = 86_400_000;
  const at = (days: number, hours = 9) =>
    new Date(now.getTime() + days * MS + hours * 3_600_000).toISOString();
  const day = (days: number) => new Date(now.getTime() + days * MS).toISOString().slice(0, 10);
  const ins = (table: Parameters<Db['insert']>[0], rows: unknown[]) =>
    rows.length ? tx.insert(table).values(rows as never) : Promise.resolve();

  // users with generated SVG avatars
  const svgOf = (name: string, color: string) =>
    Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128"><rect width="128" height="128" fill="${color}"/><text x="64" y="82" font-family="sans-serif" font-size="56" fill="#fff" text-anchor="middle">${name
        .split(' ')
        .map((w) => w[0])
        .join('')}</text></svg>`,
    );
  const uid_ = Object.fromEntries(USERS.map(([l]) => [l, uid(`user:${l}`)])) as Record<
    string,
    string
  >;
  const avatarSha = (name: string, color: string) =>
    createHash('sha256').update(svgOf(name, color)).digest('hex');
  await ins(s.users, [
    ...USERS.map(([login, name, role, color], i) => ({
      id: uid_[login]!,
      login,
      name,
      email: `${login}@brightwave.example`,
      role,
      avatarFile: avatarSha(name, color),
      // PLNRAPP-160: demo gets the visitor's browser zone on the first open
      timezone:
        login === 'demo' ? null : ['Europe/London', 'America/New_York', 'Asia/Almaty'][i % 3],
      passwordHash: '!',
      createdAt: at(-90 + i),
      updatedAt: at(-90 + i),
    })),
    {
      id: uid('user:automation'),
      login: 'automation',
      name: 'Automation',
      role: 'member',
      deactivatedAt: at(-90),
      passwordHash: '!',
      createdAt: at(-90),
      updatedAt: at(-90),
    },
    // the AI bot (module ai): an active member without sign-in, visible in assignee and mention pickers
    {
      id: uid('user:ai'),
      login: 'ai',
      name: 'ИИ',
      role: 'member',
      bot: true,
      passwordHash: '!',
      createdAt: at(-90),
      updatedAt: at(-90),
    },
  ]);
  const maya = uid_.maya!;
  await ins(
    s.files,
    USERS.map(([, name, , color]) => {
      const b = svgOf(name, color);
      return {
        sha256: avatarSha(name, color),
        size: b.length,
        mime: 'image/svg+xml',
        width: 128,
        height: 128,
        createdBy: maya,
        createdAt: at(-90),
      };
    }),
  );
  await ins(
    s.fileUploads,
    USERS.map(([, name, , color], i) => ({
      sha256: avatarSha(name, color),
      userId: uid_[USERS[i]![0]]!,
      createdAt: at(-90),
    })),
  );
  // the SVG bytes themselves (only where the file store is known)
  if (process.env.DATA_DIR) {
    for (const [, name, , color] of USERS) {
      const p = filePath(process.env.DATA_DIR, avatarSha(name, color));
      await mkdir(dirname(p), { recursive: true })
        .then(() => writeFile(p, svgOf(name, color)))
        .catch(() => {});
    }
  }

  // spaces, members, statuses, labels
  const spRanks = generateNKeysBetween(null, null, SPACES.length + 1);
  const spaceIds = SPACES.map((_, i) => uid(`space:${i}`));
  const rootId = uid('space:root');
  const sp = (i: number) => (i === ROOT ? rootId : spaceIds[i]!);
  await ins(s.spaces, [
    {
      id: rootId,
      name: WORKSPACE.name,
      rank: spRanks[0],
      createdBy: maya,
      createdAt: at(-90),
      updatedAt: at(-90),
    },
    ...SPACES.map(([name, description, color, icon], i) => ({
      id: spaceIds[i],
      name,
      description,
      color,
      icon,
      rank: spRanks[i + 1],
      createdBy: maya,
      createdAt: at(-90),
      updatedAt: at(-90),
    })),
  ]);
  await ins(s.settings, [
    { id: 'root_space', value: rootId, updatedAt: at(-90) },
    { id: 'workspace', value: WORKSPACE, updatedAt: at(-90) },
    // shared modules are off until enabled (data modules are always on): without this the demo has no chat
    { id: 'enabled_modules', value: SHARED_MODULES, updatedAt: at(-90) },
    // PLNRAPP-937: voice in the palette — the browser engine (the demo has no AI key for server transcription)
    {
      id: 'speech',
      value: { mode: 'auto', connectionId: null, model: 'whisper-1' },
      updatedAt: at(-90),
    },
  ]);
  await ins(s.spaceMembers, [
    // Workspace: everyone except guests (as ensureRootSpace)
    ...USERS.filter(([, , role]) => role !== 'guest').map(([l]) => ({
      id: uid(`member:root:${l}`),
      spaceId: rootId,
      userId: uid_[l],
      role: l === 'maya' ? 'admin' : 'member',
      createdAt: at(-90),
      updatedAt: at(-90),
    })),
    ...spaceIds.map((sid, si) => ({
      id: uid(`member:${si}:ai`),
      spaceId: sid,
      userId: uid('user:ai'),
      role: 'member',
      createdAt: at(-90),
      updatedAt: at(-90),
    })),
    ...spaceIds.flatMap((sid, si) =>
      USERS.map(([l, , role]) => ({
        id: uid(`member:${si}:${l}`),
        spaceId: sid,
        userId: uid_[l],
        role: l === 'maya' ? 'admin' : role === 'guest' ? 'guest' : 'member',
        createdAt: at(-90),
        updatedAt: at(-90),
      })),
    ),
  ]);
  const stRanks = generateNKeysBetween(null, null, STATUSES.length);
  // statuses and labels belong to a project (PJ-1)
  const statusId = (key: string, k: number) => uid(`status:${key}:${k}`);
  const labelId = (key: string, name: string) => uid(`label:${key}:${name}`);

  // projects and tasks
  const prRanks = generateNKeysBetween(null, null, PROJECTS.length);
  const pid = (key: string) => uid(`project:${key}`);
  await ins(
    s.projects,
    PROJECTS.map((p, i) => ({
      id: pid(p.key),
      spaceId: spaceIds[p.space],
      name: p.name,
      key: p.key,
      rank: prRanks[i],
      leadId: uid_[p.space === 1 ? 'liam' : 'maya'],
      taskCounter: p.tasks.length,
      modules: [...DATA_MODULE_IDS], // demo data of the modules is visible
      color: SPACES[p.space]![2],
      icon: p.icon,
      createdAt: at(-80),
      updatedAt: at(-80),
    })),
  );
  await ins(
    s.statuses,
    PROJECTS.flatMap((p) =>
      STATUSES.map(([name, category, color], k) => ({
        id: statusId(p.key, k),
        spaceId: spaceIds[p.space],
        projectId: pid(p.key),
        name,
        category,
        color,
        rank: stRanks[k],
        createdAt: at(-80),
        updatedAt: at(-80),
      })),
    ),
  );
  await ins(
    s.labels,
    PROJECTS.flatMap((p) =>
      LABELS.map(([name, color]) => ({
        id: labelId(p.key, name),
        spaceId: spaceIds[p.space],
        projectId: pid(p.key),
        name,
        color,
        createdAt: at(-80),
        updatedAt: at(-80),
      })),
    ),
  );
  const tid = (key: string, i: number) => uid(`task:${key}:${i}`);
  // custom fields: [project, name, type, select choices]
  const FIELDS: [string, string, string, string[]][] = [
    ['PLT', 'Effort', 'select', ['S', 'M', 'L', 'XL']],
    ['RDM', 'Impact', 'select', ['Low', 'Medium', 'High']],
    ['RDM', 'Votes', 'number', []],
    ['SUP', 'Customer', 'text', []],
  ];
  const fieldId = (key: string, name: string) => uid(`field:${key}:${name}`);
  const CUSTOMERS = ['Acme Corp', 'Northwind Logistics', 'Globex', 'Initech'];
  const fieldsOf = (key: string, i: number): Record<string, unknown> =>
    key === 'PLT'
      ? { [fieldId(key, 'Effort')]: ['S', 'M', 'L', 'XL'][(i * 3) % 4] }
      : key === 'RDM'
        ? {
            [fieldId(key, 'Impact')]: ['Low', 'Medium', 'High'][(i + 2) % 3],
            [fieldId(key, 'Votes')]: 5 + ((i * 17) % 60),
          }
        : key === 'SUP' && i % 3 !== 1
          ? { [fieldId(key, 'Customer')]: CUSTOMERS[i % 4] }
          : {};
  await ins(
    s.fieldDefs,
    FIELDS.map(([key, name, type, choices], k) => ({
      id: fieldId(key, name),
      spaceId: spaceIds[PROJECTS.find((p) => p.key === key)!.space],
      projectId: pid(key),
      name,
      type,
      options: choices.length ? { choices: choices.map((c) => ({ id: c, label: c })) } : {},
      rank: generateNKeysBetween(null, null, FIELDS.length)[k],
      createdAt: at(-80),
      updatedAt: at(-80),
    })),
  );
  const cycleOf = (key: string, t: T) =>
    key !== 'PLT'
      ? null
      : t[1] === 3
        ? uid(`cycle:${t[3]! < -14 ? 1 : 2}`)
        : t[1] === 1 || t[1] === 2
          ? uid('cycle:2')
          : null;
  const tasks: Record<string, unknown>[] = [];
  const assignees: Record<string, unknown>[] = [];
  const taskLabels: Record<string, unknown>[] = [];
  const activity: Record<string, unknown>[] = [];
  for (const p of PROJECTS) {
    const ranks = generateNKeysBetween(null, null, p.tasks.length);
    p.tasks.forEach((t, i) => {
      const [title, st, pr, due, who, lbls, parent] = t;
      const id = tid(p.key, i);
      const created = -cap(60 - i * 2, 3, 60);
      const done = st === 3 || st === 4;
      tasks.push({
        id,
        spaceId: spaceIds[p.space],
        projectId: pid(p.key),
        number: i + 1,
        parentId: parent !== undefined ? tid(p.key, parent) : null,
        statusId: statusId(p.key, st),
        title,
        description: {
          type: 'doc',
          content: [
            {
              type: 'paragraph',
              content: [
                {
                  type: 'text',
                  text: `${title}. See the linked docs and the discussion below for context.`,
                },
              ],
            },
            // PLNRAPP-684: select several lines and pick «Make a task» / «Make a subtask» —
            // the creation dialog opens with the first line as the name and the full text in the description
            ...[
              'Next steps:',
              'Agree on the scope with the team and write down the open questions.',
              'Check the edge cases on mobile and in the PWA before the release.',
            ].map((text) => ({ type: 'paragraph', content: [{ type: 'text', text }] })),
          ],
        },
        priority: pr,
        rank: ranks[i],
        dueDate: due !== null ? day(due) : null,
        startDate: due !== null && st === 2 ? day(due - 7) : null,
        dueTime: due !== null && i % 5 === 0 ? '10:00' : null, // some due dates with a time of day
        dueRemindMin: due !== null && i % 10 === 0 ? 30 : null, // 30 min instead of the default 10
        createdBy: uid_[who.split(',')[0]!],
        completedAt: done ? at(due !== null ? Math.min(due, -1) : -1) : null,
        cycleId: cycleOf(p.key, t),
        fields: fieldsOf(p.key, i),
        createdAt: at(created),
        // PLNRAPP-935: RDM-7 «Import from CSV» stuck in progress for 6 days — the radar's «no movement»
        updatedAt: at(
          p.key === 'RDM' && i === 6 ? -6 : done ? Math.min(due ?? -1, -1) : cap(-(i % 5), -4, 0),
        ),
      });
      for (const l of who.split(','))
        assignees.push({
          id: uid(`assignee:${id}:${l}`),
          spaceId: spaceIds[p.space],
          taskId: id,
          userId: uid_[l],
          createdAt: at(created),
        });
      taskLabels.push({
        id: uid(`tlabel:${id}`),
        spaceId: spaceIds[p.space],
        taskId: id,
        labelId: labelId(p.key, lbls),
        createdAt: at(created),
      });
      activity.push({
        id: uid(`activity:${id}`),
        spaceId: spaceIds[p.space],
        taskId: id,
        actorId: uid_[who.split(',')[0]!],
        kind: 'created',
        changes: {},
        createdAt: at(created),
      });
    });
  }
  // PLNRAPP-155: the last done top-level task of PLT without subtasks is in the project's Archive
  const archived = tasks.findLast(
    (t) =>
      t.projectId === pid('PLT') &&
      !t.parentId &&
      t.completedAt &&
      !tasks.some((x) => x.parentId === t.id),
  );
  if (archived) Object.assign(archived, { archivedAt: at(-3), archivedBy: archived.createdBy });
  await ins(
    s.tasks,
    tasks.sort((a, b) => (a.parentId ? 1 : 0) - (b.parentId ? 1 : 0)),
  );
  await ins(s.taskAssignees, assignees);
  await ins(s.taskLabels, taskLabels);
  await ins(s.taskLinks, [
    // PLNRAPP-935: the stuck RDM-7 blocks RDM-6 — the radar's «blocks others»
    {
      id: uid('link:rdm'),
      spaceId: spaceIds[0],
      taskId: tid('RDM', 6),
      targetId: tid('RDM', 5),
      kind: 'blocks',
      createdBy: uid_.maya,
      createdAt: at(-6),
    },
    {
      id: uid('link:1'),
      spaceId: spaceIds[1],
      taskId: tid('PLT', 3),
      targetId: tid('PLT', 6),
      kind: 'blocks',
      createdBy: uid_.liam,
      createdAt: at(-5),
    },
    {
      id: uid('link:2'),
      spaceId: spaceIds[1],
      taskId: tid('PLT', 4),
      targetId: tid('MOB', 2),
      kind: 'relates',
      createdBy: uid_.noah,
      createdAt: at(-4),
    },
    {
      id: uid('link:3'),
      spaceId: spaceIds[1],
      taskId: tid('PLT', 14),
      targetId: tid('PLT', 4),
      kind: 'duplicates',
      createdBy: uid_.noah,
      createdAt: at(-1),
    },
    {
      id: uid('link:4'),
      spaceId: spaceIds[1],
      taskId: tid('PLT', 15),
      targetId: tid('PLT', 4),
      kind: 'duplicates',
      createdBy: uid_.noah,
      createdAt: at(-1),
    },
  ]);

  // favourites of demo (PLNRAPP-124): a project, a space, a task, a doc and a channel
  const favs: [string, string, string, string][] = [
    ['project', pid('PLT'), 'Platform', `/p/${pid('PLT')}/list`],
    ['space', spaceIds[0]!, 'Product', `/s/${spaceIds[0]}/work`],
    ['task', tid('RDM', 2), PROJECTS[0]!.tasks[2]![0], '/t/RDM-3'],
    ['doc', uid('page:2'), 'Architecture overview', `/s/${spaceIds[1]}/docs?page=${uid('page:2')}`],
    ['chat', uid('channel:1'), 'dev', `/s/${spaceIds[1]}/chats?c=${uid('channel:1')}`],
  ];
  await ins(
    s.favorites,
    favs.map(([kind, refId, name, url], k) => ({
      id: uid(`fav:${kind}:${refId}`),
      userId: uid_.maya,
      kind,
      refId,
      name,
      url,
      rank: generateNKeysBetween(null, null, favs.length)[k],
      createdAt: at(-10),
      updatedAt: at(-10),
    })),
  );

  // comments with @mentions, reactions, checklists
  const pkIdx = (key: string) => PROJECTS.findIndex((p) => p.key === key);
  const userList = USERS.map(([login]) => ({ id: uid_[login]!, login }));
  const comments = COMMENTS.map(([key, i, author, text], k) => {
    const body = textToDoc(text, userList);
    const mentions = extractMentions(body);
    return {
      id: uid(`comment:${k}`),
      spaceId: spaceIds[PROJECTS[pkIdx(key)]!.space],
      taskId: tid(key, i),
      authorId: uid_[author],
      body,
      mentions,
      // a comment addressed to demo is assigned to them — «Comments for me» and its tab count
      assigneeId: mentions.includes(uid_.demo!) ? uid_.demo : null,
      createdAt: at(-9 + k * 0.5, 10 + (k % 6)),
      updatedAt: at(-9 + k * 0.5, 10 + (k % 6)),
    };
  });
  await ins(s.comments, comments);
  // PLNRAPP-561: the task's «Assigned» tab — next to the open one a resolved assignment (the accordion)
  await ins(s.comments, [
    {
      id: uid('comment:assigned:resolved'),
      spaceId: spaceIds[PROJECTS[pkIdx('RDM')]!.space],
      taskId: tid('RDM', 2),
      authorId: uid_.maya,
      body: textToDoc('@demo please attach the draft outline to the task.', userList),
      mentions: [uid_.demo!],
      assigneeId: uid_.demo,
      resolvedAt: at(-10, 15),
      resolvedBy: uid_.demo,
      createdAt: at(-10, 11),
      updatedAt: at(-10, 15),
    },
    // PLNRAPP-577: an open comment assigned to someone else — the list / board indicator without the accent
    {
      id: uid('comment:assigned:other'),
      spaceId: spaceIds[PROJECTS[pkIdx('PLT')]!.space],
      taskId: tid('PLT', 4),
      authorId: uid_.noah,
      body: textToDoc('@liam please own the batching experiment and share the timings.', userList),
      mentions: [uid_.liam!],
      assigneeId: uid_.liam,
      createdAt: at(-3, 12),
      updatedAt: at(-3, 12),
    },
  ]);
  // PLNRAPP-372: the first comment carries files — a photo (thumbnail, gallery) and a document (download)
  const c0 = comments[0]!;
  const commentFiles = [
    {
      name: 'timeline-draft.svg',
      mime: 'image/svg+xml',
      width: 640,
      height: 360,
      bytes: Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="#f4f1ea"/>' +
          ['#6366f1', '#22c55e', '#f59e0b', '#ef4444']
            .map(
              (c, i) =>
                `<rect x="${40 + i * 120}" y="${60 + i * 64}" width="220" height="40" rx="8" fill="${c}"/>`,
            )
            .join('') +
          '<text x="40" y="36" font-family="sans-serif" font-size="22" fill="#333">Roadmap timeline — draft</text></svg>',
      ),
    },
    {
      name: 'launch-checklist.txt',
      mime: 'text/plain',
      width: null,
      height: null,
      bytes: Buffer.from(
        'Launch checklist\n- timeline reviewed\n- dates agreed\n- announcement ready\n',
      ),
    },
  ].map((f) => ({ ...f, sha256: createHash('sha256').update(f.bytes).digest('hex') }));
  await ins(
    s.files,
    commentFiles.map((f) => ({
      sha256: f.sha256,
      size: f.bytes.length,
      mime: f.mime,
      width: f.width,
      height: f.height,
      createdBy: c0.authorId,
      createdAt: c0.createdAt,
    })),
  );
  await ins(
    s.attachments,
    commentFiles.map((f, k) => ({
      id: uid(`cfile:${k}`),
      spaceId: c0.spaceId,
      taskId: c0.taskId,
      commentId: c0.id,
      fileSha256: f.sha256,
      name: f.name,
      mime: f.mime,
      size: f.bytes.length,
      width: f.width,
      height: f.height,
      uploadedBy: c0.authorId,
      createdAt: c0.createdAt,
    })),
  );
  // the uploader of record: a docs page may show them (PLNRAPP-832, docs canReadFile)
  await ins(
    s.fileUploads,
    commentFiles.map((f) => ({ sha256: f.sha256, userId: c0.authorId, createdAt: c0.createdAt })),
  );
  if (process.env.DATA_DIR)
    for (const f of commentFiles) {
      const p = filePath(process.env.DATA_DIR, f.sha256);
      await mkdir(dirname(p), { recursive: true })
        .then(() => writeFile(p, f.bytes))
        .catch(() => {});
    }
  // PLNRAPP-934: «Flaky e2e test on Safari» came from phone capture — a screenshot shared into Planar is attached to
  // the task, the history marks the creation «командой»
  const capTask = tasks.find((t) => t.id === tid('PLT', 8))!;
  const shot = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="360" height="640"><rect width="360" height="640" fill="#111827"/>' +
      '<rect x="20" y="80" width="320" height="120" rx="12" fill="#1f2937"/>' +
      '<text x="36" y="130" font-family="sans-serif" font-size="18" fill="#f87171">e2e: login.spec failed</text>' +
      '<text x="36" y="164" font-family="sans-serif" font-size="14" fill="#9ca3af">Safari 18 · timeout 30000 ms</text></svg>',
  );
  const shotSha = createHash('sha256').update(shot).digest('hex');
  const capAt = capTask.createdAt as Date;
  await ins(s.files, [
    {
      sha256: shotSha,
      size: shot.length,
      mime: 'image/svg+xml',
      width: 360,
      height: 640,
      createdBy: capTask.createdBy,
      createdAt: capAt,
    },
  ]);
  await ins(s.fileUploads, [{ sha256: shotSha, userId: capTask.createdBy, createdAt: capAt }]);
  await ins(s.attachments, [
    {
      id: uid('capture:shot'),
      spaceId: capTask.spaceId,
      taskId: capTask.id,
      commentId: null,
      fileSha256: shotSha,
      name: 'safari-e2e-screenshot.svg',
      mime: 'image/svg+xml',
      size: shot.length,
      width: 360,
      height: 640,
      uploadedBy: capTask.createdBy,
      createdAt: capAt,
    },
  ]);
  if (process.env.DATA_DIR) {
    const p = filePath(process.env.DATA_DIR, shotSha);
    await mkdir(dirname(p), { recursive: true })
      .then(() => writeFile(p, shot))
      .catch(() => {});
  }
  const capCreated = activity.find((a) => a.taskId === capTask.id && a.kind === 'created');
  if (capCreated) capCreated.via = 'command';
  await ins(
    s.commentReactions,
    comments
      .filter((_, k) => k % 3 === 0)
      .map((c, k) => ({
        id: uid(`creaction:${k}`),
        spaceId: c.spaceId,
        commentId: c.id,
        userId: uid_[k % 2 ? 'maya' : 'demo'],
        emoji: k % 2 ? '👍' : '🎉',
        createdAt: c.createdAt,
      })),
  );
  for (const c of comments)
    activity.push({
      id: uid(`activity:${c.id}`),
      spaceId: c.spaceId,
      taskId: c.taskId,
      actorId: c.authorId,
      kind: 'commented',
      changes: {},
      createdAt: c.createdAt,
    });
  // PLNRAPP-710: sofia moved the due date of RDM-4 by two days — the history row and maya's due_changed
  activity.push({
    id: uid('activity:due:RDM-4'),
    spaceId: spaceIds[0],
    taskId: tid('RDM', 3),
    actorId: uid_.sofia,
    kind: 'updated',
    changes: { dueDate: [day(7), day(9)] },
    createdAt: at(-1),
  });
  // PLNRAPP-825: three description edits of sofia in a row — one history entry with the time range
  for (const k of [0, 1, 2])
    activity.push({
      id: uid(`activity:desc:RDM-4:${k}`),
      spaceId: spaceIds[0],
      taskId: tid('RDM', 3),
      actorId: uid_.sofia,
      kind: 'updated',
      changes: { description: [{}, {}] },
      createdAt: at(-2, 14 + k * 0.25),
    });
  // PLNRAPP-931: the time machine and «while you were away» have something to show — RDM tasks moved through the
  // statuses over the last days, one was renamed, one got an assignee; the values «after» are the current ones
  const road = PROJECTS[pkIdx('RDM')]!;
  road.tasks.slice(0, 8).forEach(([, st, , , who], i) => {
    // PLNRAPP-935: RDM-7 stays without movement — the radar's «no movement» signal
    if (st < 1 || st > 3 || i === 6) return;
    activity.push({
      id: uid(`activity:tm:status:${i}`),
      spaceId: spaceIds[road.space],
      taskId: tid('RDM', i),
      actorId: uid_[who.split(',')[0]!],
      kind: 'updated',
      changes: { statusId: [statusId('RDM', st - 1), statusId('RDM', st)] },
      createdAt: at(-4 + i * 0.4, 11),
    });
  });
  activity.push(
    {
      id: uid('activity:tm:title'),
      spaceId: spaceIds[road.space],
      taskId: tid('RDM', 3),
      actorId: uid_.sofia,
      kind: 'updated',
      changes: { title: ['Pricing page A/B test', road.tasks[3]![0]] },
      createdAt: at(-6, 15),
    },
    {
      id: uid('activity:tm:assignee'),
      spaceId: spaceIds[road.space],
      taskId: tid('RDM', 5),
      actorId: uid_.maya,
      kind: 'assignee_added',
      changes: { userId: uid_.liam },
      createdAt: at(-2, 16),
    },
  );
  // PLNRAPP-932: a text command from the palette («перенеси на пятницу») — the history marks it «командой»
  activity.push({
    id: uid('activity:command:RDM-4'),
    spaceId: spaceIds[0],
    taskId: tid('RDM', 3),
    actorId: uid_.sofia,
    kind: 'updated',
    changes: { priority: [3, 2] },
    via: 'command',
    createdAt: at(-1, 16),
  });
  await ins(s.activity, activity);
  const cRanks = generateNKeysBetween(null, null, 8);
  const checks = CHECKLISTS.flatMap(([key, i, items]) =>
    items.map(([text, done], k) => ({
      id: uid(`check:${key}:${i}:${k}`),
      spaceId: spaceIds[PROJECTS[pkIdx(key)]!.space],
      taskId: tid(key, i),
      text,
      done,
      rank: cRanks[k],
      // the first open item is assigned to demo (PLNRAPP-140): «Comments for me», the task is «mine»
      assigneeId: k === items.findIndex(([, d]) => !d) ? uid_.demo : null,
      linkedTaskId: CHECK_LINKS[`${key}:${i}:${k}`]
        ? tid(...CHECK_LINKS[`${key}:${i}:${k}`]!)
        : null,
      indent: CHECK_NESTED.has(`${key}:${i}:${k}`) ? 1 : 0,
      createdAt: at(-10),
      updatedAt: at(-3),
    })),
  );
  await ins(s.checklistItems, checks);
  await ins(s.notifications, [
    ...comments
      .filter((c) => c.mentions.includes(uid_.demo!))
      .map((c, k) => ({
        id: uid(`notif:${k}`),
        userId: uid_.maya,
        spaceId: c.spaceId,
        kind: 'mentioned' as const,
        taskId: c.taskId,
        commentId: c.id,
        actorId: c.authorId,
        body: 'mentioned you in a comment',
        readAt: k === 0 ? null : at(-1),
        createdAt: c.createdAt,
      })),
    // the item was assigned by maya — a checklist_assigned notification (PLNRAPP-140)
    ...checks
      .filter((c) => c.assigneeId)
      .slice(0, 2)
      .map((c, k) => ({
        id: uid(`notif:check:${k}`),
        userId: uid_.maya,
        spaceId: c.spaceId,
        kind: 'checklist_assigned' as const,
        taskId: c.taskId,
        commentId: null,
        actorId: uid_.maya,
        body: c.text.slice(0, 140),
        readAt: k === 0 ? null : at(-1),
        createdAt: at(-3),
      })),
    // the morning reminder of the core job (PLNRAPP-161): the task is due today
    {
      id: uid('notif:due'),
      userId: uid_.maya,
      spaceId: spaceIds[0],
      kind: 'due_today' as const,
      taskId: tid('RDM', 2),
      commentId: null,
      actorId: uid('user:automation'), // the system user (SYSTEM_LOGIN)
      body: null,
      readAt: null,
      createdAt: at(0, 0),
    },
    // PLNRAPP-710: the due date of RDM-4 was moved — due_changed with the old and new date
    {
      id: uid('notif:due-changed'),
      userId: uid_.maya,
      spaceId: spaceIds[0],
      kind: 'due_changed' as const,
      taskId: tid('RDM', 3),
      commentId: null,
      actorId: uid_.sofia,
      body: null,
      changes: { dueDate: [day(7), day(9)] },
      readAt: null,
      createdAt: at(-1),
    },
  ]);

  // sprints (Platform): one closed, one active
  const plt = pid('PLT');
  await ins(sprintsSettings, [
    {
      id: uid('sprintcfg'),
      spaceId: spaceIds[1],
      projectId: plt,
      enabled: true,
      lengthDays: 14,
      timezone: 'UTC',
      autoCreate: true,
      createdAt: at(-30),
      updatedAt: at(-30),
    },
  ]);
  await ins(sprintsCycles, [
    {
      id: uid('cycle:1'),
      spaceId: spaceIds[1],
      projectId: plt,
      number: 1,
      name: 'Sprint 1',
      startDate: day(-21),
      endDate: day(-8),
      closedAt: at(-7),
      createdAt: at(-22),
      updatedAt: at(-7),
    },
    {
      id: uid('cycle:2'),
      spaceId: spaceIds[1],
      projectId: plt,
      number: 2,
      name: 'Sprint 2',
      startDate: day(-7),
      endDate: day(6),
      closedAt: null,
      createdAt: at(-8),
      updatedAt: at(-8),
    },
  ]);

  // milestones, goals
  const ms = [
    ['RDM', 'Public beta', 21, 'Open the product to everyone on the waitlist.', [2, 4]],
    ['RDM', 'General availability', 45, 'Pricing, onboarding and support ready for GA.', [3, 5, 9]],
    ['PLT', 'API v2 freeze', 14, 'No more breaking changes after this date.', [3, 5, 6, 12]],
    ['MKT', 'Press kit ready', 10, 'Logos, screenshots and boilerplate published.', [1]],
    ['MKT', 'Launch day', 30, 'Product Hunt launch and announcement email.', [0, 2, 3]],
  ] as const;
  await ins(
    goalsMilestones,
    ms.map(([key, name, d, description], k) => ({
      id: uid(`ms:${k}`),
      spaceId: spaceIds[PROJECTS[pkIdx(key)]!.space],
      projectId: pid(key),
      name,
      date: day(d),
      description,
      createdAt: at(-30),
      updatedAt: at(-30),
    })),
  );
  await ins(
    goalsMilestoneTasks,
    ms.flatMap(([key, , , , idx], k) =>
      idx.map((i) => ({
        id: uid(`mst:${k}:${i}`),
        spaceId: spaceIds[PROJECTS[pkIdx(key)]!.space],
        milestoneId: uid(`ms:${k}`),
        taskId: tid(key, i),
        createdAt: at(-30),
      })),
    ),
  );
  const gRanks = generateNKeysBetween(null, null, 3);
  const goalDefs = [
    [
      0,
      'Reach 1,000 active teams',
      'maya',
      60,
      { start: 200, target: 1000, current: 640, unit: 'teams' },
      'RDM',
    ],
    [1, 'Ship API v2', 'liam', 14, { start: 0, target: 100, current: 55, unit: '%' }, 'PLT'],
    [
      2,
      'Grow newsletter to 10k subscribers',
      'emma',
      45,
      { start: 2500, target: 10000, current: 4200, unit: 'subscribers' },
      'MKT',
    ],
  ] as const;
  await ins(
    goalsGoals,
    goalDefs.map(([si, name, owner, d], k) => ({
      id: uid(`goal:${k}`),
      spaceId: spaceIds[si],
      name,
      description: 'Quarterly objective tracked by key results.',
      ownerId: uid_[owner],
      dueDate: day(d),
      rank: gRanks[k],
      createdBy: maya,
      createdAt: at(-30),
      updatedAt: at(-30),
    })),
  );
  await ins(
    goalsKeyResults,
    goalDefs.flatMap(([si, name, , , metric, key], k) => [
      {
        id: uid(`kr:${k}:0`),
        spaceId: spaceIds[si],
        goalId: uid(`goal:${k}`),
        name: `${name}: headline metric`,
        kind: 'number',
        metric,
        filter: null,
        rank: 'a0',
        createdAt: at(-30),
        updatedAt: at(-2),
      },
      {
        id: uid(`kr:${k}:1`),
        spaceId: spaceIds[si],
        goalId: uid(`goal:${k}`),
        name: 'Complete all planned tasks',
        kind: 'tasks',
        metric: null,
        filter: { projectIds: [pid(key)], filter: { op: 'and', rules: [] } },
        rank: 'a1',
        createdAt: at(-30),
        updatedAt: at(-2),
      },
    ]),
  );

  // time tracking: four weeks of finished entries (time reports), a running timer for demo
  const entries: Record<string, unknown>[] = [];
  const timeWork: [string, string, number[]][] = [
    ['liam', 'PLT', [3, 7, 12]],
    ['demo', 'PLT', [3, 6, 13]],
    ['noah', 'PLT', [4, 11]],
    ['omar', 'PLT', [5, 9]],
    ['ava', 'MOB', [0, 1]],
    ['jack', 'MOB', [2, 5]],
    ['emma', 'MKT', [0, 1, 4]],
    ['sofia', 'RDM', [3, 7]],
  ];
  for (let d = 1; d <= 26; d++)
    for (const [ui, [u, key, idx]] of timeWork.entries()) {
      if ((d + ui) % 7 === 5 || (d + ui) % 7 === 6) continue; // quiet days
      const taskIdx = idx[(d + ui) % idx.length]!;
      const sec = 900 * (4 + Math.floor(rnd() * 12)); // 1–4 h
      const start = at(-d, 8 + (ui % 4));
      entries.push({
        id: uid(`time:${d}:${u}`),
        spaceId: spaceIds[PROJECTS[pkIdx(key)]!.space],
        taskId: tid(key, taskIdx),
        userId: uid_[u],
        startedAt: start,
        endedAt: new Date(Date.parse(start) + sec * 1000).toISOString(),
        durationSec: sec,
        note: ['Implementation', 'Code review', 'Debugging', 'Pairing session'][(d + ui) % 4],
        source: d % 3 ? 'timer' : 'manual',
        billable: (d + ui) % 4 !== 2, // code review is not billed
        createdAt: start,
        updatedAt: start,
      });
    }
  entries.push({
    id: uid('time:running:demo'),
    spaceId: spaceIds[1],
    taskId: tid('PLT', 6),
    userId: uid_.demo,
    startedAt: new Date(now.getTime() - 47 * 60_000).toISOString(),
    endedAt: null,
    durationSec: null,
    note: null,
    source: 'timer',
    createdAt: new Date(now.getTime() - 47 * 60_000).toISOString(),
    updatedAt: new Date(now.getTime() - 47 * 60_000).toISOString(),
  });
  await ins(timeEntries, entries);
  const estimated = timeWork.flatMap(([, key, idx]) => idx.map((i) => [key, i] as const));
  await ins(
    timeEstimates,
    [...new Map(estimated.map((e) => [`${e[0]}:${e[1]}`, e])).values()].map(([key, i], k) => ({
      id: uid(`est:${key}:${i}`),
      spaceId: spaceIds[PROJECTS[pkIdx(key)]!.space],
      taskId: tid(key, i),
      minutes: 240 + (k % 6) * 120,
      updatedBy: uid_.liam,
      updatedAt: at(-14),
    })),
  );

  // dashboards
  const boards = [
    { si: 0, name: 'Product overview', key: 'RDM' },
    { si: 1, name: 'Engineering health', key: 'PLT' },
  ];
  const bRanks = generateNKeysBetween(null, null, 2);
  await ins(
    dashboardsBoards,
    boards.map((b, k) => ({
      id: uid(`board:${k}`),
      spaceId: spaceIds[b.si],
      userId: null,
      name: b.name,
      rank: bRanks[k],
      createdBy: maya,
      createdAt: at(-20),
      updatedAt: at(-20),
    })),
  );
  const f = (...rules: { field: string; operator: string; value?: unknown }[]) => ({
    op: 'and',
    rules,
  });
  await ins(
    dashboardsWidgets,
    boards.flatMap((b, k) => {
      const w = (
        n: number,
        kind: string,
        title: string,
        config: Record<string, unknown>,
        x: number,
        y: number,
        ww: number,
        h: number,
      ) => ({
        id: uid(`widget:${k}:${n}`),
        dashboardId: uid(`board:${k}`),
        spaceId: spaceIds[b.si],
        userId: null,
        kind,
        title,
        config,
        x,
        y,
        w: ww,
        h,
        createdAt: at(-20),
        updatedAt: at(-20),
      });
      return [
        w(
          0,
          'number',
          'Open tasks',
          {
            filter: f({ field: 'statusCategory', operator: 'in', value: ['todo', 'in_progress'] }),
          },
          0,
          0,
          3,
          2,
        ),
        w(
          1,
          'number',
          'Overdue',
          {
            filter: f(
              { field: 'statusCategory', operator: 'in', value: ['todo', 'in_progress'] },
              { field: 'dueDate', operator: 'before', value: 'today' },
            ),
          },
          3,
          0,
          3,
          2,
        ),
        w(2, 'bars', 'Tasks by status', { filter: f(), groupBy: 'status' }, 6, 0, 6, 4),
        w(
          3,
          'line',
          'Completed per week',
          { filter: f(), series: 'completed', weeks: 8 },
          0,
          2,
          6,
          4,
        ),
        w(
          4,
          'list',
          'Due soon',
          {
            filter: f({ field: 'statusCategory', operator: 'in', value: ['todo', 'in_progress'] }),
            sort: 'dueDate',
            limit: 8,
          },
          0,
          6,
          12,
          4,
        ),
      ];
    }),
  );

  // docs
  const dRanks = generateNKeysBetween(null, null, DOCS.length);
  const docBody = (title: string, paras: string[]) => ({
    type: 'doc',
    content: [
      { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: title }] },
      ...paras.map((t) => ({ type: 'paragraph', content: [{ type: 'text', text: t }] })),
    ],
  });
  await ins(
    docsPages,
    DOCS.map((d, k) => {
      const body = docBody(d.title, d.paras);
      // PLNRAPP-832: a page with a dropped picture and a file link (paste / drag-and-drop into the editor)
      const [pic, doc] = commentFiles;
      const attached = k === 0 && !!pic && !!doc;
      if (attached)
        body.content.push(
          { type: 'image', attrs: { src: `/files/${pic.sha256}`, alt: pic.name } } as never,
          {
            type: 'paragraph',
            content: [
              { type: 'text', text: 'Checklist: ' },
              {
                type: 'text',
                text: doc.name,
                marks: [
                  {
                    type: 'link',
                    attrs: { href: `/files/${doc.sha256}?name=${encodeURIComponent(doc.name)}` },
                  },
                ],
              },
            ],
          } as never,
        );
      // PLNRAPP-833: links inserted with @@ (a task) and @@@ (a document) in the document editor
      const refs = k === 1;
      const refTask = `RDM-3 ${PROJECTS[0]!.tasks[2]![0]}`;
      if (refs)
        body.content.push({
          type: 'paragraph',
          content: [
            { type: 'text', text: 'Tracked in ' },
            { type: 'text', text: refTask, marks: [{ type: 'link', attrs: { href: '/t/RDM-3' } }] },
            { type: 'text', text: ', context: ' },
            {
              type: 'text',
              text: DOCS[0]!.title,
              marks: [{ type: 'link', attrs: { href: `/m/docs/${uid('page:0')}` } }],
            },
          ],
        } as never);
      return {
        id: uid(`page:${k}`),
        spaceId: sp(d.space),
        projectId: d.project ? pid(d.project) : null,
        parentId: d.parent !== undefined ? uid(`page:${d.parent}`) : null,
        rank: dRanks[k],
        title: d.title,
        icon: d.icon,
        body,
        text: [
          d.title,
          ...d.paras,
          ...(attached ? ['Checklist: ' + commentFiles[1]!.name] : []),
          ...(refs ? [`Tracked in ${refTask}, context: ${DOCS[0]!.title}`] : []),
        ].join(' '),
        files: attached ? commentFiles.map((f) => f.sha256) : [],
        createdBy: maya,
        updatedBy: maya,
        archivedAt: d.archived ? at(-d.archived) : null,
        archivedBy: d.archived ? maya : null,
        createdAt: at(-40 + k),
        updatedAt: at(-10 + k),
      };
    }),
  );
  // PLNRAPP-185: version history of "Product vision" — Maya's first draft, Liam's addition through the API
  // PLNRAPP-282: the draft's wording differs — «Изменения» shows a changed paragraph and an added one
  const vision = DOCS[0]!;
  await ins(docsVersions, [
    {
      id: uid('dver:0'),
      pageId: uid('page:0'),
      body: docBody(vision.title, ['Brightwave helps teams plan and track work.']),
      source: 'editor',
      createdBy: maya,
      createdAt: at(-40),
      updatedAt: at(-40),
    },
    {
      id: uid('dver:1'),
      pageId: uid('page:0'),
      body: docBody(vision.title, vision.paras),
      source: 'api',
      createdBy: uid_.liam!,
      createdAt: at(-10),
      updatedAt: at(-10),
    },
  ]);
  await ins(docsTaskLinks, [
    {
      id: uid('dlink:0'),
      spaceId: spaceIds[1],
      pageId: uid('page:2'),
      taskId: tid('PLT', 3),
      createdBy: maya,
      createdAt: at(-8),
    },
    {
      id: uid('dlink:1'),
      spaceId: spaceIds[0],
      pageId: uid('page:1'),
      taskId: tid('RDM', 2),
      createdBy: maya,
      createdAt: at(-8),
    },
    // PLNRAPP-826: an archived page stays in the task's Documents tab, struck through
    {
      id: uid('dlink:2'),
      spaceId: spaceIds[1],
      pageId: uid('page:11'),
      taskId: tid('PLT', 3),
      createdBy: maya,
      createdAt: at(-6),
    },
  ]);
  // PLNRAPP-209: comments on "Product vision" — a thread assigned to demo with a reply, a resolved one
  const docUsers = USERS.map(([login]) => ({ id: uid_[login]!, login }));
  const DOC_COMMENTS: [
    author: string,
    text: string,
    parent?: number,
    assignee?: string,
    resolved?: boolean,
  ][] = [
    [
      'liam',
      '@demo could you add a line about the mobile apps to the focus paragraph?',
      undefined,
      'demo',
    ],
    ['maya', 'Good point, mobile is part of the onboarding work.', 0],
    ['sofia', 'Should we name the three focus areas as a list?', undefined, 'maya', true],
  ];
  const docComments = DOC_COMMENTS.map(([author, text, parent, assignee, resolved], k) => {
    const body = textToDoc(text, docUsers);
    return {
      id: uid(`dcomment:${k}`),
      spaceId: sp(DOCS[0]!.space),
      pageId: uid('page:0'),
      authorId: uid_[author]!,
      parentId: parent === undefined ? null : uid(`dcomment:${parent}`),
      body,
      mentions: extractMentions(body),
      assigneeId: assignee ? uid_[assignee]! : null,
      resolvedAt: resolved ? at(-2) : null,
      resolvedBy: resolved && assignee ? uid_[assignee]! : null,
      editedAt: null,
      createdAt: at(-4 + k * 0.5),
      updatedAt: at(-4 + k * 0.5),
    };
  });
  await ins(docsComments, docComments);
  await ins(s.notifications, [
    {
      id: uid('notif:dcomment:0'),
      userId: uid_.maya,
      spaceId: docComments[0]!.spaceId,
      kind: 'doc_comment_assigned' as const,
      taskId: null,
      commentId: null,
      actorId: docComments[0]!.authorId,
      url: `/m/docs/${uid('page:0')}?comment=${docComments[0]!.id}`,
      body: `Liam Walker: ${DOCS[0]!.title}`,
      readAt: null,
      createdAt: docComments[0]!.createdAt,
    },
  ]);

  // chat: channels with conversation, one thread, two DMs
  const channels: Record<string, unknown>[] = [];
  const members: Record<string, unknown>[] = [];
  const messages: Record<string, unknown>[] = [];
  const reactions: Record<string, unknown>[] = [];
  const reads: Record<string, unknown>[] = [];
  const addChannel = (
    cid: string,
    spaceIdx: number | null,
    kind: string,
    name: string | null,
    topic: string | null,
    msgs: [string, string, number?][],
    who: string[],
    project?: string,
    archived?: number,
  ) => {
    let seq = 0;
    let lastAt = at(-3);
    msgs.forEach(([author, text], k) => {
      seq++;
      const body = textToDoc(text, userList);
      lastAt = at(-3 + k * 0.1, 9 + k);
      const hasThread = k === 1;
      messages.push({
        id: uid(`msg:${cid}:${k}`),
        spaceId: spaceIdx === null ? null : sp(spaceIdx),
        channelId: cid,
        parentId: null,
        seq,
        authorId: uid_[author],
        body,
        mentions: extractMentions(body),
        attachments: [],
        replyCount: hasThread ? 2 : 0,
        lastReplyAt: hasThread ? at(-2.9, 12) : null,
        createdAt: lastAt,
        updatedAt: lastAt,
      });
      if (hasThread)
        ['maya', 'demo'].forEach((a, r) => {
          const rb = textToDoc(
            r ? 'Agreed, let us go with that.' : 'Thanks, that matches what I saw.',
            userList,
          );
          messages.push({
            id: uid(`msg:${cid}:${k}:r${r}`),
            spaceId: spaceIdx === null ? null : sp(spaceIdx),
            channelId: cid,
            parentId: uid(`msg:${cid}:${k}`),
            seq: null,
            authorId: uid_[a],
            body: rb,
            mentions: [],
            attachments: [],
            replyCount: 0,
            createdAt: at(-2.9, 11 + r),
            updatedAt: at(-2.9, 11 + r),
          });
        });
      if (k === 0)
        reactions.push({
          id: uid(`mreact:${cid}`),
          spaceId: spaceIdx === null ? null : sp(spaceIdx),
          channelId: cid,
          messageId: uid(`msg:${cid}:0`),
          userId: uid_.maya,
          emoji: '👍',
          createdAt: lastAt,
        });
    });
    channels.push({
      id: cid,
      spaceId: spaceIdx === null ? null : sp(spaceIdx),
      projectId: project ? pid(project) : null,
      kind,
      name,
      topic,
      createdBy: maya,
      lastSeq: seq,
      lastMessageAt: lastAt,
      archivedAt: archived ? at(-archived) : null,
      archivedBy: archived ? maya : null,
      createdAt: at(-60),
      updatedAt: lastAt,
    });
    for (const u of who) {
      if (kind === 'dm')
        members.push({
          id: uid(`cm:${cid}:${u}`),
          channelId: cid,
          userId: uid_[u],
          addedBy: maya,
          createdAt: at(-60),
        });
      reads.push({
        id: uid(`cr:${cid}:${u}`),
        userId: uid_[u],
        channelId: cid,
        lastReadSeq:
          u === 'demo' && kind === 'channel' && name === 'dev' ? Math.max(0, seq - 2) : seq,
        muted: false,
        updatedAt: lastAt,
      });
    }
  };
  CHANNELS.forEach((c, k) =>
    addChannel(
      uid(`channel:${k}`),
      c.space,
      'channel',
      c.name,
      c.topic,
      c.msgs,
      USERS.map(([l]) => l).filter((l) => l !== 'nina'),
      c.project,
      c.archived,
    ),
  );
  addChannel(
    uid('dm:1'),
    null,
    'dm',
    null,
    null,
    [
      ['maya', 'Hi! Can you present the beta plan on Thursday?'],
      ['demo', 'Sure, I will prepare a short deck.'],
    ],
    ['maya', 'demo'],
  );
  addChannel(
    uid('dm:2'),
    null,
    'dm',
    null,
    null,
    [
      ['liam', 'Pairing on pagination at 3pm?'],
      ['demo', 'Works for me.'],
      ['liam', 'Great, sending a link.'],
    ],
    ['liam', 'demo'],
  );
  await ins(chatChannels, channels);
  await ins(chatMembers, members);
  await ins(
    chatMessages,
    messages.sort((a, b) => (a.parentId ? 1 : 0) - (b.parentId ? 1 : 0)),
  );
  await ins(chatReactions, reactions);
  await ins(chatReads, reads);

  // recurring tasks (the task carries the rule)
  const rec: [string, number, string, number, string, number[], number][] = [
    ['SUP', 5, 'weekdays', 1, 'week', [1], 2],
    ['PLT', 8, 'interval', 2, 'week', [], 5],
    ['MKT', 7, 'interval', 1, 'month', [], 12],
  ];
  await ins(
    recurringRules,
    rec.map(([key, i, kind, every, unit, weekdays, next], k) => ({
      id: uid(`rrule:${k}`),
      spaceId: spaceIds[PROJECTS[pkIdx(key)]!.space],
      taskId: tid(key, i),
      kind,
      every,
      unit,
      weekdays,
      anchorDate: day(next - 14),
      nextDate: day(next),
      timezone: 'UTC',
      createdBy: maya,
      createdAt: at(-30),
      updatedAt: at(-30),
    })),
  );

  // saved views for everyone (tabs in Tasks of the space's nodes)
  const VIEWS: [
    number,
    string,
    string,
    string,
    Record<string, unknown>,
    Record<string, unknown>?,
  ][] = [
    [
      1,
      'Hot bugs',
      'flame',
      'list',
      {
        op: 'and',
        rules: [
          { field: 'priority', operator: 'gte', value: 3 },
          { field: 'statusCategory', operator: 'in', value: ['todo', 'in_progress'] },
        ],
      },
    ],
    [
      1,
      'Current sprint',
      'zap',
      'board',
      { op: 'and', rules: [{ field: 'cycle', operator: 'in', value: [uid('cycle:2')] }] },
    ],
    [
      0,
      'Due this month',
      'calendar',
      'calendar',
      { op: 'and', rules: [{ field: 'dueDate', operator: 'isNotEmpty' }] },
    ],
    // PLNRAPP-162: the tree of subtasks, collapsed by default
    [
      0,
      'Subtasks collapsed',
      'folder',
      'list',
      { op: 'and', rules: [] },
      { showSubtasks: true, subtasksCollapsed: true },
    ],
    // PLNRAPP-663: the «AI status» field of the filter — several values; works in a project with the ai module
    [
      0,
      'AI needs attention',
      'sparkles',
      'list',
      {
        op: 'and',
        rules: [
          { field: 'aiStatus', operator: 'in', value: ['waiting_human', 'running', 'failed'] },
        ],
      },
    ],
  ];
  await ins(
    s.savedViews,
    VIEWS.map(([si, name, icon, layout, filter, config = {}], k) => ({
      id: uid(`view:${k}`),
      spaceId: spaceIds[si],
      userId: null,
      createdBy: maya,
      name,
      icon,
      layout,
      node: null,
      filter,
      config,
      rank: generateNKeysBetween(null, null, VIEWS.length)[k],
      createdAt: at(-20),
      updatedAt: at(-20),
    })),
  );

  // «My day» (PLNRAPP-864, PLNRAPP-868) is the List of my unfinished tasks with a due date in the blocks «Today /
  // Tomorrow / Later»: maya is an assignee of RDM-3, PLT-7, PLT-10 (today), SUP-2 (overdue) — «Today», MKT-4 —
  // «Tomorrow», MKT-2 — «Later» in PROJECTS; PLT-18, PLT-19 (closed today) are not in the day
  // the tasks demo watches
  const watched: [string, number][] = [
    ['PLT', 4],
    ['MOB', 2],
    ['MKT', 2],
    ['SUP', 6],
  ];
  await ins(
    s.taskWatchers,
    watched.map(([key, i]) => ({
      id: uid(`watch:${key}:${i}`),
      spaceId: spaceIds[PROJECTS[pkIdx(key)]!.space],
      taskId: tid(key, i),
      userId: uid_.maya,
      createdAt: at(-5),
    })),
  );

  // automations
  const RULES: [string, string, unknown, unknown, unknown[]][] = [
    [
      'SUP',
      'Bugs go to Omar with high priority',
      { type: 'task.created' },
      { op: 'and', rules: [{ field: 'label', operator: 'in', value: [labelId('SUP', 'bug')] }] },
      [
        { type: 'assign', userId: uid_.omar },
        { type: 'set_field', field: 'priority', value: 3 },
      ],
    ],
    [
      'PLT',
      'Say thanks when a task is done',
      { type: 'task.status_changed', to: [statusId('PLT', 3)] },
      { op: 'and', rules: [] },
      [{ type: 'add_comment', text: 'Shipped, thank you! 🎉' }],
    ],
    [
      'MKT',
      'Remind two days before the due date',
      { type: 'task.due', daysBefore: 2 },
      { op: 'and', rules: [] },
      [{ type: 'add_comment', text: 'Due in two days. Anything blocking?' }],
    ],
    [
      'SUP',
      'Nudge tickets quiet for a week',
      { type: 'task.stale', days: 7, statuses: [statusId('SUP', 1), statusId('SUP', 2)] },
      { op: 'and', rules: [] },
      [{ type: 'add_comment', text: 'No updates for a week. Still on it?' }],
    ],
    [
      'PLT',
      'Monday check-in',
      { type: 'schedule', cron: '0 9 * * 1' },
      { op: 'and', rules: [{ field: 'statusCategory', operator: 'in', value: ['in_progress'] }] },
      [{ type: 'add_comment', text: 'New week: what is left here?' }],
    ],
    [
      'SUP',
      'Reply from a person reopens the ticket',
      { type: 'comment.added', byHuman: true },
      { op: 'and', rules: [{ field: 'statusCategory', operator: 'in', value: ['done'] }] },
      [{ type: 'set_status', statusId: statusId('SUP', 1) }],
    ],
    [
      'SUP',
      'Ping when Omar or Emma pick up a ticket',
      { type: 'task.assignee_changed', userIds: [uid_.omar, uid_.emma] },
      { op: 'and', rules: [] },
      [{ type: 'add_comment', text: 'Picked up, the team is on it.' }],
    ],
  ];
  const RULE_NOTES: Record<number, string> = {
    3: 'Fires once per quiet spell: a new update resets the clock.',
    4: 'Runs every Monday at 09:00 in the instance time zone for tasks in progress.',
    5: 'Only comments written by people count, not automations.',
    6: 'Fires when one of them is added, even if the ticket has other assignees.',
  };
  await ins(
    automationsRules,
    RULES.map(([key, name, trigger, conditions, actions], k) => ({
      id: uid(`rule:${k}`),
      spaceId: spaceIds[PROJECTS[pkIdx(key)]!.space],
      projectId: pid(key),
      name,
      description: RULE_NOTES[k] ?? null,
      enabled: true,
      trigger,
      conditions,
      actions,
      createdBy: maya,
      createdAt: at(-25),
      updatedAt: at(-25),
    })),
  );

  // AI (PLNRAPP-168): in Roadmap the action «Planning» runs when a task with the AI goes to Backlog;
  // one task waits in «Clarify» for demo's answer, the AI answered an @ai and did a checklist item
  const ai = uid('user:ai');
  const rdmSpace = spaceIds[PROJECTS[pkIdx('RDM')]!.space]!;
  const clarify = statusId('RDM', STATUSES.length);
  await ins(s.statuses, [
    {
      id: clarify,
      spaceId: rdmSpace,
      projectId: pid('RDM'),
      name: 'Clarify',
      category: 'todo',
      color: '#f59e0b',
      rank: generateNKeysBetween(stRanks[1]!, stRanks[2]!, 1)[0],
      createdAt: at(-25),
      updatedAt: at(-25),
    },
  ]);
  const planText = [
    'Check that the task is clear, finite and doable.',
    'Write a short plan into the description; ask in the thread if something is missing.',
  ];
  await ins(docsPages, [
    {
      id: uid('page:ai-plan'),
      spaceId: rdmSpace,
      projectId: pid('RDM'),
      parentId: null,
      rank: generateNKeysBetween(dRanks.at(-1)!, null, 1)[0],
      title: 'AI · Planning',
      icon: '🤖',
      body: markdownToDoc(planText.join('\n\n')),
      text: ['AI · Planning', ...planText].join(' '),
      files: [],
      createdBy: maya,
      updatedBy: maya,
      archivedAt: null,
      archivedBy: null,
      createdAt: at(-25),
      updatedAt: at(-25),
    },
  ]);
  await ins(aiActions, [
    {
      id: uid('ai-action:plan'),
      spaceId: rdmSpace,
      projectId: pid('RDM'),
      key: 'plan',
      name: 'Planning',
      description: 'A plan in the description, or questions in «Clarify»',
      pageId: uid('page:ai-plan'),
      runtime: 'llm',
      model: null,
      questionStatusId: clarify,
      checks: ['The plan has a clear end'],
      maxOutputTokens: null,
      createdAt: at(-25),
      updatedAt: at(-25),
    },
  ]);
  // docai: on «AI · Planning» (Roadmap, ai on) — a comment assigned to the AI and resolved, the AI's reply in its thread
  const planDoc = (text: string) =>
    textToDoc(text, [
      { id: uid_.maya!, login: 'maya' },
      { id: ai, login: 'ai' },
    ]);
  const planComment = (k: string, author: string, text: string, o: Record<string, unknown>) => ({
    id: uid(`dcomment:ai:${k}`),
    spaceId: rdmSpace,
    pageId: uid('page:ai-plan'),
    authorId: author,
    parentId: null,
    body: planDoc(text),
    mentions: [],
    assigneeId: null,
    resolvedAt: null,
    resolvedBy: null,
    editedAt: null,
    createdAt: at(-1, 9),
    updatedAt: at(-1, 9),
    ...o,
  });
  await ins(docsComments, [
    planComment('ask', uid_.maya!, 'Add a line: «Ask in the thread if something is missing».', {
      assigneeId: ai,
      resolvedAt: at(-1, 10),
      resolvedBy: ai,
    }),
    planComment('reply', ai, 'Done: the line is added to the end of the page.', {
      parentId: uid('dcomment:ai:ask'),
      createdAt: at(-1, 10),
      updatedAt: at(-1, 10),
    }),
  ]);
  // catalog packs in the project docs, laid out like POST /ai/packs/upload does; not active.
  // «Разработка» — in Roadmap (after «AI · Planning»), «Продажи» — in its own project
  for (const [k, pKey] of [
    ['dev', 'RDM'],
    ['sales', 'SLS'],
  ] as const) {
    const pack = packPages(parsePack((await readCatalogPack(k))!), catalogTitle(k));
    const packRanks = generateNKeysBetween(null, null, pack.length);
    const packRoot = uid(`page:harness:${k}:harness.yml`);
    const container = uid(`page:harness:${k}`);
    const spaceId = spaceIds[PROJECTS[pkIdx(pKey)]!.space]!;
    const packPage = (
      id: string,
      parentId: string | null,
      rank: string,
      title: string,
      body: Parameters<typeof plainText>[0],
    ) => ({
      id,
      spaceId,
      projectId: pid(pKey),
      parentId,
      rank,
      title,
      icon: null,
      body,
      text: plainText(body),
      files: [],
      createdBy: maya,
      updatedBy: maya,
      archivedAt: null,
      archivedBy: null,
      createdAt: at(-25),
      updatedAt: at(-25),
    });
    await ins(docsPages, [
      packPage(
        container,
        null,
        k === 'dev' ? generateNKeysBetween(dRanks.at(-1)!, null, 2)[1]! : 'a0',
        PACKS_ROOT_TITLE,
        { type: 'doc', content: [] },
      ),
      ...pack.map((p, n) =>
        packPage(
          uid(`page:harness:${k}:${p.key}`),
          n ? packRoot : container,
          packRanks[n]!,
          p.title,
          p.body,
        ),
      ),
    ]);
    await ins(aiHarnessPacks, [
      {
        id: uid(`harness-pack:${k}`),
        projectId: pid(pKey),
        packKey: k,
        active: false,
        rootPageId: packRoot,
        hashes: Object.fromEntries(pack.map((p) => [uid(`page:harness:${k}:${p.key}`), p.hash])),
        createdAt: at(-25),
        updatedAt: at(-25),
      },
    ]);
  }
  await ins(automationsRules, [
    {
      id: uid('rule:ai-plan'),
      spaceId: rdmSpace,
      projectId: pid('RDM'),
      name: 'AI plans tasks in Backlog',
      description: 'Only tasks where the AI is an assignee.',
      enabled: true,
      trigger: { type: 'task.status_changed', to: [statusId('RDM', 0)] },
      conditions: { op: 'and', rules: [{ field: 'assignee', operator: 'in', value: [ai] }] },
      actions: [{ type: 'ai_run', aiActionId: uid('ai-action:plan') }],
      createdBy: maya,
      createdAt: at(-25),
      updatedAt: at(-25),
    },
  ]);
  const waiting = tid('RDM', 8); // «Collect feature requests from forum»
  await tx
    .update(s.tasks)
    .set({ statusId: clarify })
    .where(sql`id = ${waiting}`);
  await ins(s.taskAssignees, [
    {
      id: uid('assignee:ai:RDM:8'),
      spaceId: rdmSpace,
      taskId: waiting,
      userId: ai,
      createdAt: at(-2),
    },
  ]);
  // PLNRAPP-204: the state label «Waiting for reply» — set in «Clarify», removed on leaving it,
  // a person's answer in the question's thread closes the question (as the catalog packs do)
  const waitingLabel = labelId('RDM', 'Waiting for reply');
  await ins(s.labels, [
    {
      id: waitingLabel,
      spaceId: rdmSpace,
      projectId: pid('RDM'),
      name: 'Waiting for reply',
      color: '#f59e0b',
      createdAt: at(-25),
      updatedAt: at(-25),
    },
  ]);
  await ins(s.taskLabels, [
    {
      id: uid('task-label:RDM:8:waiting'),
      spaceId: rdmSpace,
      taskId: waiting,
      labelId: waitingLabel,
      createdAt: at(-1, 11),
    },
  ]);
  const stateRule = (
    k: string,
    name: string,
    description: string,
    trigger: Record<string, unknown>,
    actions: Record<string, unknown>[],
    conditions: Record<string, unknown> = { op: 'and', rules: [] },
  ) => ({
    id: uid(`rule:${k}`),
    spaceId: rdmSpace,
    projectId: pid('RDM'),
    name,
    description,
    enabled: true,
    trigger,
    conditions,
    actions,
    createdBy: maya,
    createdAt: at(-25),
    updatedAt: at(-25),
  });
  await ins(automationsRules, [
    stateRule(
      'waiting-on',
      'AI question — label «Waiting for reply»',
      'The AI asked a person and moved the task to «Clarify».',
      { type: 'task.status_changed', to: [clarify] },
      [{ type: 'add_label', labelId: waitingLabel }],
    ),
    stateRule(
      'waiting-off',
      'Answered — remove «Waiting for reply»',
      'The task left «Clarify»: the questions are answered, the AI goes on.',
      { type: 'task.status_changed', from: [clarify] },
      [{ type: 'remove_label', labelId: waitingLabel }],
    ),
    stateRule(
      'waiting-answered',
      'A person answers a question',
      'The assignee of a question replied in its thread — the question is resolved.',
      { type: 'comment.added', byHuman: true },
      [{ type: 'resolve_comment' }],
      { op: 'and', rules: [{ field: 'label', operator: 'in', value: [waitingLabel] }] },
    ),
    // PLNRAPP-773: the parent goes on by itself once its last subtask is closed
    stateRule(
      'subtasks-closed',
      'Subtasks closed — to review',
      'Every subtask is done or cancelled — the parent gets a note and the AI checks it by the subtasks.',
      { type: 'task.subtasks_closed' },
      [
        {
          type: 'add_comment',
          text: 'All subtasks are closed — the task goes to review by their results.',
        },
      ],
      { op: 'and', rules: [{ field: 'assignee', operator: 'in', value: [ai] }] },
    ),
  ]);
  const botSays = (k: string, taskId: string, text: string, o: Record<string, unknown> = {}) => ({
    id: uid(`comment:ai:${k}`),
    spaceId: rdmSpace,
    taskId,
    authorId: ai,
    body: markdownToDoc(text),
    mentions: [],
    createdAt: at(-1, 11),
    updatedAt: at(-1, 11),
    ...o,
  });
  const ask = (text: string) => textToDoc(`@ai ${text}`, [{ id: ai, login: 'ai' }]);
  // PLNRAPP-657: the watchdog of the AI engine — a task on the AI in «In progress» with no run, the lead is mentioned
  const stuck = tid('RDM', 6); // «Import from CSV: edge cases»
  await ins(s.taskAssignees, [
    {
      id: uid('assignee:ai:RDM:6'),
      spaceId: rdmSpace,
      taskId: stuck,
      userId: ai,
      createdAt: at(-2),
    },
  ]);
  await ins(s.comments, [
    botSays('watch', stuck, '', {
      body: textToDoc(
        '@demo AI engine watchdog: the task has been in «In progress» for 3 h, but the AI is not working on it — no run and no rule that would start one. AI, find out from the task and its comments why the work stopped and carry it on yourself: move the task to a status where the work goes on — or ask a question if only a person can decide.',
        [{ id: uid_.demo!, login: 'demo' }],
      ),
      mentions: [uid_.demo],
    }),
    // PLNRAPP-764: the watchdog hands the stall to the AI; what it cannot decide goes to a person as a question
    botSays(
      'watch-q',
      stuck,
      'The task waits for a decision on the CSV delimiter: comma or semicolon by default? After the answer I will move it to «To do».',
      { assigneeId: uid_.demo, createdAt: at(-1, 12), updatedAt: at(-1, 12) },
    ),
  ]);
  // PLNRAPP-754: the watchdog in a backlog status with an AI rule — the plan left the task in «Backlog»
  const stuckPlan = tid('RDM', 4); // «Onboarding checklist for new workspaces»
  await tx
    .update(s.tasks)
    .set({ statusId: statusId('RDM', 0) })
    .where(sql`id = ${stuckPlan}`);
  await ins(s.taskAssignees, [
    {
      id: uid('assignee:ai:RDM:4'),
      spaceId: rdmSpace,
      taskId: stuckPlan,
      userId: ai,
      createdAt: at(-2),
    },
  ]);
  await ins(s.comments, [
    botSays('watch-backlog', stuckPlan, '', {
      body: textToDoc(
        '@demo AI engine watchdog: the task has been in «Backlog» for 3 h, but the AI is not working on it — no run and no rule that would start one. AI, find out from the task and its comments why the work stopped and carry it on yourself: move the task to a status where the work goes on — or ask a question if only a person can decide.',
        [{ id: uid_.demo!, login: 'demo' }],
      ),
      mentions: [uid_.demo],
    }),
  ]);
  await ins(s.comments, [
    botSays('q0', waiting, 'Which forum sections should be covered: all of them or only «Ideas»?', {
      assigneeId: uid_.demo,
    }),
    {
      id: uid('comment:ai:mention'),
      spaceId: rdmSpace,
      taskId: tid('RDM', 1),
      authorId: uid_.demo,
      body: ask('what did we decide on the interview format?'),
      mentions: [ai],
      createdAt: at(-1, 10),
      updatedAt: at(-1, 10),
    },
    botSays(
      'reply',
      tid('RDM', 1),
      'Remote interviews of 30 minutes, notes go to the shared doc (comment by Sofia).',
      {
        parentId: uid('comment:ai:mention'),
      },
    ),
    // a reply to the reply — the reply's own thread, opened on the whole feed (PLNRAPP-201)
    {
      id: uid('comment:ai:followup'),
      spaceId: rdmSpace,
      taskId: tid('RDM', 1),
      authorId: uid_.demo,
      body: ask('and who takes the notes?'),
      mentions: [ai],
      parentId: uid('comment:ai:reply'),
      createdAt: at(-1, 12),
      updatedAt: at(-1, 12),
    },
    botSays(
      'followup:reply',
      tid('RDM', 1),
      'The interviewer takes the notes, Sofia reviews them.',
      {
        parentId: uid('comment:ai:followup'),
        createdAt: at(-1, 13),
        updatedAt: at(-1, 13),
      },
    ),
    botSays(
      'check',
      tid('RDM', 1),
      '**Group the notes by theme**\n\nOnboarding, pricing, integrations.',
    ),
    // a batch of emails waiting for the assignee's «ок» (ai_email_batches)
    botSays(
      'mails',
      tid('RDM', 1),
      'The AI prepared emails (1). Reply «ок» to send; any other reply is an edit.\n\n**1. To:** interviewees@example.com\n\n**Subject:** Thank you for the interview\n\n> Thank you for your time. The summary of the notes is attached to the shared doc.',
      { assigneeId: uid_.demo },
    ),
  ]);
  await ins(s.checklistItems, [
    {
      id: uid('check:ai:RDM:1'),
      spaceId: rdmSpace,
      taskId: tid('RDM', 1),
      text: 'Group the notes by theme',
      done: true,
      rank: generateNKeysBetween(cRanks.at(-1)!, null, 1)[0],
      assigneeId: ai,
      linkedTaskId: null,
      indent: 0,
      createdAt: at(-2),
      updatedAt: at(-1, 11),
    },
  ]);
  await ins(aiRuns, [
    {
      id: uid('ai-run:mails'),
      taskId: tid('RDM', 1),
      projectId: pid('RDM'),
      kind: 'comment',
      itemId: uid('comment:ai:mention'),
      state: 'waiting_human',
      chainId: uid('ai-run:mails'),
      chainDepth: 0,
      inputTokens: 900,
      outputTokens: 140,
      createdAt: at(-1, 11),
      updatedAt: at(-1, 11),
    },
    {
      id: uid('ai-run:waiting'),
      taskId: waiting,
      projectId: pid('RDM'),
      kind: 'action',
      actionId: uid('ai-action:plan'),
      ruleId: uid('rule:ai-plan'),
      state: 'waiting_human',
      chainId: uid('ai-run:waiting'),
      chainDepth: 0,
      returnStatusId: statusId('RDM', 0),
      questionCommentIds: [uid('comment:ai:q0')],
      inputTokens: 1840,
      outputTokens: 210,
      cost: 0.0112,
      log: 'Read the task and the forum notes\nAsked a clarifying question, waiting for an answer',
      createdAt: at(-1, 11),
      updatedAt: at(-1, 11),
    },
  ]);
  // runs of other states on RDM tasks; failed -> restart -> done is a chain of restarts (depth 2 of 3)
  const run = (k: string, task: number, o: Record<string, unknown>) => ({
    id: uid(`ai-run:${k}`),
    taskId: tid('RDM', task),
    projectId: pid('RDM'),
    kind: 'action',
    actionId: uid('ai-action:plan'),
    ruleId: uid('rule:ai-plan'),
    chainId: uid(`ai-run:${k}`),
    chainDepth: 0,
    questionCommentIds: [],
    // PLNRAPP-402: a finished run has its start and finish; the time grows with the tokens
    ...(['done', 'failed', 'cancelled'].includes(o.state as string) && {
      startedAt: o.createdAt,
      finishedAt: new Date(
        Date.parse(o.createdAt as string) +
          (10 + ((o.inputTokens as number) + (o.outputTokens as number)) / 100) * 1000,
      ).toISOString(),
    }),
    ...o,
  });
  await ins(aiRuns, [
    run('running', 3, {
      state: 'running',
      inputTokens: 920,
      outputTokens: 60,
      cost: 0.0049,
      log: 'Reading the task and linked docs',
      createdAt: at(0, 8),
      updatedAt: at(0, 8),
    }),
    run('done', 4, {
      state: 'done',
      inputTokens: 2310,
      outputTokens: 540,
      cost: 0.0171,
      log: 'Split the task into 4 checklist items\nPosted a summary comment',
      createdAt: at(-2, 10),
      updatedAt: at(-2, 10),
    }),
    run('failed', 5, {
      state: 'failed',
      inputTokens: 1500,
      outputTokens: 0,
      cost: 0.0045,
      log: 'Model request failed: provider timeout',
      createdAt: at(-3, 9),
      updatedAt: at(-3, 9),
    }),
    run('failed-restart', 5, {
      state: 'failed',
      chainId: uid('ai-run:failed'),
      chainDepth: 1,
      restartOf: uid('ai-run:failed'),
      inputTokens: 1620,
      outputTokens: 35,
      cost: 0.0054,
      log: 'Restarted by hand\nModel request failed: rate limit',
      createdAt: at(-3, 10),
      updatedAt: at(-3, 10),
    }),
    run('restart-done', 5, {
      state: 'done',
      chainId: uid('ai-run:failed'),
      chainDepth: 2,
      restartOf: uid('ai-run:failed-restart'),
      inputTokens: 1700,
      outputTokens: 420,
      cost: 0.0132,
      log: 'Restarted by hand\nAnswered in the thread',
      createdAt: at(-3, 11),
      updatedAt: at(-3, 11),
    }),
    // PLNRAPP-202: a fresh failure of the task's action — the card shows «Ошибка ИИ» with a link to the run
    // PLNRAPP-741: the run returned the verdict «question», but the question never got into the task — the reconcile
    // restarted it up to the limit of attempts and stopped it; the reason is in the run's log (the AI tab)
    run('lost-question', 7, {
      state: 'failed',
      attempt: 3,
      inputTokens: 1300,
      outputTokens: 180,
      cost: 0.0062,
      log: 'Asked about the metrics of the dashboard\nне применено: статус не найден\nдвижок: прогон вернул вердикт «вопрос», но вопрос в задаче не опубликован (не применено: статус не найден)\nдвижок: сверка: прогон вернул вердикт «вопрос», но вопрос в задаче не опубликован (не применено: статус не найден) — попытки исчерпаны (3 из 3), прогон остановлен',
      createdAt: at(0, -5),
      updatedAt: at(0, -2),
    }),
    run('failed-fresh', 7, {
      state: 'failed',
      inputTokens: 700,
      outputTokens: 0,
      cost: 0.0021,
      log: 'Model request failed: provider error 503',
      createdAt: at(0, 7),
      updatedAt: at(0, 7),
    }),
    // AST-1: waits in the queue — the task's «ИИ» row shows «Ждёт»
    run('queued', 8, {
      state: 'queued',
      createdAt: at(0, 9),
      updatedAt: at(0, 9),
    }),
    run('cancelled', 6, {
      state: 'cancelled',
      inputTokens: 400,
      outputTokens: 0,
      cost: 0.0012,
      log: 'Cancelled by a user',
      createdAt: at(-1, 15),
      updatedAt: at(-1, 15),
    }),
    // PLNRAPP-405: «Public beta announcement plan» laid the work out into a subtask on the AI and waits for it;
    // the subtask's outcome runs the parent's action again
    run('coord', 2, {
      state: 'waiting_subtasks',
      inputTokens: 2100,
      outputTokens: 640,
      cost: 0.0102,
      log: 'Laid out into subtasks: RDM-13 «Prepare in-app banner»\nдвижок: ждёт подзадачи ИИ',
      startedAt: at(0, 7),
      finishedAt: at(0, 7),
      createdAt: at(0, 7),
      updatedAt: at(0, 7),
    }),
    run('coord-sub', 12, {
      state: 'running',
      inputTokens: 700,
      outputTokens: 90,
      cost: 0.0034,
      log: 'Reading the parent task and the acceptance criteria',
      createdAt: at(0, 8),
      updatedAt: at(0, 8),
    }),
  ]);
  await ins(
    s.taskAssignees,
    [2, 12].map((i) => ({
      id: uid(`assignee:ai:RDM:${i}`),
      spaceId: rdmSpace,
      taskId: tid('RDM', i),
      userId: ai,
      createdAt: at(0, 7),
    })),
  );
  // agent action (PLNRAPP-177): «Development» ran in a container, pushed a branch and opened an MR with auto-merge
  const devText = [
    'Implement the task in the project repository, run the tests and the linter.',
    'Push the branch mr/<task key>, open an MR with auto-merge after CI, move the task to «Test prod».',
  ];
  await ins(docsPages, [
    {
      id: uid('page:ai-dev'),
      spaceId: rdmSpace,
      projectId: pid('RDM'),
      parentId: null,
      rank: generateNKeysBetween(dRanks.at(-1)!, null, 3)[2],
      title: 'AI · Development',
      icon: '🤖',
      body: markdownToDoc(devText.join('\n\n')),
      text: ['AI · Development', ...devText].join(' '),
      files: [],
      createdBy: maya,
      updatedBy: maya,
      archivedAt: null,
      archivedBy: null,
      createdAt: at(-25),
      updatedAt: at(-25),
    },
  ]);
  await ins(aiActions, [
    {
      id: uid('ai-action:dev'),
      spaceId: rdmSpace,
      projectId: pid('RDM'),
      key: 'dev',
      name: 'Development',
      description: 'Code, tests and an MR with auto-merge after CI',
      pageId: uid('page:ai-dev'),
      runtime: 'agent',
      model: null,
      questionStatusId: clarify,
      // PLNRAPP-404: «$ …» — the container runs it, the engine accepts by the exit code; the rest — the LLM check
      checks: ['$ pnpm test && pnpm lint', 'The MR is open with auto-merge'],
      maxOutputTokens: null,
      maxAttempts: 3,
      createdAt: at(-25),
      updatedAt: at(-25),
    },
  ]);
  // PLNRAPP-205: the MR's CI failed → «Development» fixes it again, at most 3 runs in a row, then asks a person
  await ins(automationsRules, [
    {
      id: uid('rule:ai-dev-ci'),
      spaceId: rdmSpace,
      projectId: pid('RDM'),
      name: 'AI fixes a failed MR pipeline',
      description:
        'At most 3 runs in a row, then a question to a person. Only tasks where the AI is an assignee.',
      enabled: true,
      trigger: { type: 'mr.pipeline', mr: 'opened', pipeline: ['failed'] },
      conditions: { op: 'and', rules: [{ field: 'assignee', operator: 'in', value: [ai] }] },
      actions: [{ type: 'ai_run', aiActionId: uid('ai-action:dev'), maxRuns: 3 }],
      createdBy: maya,
      createdAt: at(-25),
      updatedAt: at(-25),
    },
  ]);
  // PLNRAPP-153: the task's GitLab tab — a branch by the project's template with its MR, an MR of another branch
  const glUrl = 'https://gitlab.example/acme/app';
  await ins(gitlabProjectSettings, [
    {
      id: pid('RDM'),
      spaceId: rdmSpace,
      mergedStatusId: null,
      branchTemplate: '{TASK_KEY}-{TASK_NAME}',
      updatedAt: at(-6),
    },
  ]);
  await ins(gitlabBranches, [
    {
      id: uid('gitlab:branch:RDM:6'),
      spaceId: rdmSpace,
      taskId: tid('RDM', 5),
      gitlabProjectId: 101,
      name: 'RDM-6-reduce-time-to-first-task',
      webUrl: `${glUrl}/-/tree/RDM-6-reduce-time-to-first-task`,
      // PLNRAPP-822: the branch's last pipeline and its job — the status in the tab opens it
      pipelineId: 9120,
      pipelineStatus: 'failed',
      pipelineUrl: `${glUrl}/-/jobs/51207`,
      createdAt: at(-2),
      updatedAt: at(-2),
    },
    {
      id: uid('gitlab:branch:RDM:7'),
      spaceId: rdmSpace,
      taskId: tid('RDM', 6),
      gitlabProjectId: 101,
      name: 'RDM-7-import-from-csv-edge-cases',
      webUrl: `${glUrl}/-/tree/RDM-7-import-from-csv-edge-cases`,
      pipelineId: 9124,
      pipelineStatus: 'running',
      pipelineUrl: `${glUrl}/-/jobs/51233`,
      createdAt: at(-3),
      updatedAt: at(-3),
    },
  ]);
  const demoMr = (
    iid: number,
    sourceBranch: string,
    title: string,
    state: string,
    d: number,
    task = 6,
    ci = state === 'opened' ? 'running' : 'success',
  ) => ({
    id: uid(`gitlab:mr:${iid}`),
    spaceId: rdmSpace,
    taskId: tid('RDM', task),
    gitlabProjectId: 101,
    iid,
    title,
    sourceBranch,
    state,
    authorName: 'Noah',
    webUrl: `${glUrl}/-/merge_requests/${iid}`,
    mrUpdatedAt: at(d),
    pipelineStatus: ci,
    pipelineUrl: `${glUrl}/-/jobs/${51000 + iid}`,
    createdAt: at(d),
    updatedAt: at(d),
  });
  await ins(gitlabMrs, [
    demoMr(
      41,
      'RDM-7-import-from-csv-edge-cases',
      'RDM-7: Import from CSV: edge cases',
      'opened',
      -1,
    ),
    demoMr(38, 'fix/csv-quotes', 'RDM-7: quoted commas in CSV', 'merged', -4),
    // the CI of an open MR failed: list rows show it, the poll commented and assigned a person (no autopilot)
    demoMr(
      44,
      'RDM-6-reduce-time-to-first-task',
      'RDM-6: Reduce time-to-first-task',
      'opened',
      -1,
      5,
      'failed',
    ),
  ]);
  // PLNRAPP-892: the task's GitHub tab — PRs (open and merged, one from a branch with the key) and commits
  // linked to RDM-10 by the key; RDM-11 shares a PR with two keys
  const ghUrl = 'https://github.com/acme/app';
  const ghRepo = { repoId: 3_000_000_101, repoFullName: 'acme/app' };
  const demoPr = (
    n: number,
    task: number,
    title: string,
    branch: string,
    state: string,
    d: number,
  ) => ({
    id: uid(`github:pr:${task}:${n}`),
    spaceId: rdmSpace,
    taskId: tid('RDM', task),
    ...ghRepo,
    number: n,
    title,
    branch,
    state,
    authorLogin: 'noah-dev',
    webUrl: `${ghUrl}/pull/${n}`,
    prUpdatedAt: at(d),
    createdAt: at(d),
    updatedAt: at(d),
  });
  await ins(githubPrs, [
    demoPr(17, 9, 'RDM-10: dark mode polish', 'feature/RDM-10-dark-mode', 'open', -1),
    demoPr(15, 9, 'Contrast of secondary text', 'feature/RDM-10-contrast', 'merged', -3),
    demoPr(
      16,
      9,
      'RDM-10 RDM-11: survey banner in the dark theme',
      'survey-banner-dark',
      'draft',
      -2,
    ),
    demoPr(
      16,
      10,
      'RDM-10 RDM-11: survey banner in the dark theme',
      'survey-banner-dark',
      'draft',
      -2,
    ),
  ]);
  const demoCommit = (sha: string, message: string, d: number) => ({
    id: uid(`github:commit:${sha}`),
    spaceId: rdmSpace,
    taskId: tid('RDM', 9),
    ...ghRepo,
    sha,
    message,
    authorName: 'Noah',
    webUrl: `${ghUrl}/commit/${sha}`,
    committedAt: at(d),
    createdAt: at(d),
    updatedAt: at(d),
  });
  await ins(githubCommits, [
    demoCommit(
      '4f2a9c1e7b3d5a8f0c6e2b9d1a7f3c5e8b0d2a4f',
      'RDM-10 fix: border contrast in dark theme',
      -3,
    ),
    demoCommit(
      '9b1d3f5a7c9e1b3d5f7a9c1e3b5d7f9a1c3e5b7d',
      'RDM-10: secondary text colour tokens',
      -2,
    ),
  ]);
  await ins(s.comments, [
    {
      id: uid('comment:gitlab:ci-failed:44'),
      spaceId: rdmSpace,
      taskId: tid('RDM', 5),
      authorId: uid('user:automation'),
      body: textToDoc(`CI failed in MR !44: ${glUrl}/-/merge_requests/44 — needs a fix.`, []),
      mentions: [],
      assigneeId: uid_.demo,
      createdAt: at(-1, 12),
      updatedAt: at(-1, 12),
    },
  ]);
  await ins(s.comments, [
    botSays(
      'dev',
      tid('RDM', 9),
      'Opened MR !42 «RDM-10: dark mode polish» with auto-merge after CI.\n\n- contrast of secondary text and borders fixed in both themes\n- tests and linter pass',
    ),
  ]);
  await ins(aiRuns, [
    // PLNRAPP-404: the first attempt said «done», the engine's check of the tests did not accept it — the rework
    run('dev-1', 9, {
      actionId: uid('ai-action:dev'),
      ruleId: null,
      state: 'failed',
      containerId: 'demo',
      inputTokens: 39400,
      outputTokens: 5200,
      cost: 0.196,
      report: {
        failures: [
          '$ pnpm test && pnpm lint — завершилась с ошибкой:\napps/web/src/styles/theme.test.ts: expected contrast ≥ 4.5, got 3.9',
        ],
        comment: 'Contrast of secondary text fixed; opened MR !42.',
      },
      log: 'Cloned the repository\nPushed mr/RDM-10, opened MR !42\nдвижок: результат не принят проверками — попытка 2 из 3',
      createdAt: at(-1, 8),
      updatedAt: at(-1, 8),
    }),
    run('dev', 9, {
      actionId: uid('ai-action:dev'),
      ruleId: null,
      state: 'done',
      containerId: 'demo',
      inputTokens: 48200,
      outputTokens: 6100,
      cost: 0.236,
      attempt: 2,
      restartOf: uid('ai-run:dev-1'),
      log: 'Cloned the repository\nTests and linter pass\nPushed mr/RDM-10, opened MR !42, auto-merge after CI\nдвижок: результат принят проверками',
      createdAt: at(-1, 9),
      updatedAt: at(-1, 9),
    }),
  ]);
  // the agent's log of that run (PLNRAPP-199): thinking, tools, commands and their output, as in Claude Code
  const devLog: [string, string | null, string][] = [
    ['thought', null, 'Reading the task and the repository README to find the theme tokens.'],
    ['command', 'Bash', 'git checkout -b mr/RDM-10'],
    ['output', 'Bash', "Switched to a new branch 'mr/RDM-10'"],
    ['tool_call', 'Grep', '--fg-muted in apps/web/src'],
    ['output', 'Grep', 'apps/web/src/styles/theme.css:14\napps/web/src/styles/theme.css:41'],
    ['tool_call', 'Edit', 'apps/web/src/styles/theme.css'],
    ['output', 'Edit', 'The file apps/web/src/styles/theme.css has been updated.'],
    [
      'thought',
      null,
      'Contrast fixed in both themes; running the tests and the linter before pushing.',
    ],
    ['command', 'Bash', 'pnpm test && pnpm lint'],
    [
      'output',
      'Bash',
      ' Test Files  212 passed (212)\n      Tests  2481 passed (2481)\n\n> eslint . && prettier --check .\nAll matched files use Prettier code style!',
    ],
    [
      'command',
      'Bash',
      'git push -u origin mr/RDM-10 && glab mr create --title "RDM-10: dark mode polish" --yes',
    ],
    ['output', 'Bash', 'https://gitlab.example/acme/app/-/merge_requests/42'],
    ['result', null, 'Done, 23 turns, 412 s\nOpened MR !42 with auto-merge after CI.'],
  ];
  await ins(
    aiRunEvents,
    devLog.map(([type, tool, text], i) => ({
      runId: uid('ai-run:dev'),
      type,
      tool,
      text,
      createdAt: new Date(new Date(at(-1, 9)).getTime() + i * 30_000).toISOString(),
    })),
  );
  // harness-retro (PLNRAPP-178): the task with its subtasks — a friction of a run, an assignment's result, an admin's
  // «не так» — and a proposal in «Уточнение» on Maya: the edit of the instruction «Планирование» with the diff in a comment
  const rdm = PROJECTS[pkIdx('RDM')]!;
  const retroTask = uid('task:RDM:retro');
  const retroItem = (k: string) => uid(`task:RDM:retro:${k}`);
  const [topMax] = (
    await tx.execute(
      sql`select max(rank collate "C") as r from tasks where project_id = ${pid('RDM')} and parent_id is null`,
    )
  ).rows as { r: string | null }[];
  const retroRanks = generateNKeysBetween(null, null, 4);
  const retroRows: [string, string | null, string, string, string][] = [
    [
      retroTask,
      null,
      RETRO_TITLE,
      'The AI collects frictions of runs, results of assignments and chat, and admins’ answers here, and proposes edits of the harness instructions.',
      statusId('RDM', 0),
    ],
    [
      retroItem('friction'),
      retroTask,
      'Трение: RDM-5 · Планирование · the task has no acceptance criteria',
      '**Что мешало:**\n\n> The task has no acceptance criteria: unclear when the plan is complete.',
      statusId('RDM', 0),
    ],
    [
      retroItem('assignment'),
      retroTask,
      'Поручение: RDM-2 · what did we decide on the interview format?',
      '**Поручение** (упоминание):\n\n> what did we decide on the interview format?\n\n**Ответ ИИ** (done):\n\n> Remote interviews of 30 minutes, notes go to the shared doc.',
      statusId('RDM', 0),
    ],
    [
      retroItem('feedback'),
      retroTask,
      'Ответ админа: RDM-9 · не так, the plan has no end',
      '**Комментарий ИИ** in RDM-9:\n\n> Which forum sections should be covered?\n\n**Ответ администратора:**\n\n> Не так: the plan has no end — say when it is done.',
      statusId('RDM', 0),
    ],
    [
      retroItem('proposal'),
      retroTask,
      'Правка harness: acceptance criteria at the end of a plan',
      'Two subtasks: plans had no end. Diff — in the comment; the decision — an answer in its thread.',
      clarify,
    ],
  ];
  await ins(
    s.tasks,
    retroRows.map(([id, parentId, title, text, st], i) => ({
      id,
      spaceId: rdmSpace,
      projectId: pid('RDM'),
      number: rdm.tasks.length + i + 1,
      parentId,
      statusId: st,
      title,
      description: markdownToDoc(text),
      priority: 0,
      rank: parentId ? retroRanks[i - 1] : generateNKeysBetween(topMax?.r ?? null, null, 1)[0],
      createdBy: ai,
      fields: {},
      createdAt: at(-3 + i * 0.5),
      updatedAt: at(-3 + i * 0.5),
    })),
  );
  await tx
    .update(s.projects)
    .set({ taskCounter: rdm.tasks.length + retroRows.length })
    .where(sql`id = ${pid('RDM')}`);
  await ins(s.taskAssignees, [
    // PLNRAPP-679: the collector and its items are the AI's; the proposal is Maya's
    ...[retroTask, retroItem('friction'), retroItem('assignment'), retroItem('feedback')].map(
      (taskId) => ({
        id: uid(`assignee:retro:${taskId}`),
        spaceId: rdmSpace,
        taskId,
        userId: ai,
        createdAt: at(-1),
      }),
    ),
    {
      id: uid('assignee:retro:proposal'),
      spaceId: rdmSpace,
      taskId: retroItem('proposal'),
      userId: maya,
      createdAt: at(-1),
    },
  ]);
  const planBase = parsePack((await readCatalogPack('dev'))!).actions.plan!.prompt;
  const planNew = `${planBase}\n\n## Критерии готовности\n\nЗаверши план критериями готовности: как проверить, что задача сделана.`;
  await ins(s.comments, [
    botSays(
      'retro',
      retroItem('proposal'),
      `Правка инструкции «Планирование» (\`plan\`).\n\n${diffBlock(planBase, planNew)}\n\nОтветьте в треде этого комментария: «применить» — правка запишется в harness-пакет; «закрыть» — отклонить; любой другой ответ — что переделать.`,
      { assigneeId: maya, createdAt: at(-1, 8), updatedAt: at(-1, 8) },
    ),
  ]);
  await ins(aiRetro, [
    {
      projectId: pid('RDM'),
      taskId: retroTask,
      frictions: 0,
      lastRunAt: at(-1, 8),
      createdAt: at(-3),
      updatedAt: at(-1, 8),
    },
  ]);
  await ins(aiRetroProposals, [
    {
      id: uid('retro-proposal:plan'),
      projectId: pid('RDM'),
      taskId: retroItem('proposal'),
      commentId: uid('comment:ai:retro'),
      assigneeId: maya,
      actionKey: 'plan',
      pageId: uid('page:harness:dev:plan'),
      base: planBase,
      prompt: planNew,
      newAction: null,
      title: 'Acceptance criteria at the end of a plan',
      items: [retroItem('friction'), retroItem('feedback')],
      state: 'pending',
      createdAt: at(-1, 8),
      updatedAt: at(-1, 8),
    },
  ]);
  await ins(aiRuns, [
    {
      id: uid('ai-run:retro'),
      taskId: retroTask,
      projectId: pid('RDM'),
      kind: 'retro',
      state: 'done',
      chainId: uid('ai-run:retro'),
      chainDepth: 0,
      inputTokens: 2300,
      outputTokens: 410,
      cost: 0.0151,
      startedAt: at(-1, 8),
      finishedAt: new Date(Date.parse(at(-1, 8)) + 45_000).toISOString(),
      createdAt: at(-1, 8),
      updatedAt: at(-1, 8),
    },
  ]);
  // chats with the bot: a personal dialog with a done run, a group one with a plan waiting for «да»
  const botChat = async (
    k: string,
    who: string[],
    msgs: [string, string][],
    plan?: { calls: { name: string; args: object }[] },
  ) => {
    const cid = uid(`chat:ai:${k}`);
    const at0 = at(-1, 14);
    const people = [...userList, { id: ai, login: 'ai' }];
    await ins(chatChannels, [
      {
        id: cid,
        spaceId: null,
        projectId: null,
        kind: 'dm',
        name: null,
        topic: null,
        createdBy: uid_[who[0]!],
        lastSeq: msgs.length,
        lastMessageAt: at0,
        archivedAt: null,
        archivedBy: null,
        createdAt: at0,
        updatedAt: at0,
      },
    ]);
    const ids = [...who.map((l) => uid_[l]!), ai];
    await ins(
      chatMembers,
      ids.map((userId) => ({
        id: uid(`cm:${cid}:${userId}`),
        channelId: cid,
        userId,
        addedBy: uid_[who[0]!],
        createdAt: at0,
      })),
    );
    await ins(
      chatReads,
      ids.map((userId) => ({
        id: uid(`cr:${cid}:${userId}`),
        userId,
        channelId: cid,
        lastReadSeq: msgs.length,
        muted: false,
        updatedAt: at0,
      })),
    );
    const msgIds = msgs.map((_, i) => uid(`msg:${cid}:${i}`));
    await ins(
      chatMessages,
      msgs.map(([a, text], i) => {
        // the bot answers in markdown, as the real one (module ai, asDoc) — lists and bold, not asterisks (PLNRAPP-334)
        const body = a === 'ai' ? markdownToDoc(text) : textToDoc(text, people);
        return {
          id: msgIds[i],
          spaceId: null,
          channelId: cid,
          parentId: null,
          seq: i + 1,
          authorId: a === 'ai' ? ai : uid_[a],
          body,
          mentions: extractMentions(body),
          attachments: [],
          replyCount: 0,
          createdAt: at0,
          updatedAt: at0,
        };
      }),
    );
    await ins(aiRuns, [
      {
        id: uid(`ai-run:chat:${k}`),
        kind: 'chat',
        channelId: cid,
        itemId: msgIds[0],
        state: plan ? 'waiting_human' : 'done',
        chainId: uid(`ai-run:chat:${k}`),
        chainDepth: 0,
        questionCommentIds: [],
        inputTokens: 700,
        outputTokens: 120,
        cost: 0.004,
        startedAt: at0,
        finishedAt: plan ? null : new Date(Date.parse(at0) + 12_000).toISOString(),
        pending: plan ? { ...plan, parentId: null } : null,
        createdAt: at0,
        updatedAt: at0,
      },
    ]);
  };
  await botChat(
    'personal',
    ['demo'],
    [
      ['demo', 'What is still open on the beta plan?'],
      [
        'ai',
        'Two tasks are open:\n\n1. **Forum import** — in progress\n2. **Launch checklist** — not started\n\nThe rest of the beta plan is done.',
      ],
    ],
  );
  await botChat(
    'group',
    ['demo', 'maya'],
    [
      ['maya', '@ai remove the duplicate link between the two forum tasks'],
      [
        'ai',
        'I am going to delete the link.\n\n**Plan, needs confirmation:**\n- unlink_tasks\n\nReply «да» to run it, anything else cancels.',
      ],
    ],
    { calls: [{ name: 'unlink_tasks', args: { id: uid('link:forum-duplicate') } }] },
  );

  await ins(aiSettings, [{ id: 1, enabled: true }]);
  await ins(aiProjectLimits, [
    // PLNRAPP-408: the autopilot — the AI runs its subtasks itself (RDM-3 → RDM-13), at most 20 new tasks a day
    {
      projectId: pid('RDM'),
      dailyTokens: 200_000,
      dailyCost: 5,
      autopilot: true,
      dailyTasks: 20,
      updatedAt: at(-5),
    },
  ]);

  // PLNRAPP-500: the engines monitor of the section «Автопилот» — passes of the task control (cron, CI, a manual
  // run of the admin) and of the harness processing, with their steps in the live log
  const engineRun = (
    key: string,
    o: {
      engine: 'tasks' | 'harness';
      job: string;
      trigger: 'cron' | 'event' | 'manual';
      hours: number;
      secs: number;
      processed: number;
      projectId?: string | null;
      state?: string;
      error?: string | null;
      userId?: string | null;
    },
  ) => ({
    id: uid(`engine-run:${key}`),
    engine: o.engine,
    job: o.job,
    projectId: o.projectId ?? null,
    trigger: o.trigger,
    userId: o.userId ?? null,
    state: o.state ?? 'done',
    processed: o.processed,
    error: o.error ?? null,
    startedAt: at(0, o.hours),
    finishedAt: at(0, o.hours + o.secs / 3600),
    updatedAt: at(0, o.hours + o.secs / 3600),
  });
  await ins(aiEngineRuns, [
    engineRun('restart', {
      engine: 'tasks',
      job: 'reap',
      trigger: 'cron',
      hours: -3,
      secs: 1,
      processed: 1,
    }),
    engineRun('reconcile', {
      engine: 'tasks',
      job: 'reconcile',
      trigger: 'cron',
      hours: -2,
      secs: 2,
      processed: 3,
    }),
    engineRun('manual', {
      engine: 'tasks',
      job: 'manual',
      trigger: 'manual',
      hours: -1,
      secs: 3,
      processed: 1,
      projectId: pid('RDM'),
      userId: uid_.maya,
    }),
    engineRun('retro', {
      engine: 'harness',
      job: 'retro',
      trigger: 'cron',
      hours: -0.5,
      secs: 40,
      processed: 3,
      projectId: pid('RDM'),
    }),
    // PLNRAPP-593: a manual pass over the whole pack — the instructions are in order, nothing to change
    engineRun('optimize', {
      engine: 'harness',
      job: 'optimize',
      trigger: 'manual',
      hours: -6,
      secs: 35,
      processed: 0,
      projectId: pid('RDM'),
      userId: uid_.maya,
    }),
    engineRun('retro-failed', {
      engine: 'harness',
      job: 'retro_tick',
      trigger: 'cron',
      hours: -28,
      secs: 1,
      processed: 0,
      state: 'failed',
      error: 'connection terminated unexpectedly',
      // PLNRAPP-567: the project view shows only the project's passes — the failed one is RDM's
      projectId: pid('RDM'),
    }),
  ]);
  const engineEvent = (
    run: string,
    i: number,
    engine: 'tasks' | 'harness',
    hours: number,
    text: string,
    o: { level?: string; taskId?: string; projectId?: string } = {},
  ) => ({
    id: uid(`engine-event:${run}:${i}`),
    runId: uid(`engine-run:${run}`),
    engine,
    projectId: o.projectId ?? (o.taskId ? pid('RDM') : null),
    taskId: o.taskId ?? null,
    level: o.level ?? 'info',
    text,
    at: at(0, hours),
  });
  await ins(aiEngineEvents, [
    engineEvent('retro-failed', 0, 'harness', -28, 'ошибка: connection terminated unexpectedly', {
      level: 'error',
      projectId: pid('RDM'),
    }),
    engineEvent('optimize', 0, 'harness', -6, 'оптимизация инструкций пакета, запрос к ИИ', {
      projectId: pid('RDM'),
    }),
    engineEvent('optimize', 1, 'harness', -5.99, 'оптимизация: предложений 0', {
      projectId: pid('RDM'),
    }),
    engineEvent('retro', 0, 'harness', -0.5, 'подзадач к обработке: 3, запрос к ИИ', {
      projectId: pid('RDM'),
    }),
    engineEvent(
      'retro',
      1,
      'harness',
      -3.99,
      'предложение: «Проверять ссылки на макеты в описании»',
      {
        level: 'action',
        projectId: pid('RDM'),
      },
    ),
    engineEvent(
      'restart',
      0,
      'tasks',
      -3,
      `перезапуск: RDM-13 — Агент остановлен: нет сигнала heartbeat, результат не получен. Новая попытка.`,
      {
        level: 'action',
        taskId: tid('RDM', 13),
      },
    ),
    engineEvent(
      'reconcile',
      0,
      'tasks',
      -2,
      'сверка: RDM-3 — задача стоит в статусе действия, ИИ запущен (попытка 1)',
      {
        level: 'action',
        taskId: tid('RDM', 3),
      },
    ),
    engineEvent(
      'reconcile',
      1,
      'tasks',
      -1.999,
      'CI: RDM-13 — ИИ запущен по конвейеру MR (прогон: running)',
      {
        level: 'action',
        taskId: tid('RDM', 13),
      },
    ),
    engineEvent(
      'reconcile',
      2,
      'tasks',
      -1.998,
      'сверка: RDM-8 — прогон вернул вердикт «вопрос», но вопрос в задаче не опубликован (не применено: статус не найден) — попытки исчерпаны (3 из 3), прогон остановлен',
      {
        level: 'error',
        taskId: tid('RDM', 7),
      },
    ),
    engineEvent('manual', 0, 'tasks', -1, 'ручной запуск: поиск упавших прогонов', {
      projectId: pid('RDM'),
    }),
    engineEvent('manual', 1, 'tasks', -0.9995, 'ручной запуск: сверка задач и CI', {
      projectId: pid('RDM'),
    }),
    engineEvent(
      'manual',
      2,
      'tasks',
      -0.999,
      'сверка: RDM-3 — повтор упавшего запуска, ИИ запущен (попытка 2)',
      {
        level: 'action',
        taskId: tid('RDM', 3),
      },
    ),
    engineEvent(
      'manual',
      3,
      'tasks',
      -0.9985,
      'сторож: RDM-6 стоит в «В работе» 3 ч без прогона ИИ',
      {
        level: 'error',
        taskId: tid('RDM', 6),
      },
    ),
    engineEvent('manual', 4, 'tasks', -0.998, 'сторож: RDM-6 — затык передан ИИ на разбор', {
      level: 'action',
      taskId: tid('RDM', 6),
    }),
    // PLNRAPP-774: the decision of «Разбор затыка» — at the next pass
    engineEvent(
      'manual',
      5,
      'tasks',
      -0.997,
      'сторож: RDM-6 — решение разбора затыка: вопрос человеку',
      { level: 'action', taskId: tid('RDM', 6) },
    ),
  ]);

  await ins(aiEmailBatches, [
    {
      id: uid('ai-email-batch:mails'),
      runId: uid('ai-run:mails'),
      taskId: tid('RDM', 1),
      projectId: pid('RDM'),
      commentId: uid('comment:ai:mails'),
      state: 'pending',
      emails: [
        {
          to: 'interviewees@example.com',
          subject: 'Thank you for the interview',
          body: 'Thank you for your time. The summary of the notes is attached to the shared doc.',
          state: 'queued',
        },
      ],
      createdAt: at(-1, 11),
      updatedAt: at(-1, 11),
    },
  ]);

  // templates: a bug report task and a launch project
  const tTask = (title: string, priority: number, checklist: string[] = []) => ({
    title,
    description: null,
    priority,
    dueInDays: null,
    startInDays: null,
    fields: [],
    labels: [],
    assigneeIds: [],
    checklist,
  });
  await ins(templatesTemplates, [
    {
      id: uid('template:bug'),
      spaceId: spaceIds[1],
      kind: 'task',
      name: 'Bug report',
      description: 'Steps, expected and actual result',
      data: {
        ...tTask('Bug: ', 3, [
          'Steps to reproduce',
          'Expected result',
          'Actual result',
          'Add a test',
        ]),
        labels: ['bug'],
        subtasks: [],
      },
      createdBy: uid_.liam,
      createdAt: at(-40),
      updatedAt: at(-40),
    },
    {
      id: uid('template:launch'),
      spaceId: spaceIds[2],
      kind: 'project',
      name: 'Product launch',
      description: 'Four-week launch plan',
      data: {
        project: { description: null, color: '#ec4899', icon: '🚀' },
        statuses: STATUSES.map(([name, category, color]) => ({ name, category, color })),
        labels: LABELS.map(([name, color]) => ({ name, color })),
        fields: [],
        tasks: [
          { ...tTask('Landing page', 3), dueInDays: 14, status: 'Todo', subtasks: [] },
          { ...tTask('Press kit', 2), dueInDays: 21, status: 'Todo', subtasks: [] },
          {
            ...tTask('Launch day', 4, ['Post on Product Hunt', 'Send newsletter', 'Team on chat']),
            dueInDays: 28,
            status: 'Backlog',
            subtasks: [],
          },
        ],
      },
      createdBy: uid_.emma,
      createdAt: at(-40),
      updatedAt: at(-40),
    },
  ]);

  // public form: customers report problems into Help Center
  await ins(formsForms, [
    {
      id: uid('form:sup'),
      spaceId: spaceIds[4],
      projectId: pid('SUP'),
      slug: 'brightwavehelp01',
      title: 'Report a problem',
      description: 'Tell us what went wrong, we answer within 4 working hours.',
      fields: [
        { key: 'title', label: 'What happened?', required: true },
        { key: 'description', label: 'Details', required: false },
        { key: 'email', label: 'Your email', required: true },
        { key: `field:${fieldId('SUP', 'Customer')}`, label: 'Company', required: false },
      ],
      statusId: statusId('SUP', 0),
      enabled: true,
      createdBy: uid_.omar,
      createdAt: at(-30),
      updatedAt: at(-30),
    },
    {
      id: uid('form:sup-reply'),
      spaceId: spaceIds[4],
      projectId: pid('SUP'),
      slug: 'brightwavereply1',
      title: 'Follow-up questions',
      description: 'Answer our questions: the reply is added to your request as a comment.',
      fields: [
        { key: 'title', label: 'Your answer', required: true },
        { key: 'email', label: 'Your email', required: true },
      ],
      statusId: statusId('SUP', 0),
      enabled: true,
      createdBy: uid_.omar,
      createdAt: at(-3),
      updatedAt: at(-3),
    },
  ]);
  // personal link of that form, bound to one request: /f/brightwavereply1?t=demo-personal-link-token
  await ins(formsLinks, [
    {
      id: uid('form-link:sup'),
      formId: uid('form:sup-reply'),
      taskId: tid('SUP', 0),
      tokenHash: createHash('sha256').update('demo-personal-link-token').digest('hex'),
      expiresAt: at(30),
      singleUse: true,
      usedAt: null,
      createdBy: uid_.omar,
      createdAt: at(-3),
    },
  ]);

  // workload: weekly capacity in Engineering
  await ins(
    workloadCapacities,
    (['liam', 'demo', 'noah', 'omar', 'ava', 'jack'] as const).map((u, k) => ({
      id: uid(`capacity:${u}`),
      spaceId: spaceIds[1],
      userId: uid_[u],
      hoursPerWeek: [40, 32, 40, 40, 24, 40][k],
      updatedBy: uid_.liam,
      updatedAt: at(-30),
    })),
  );

  // PLNRAPP-936: «My day» → «Plan my day» for demo: working hours, a default estimate, one estimated task
  // and one pinned to 14:00 today (start date + time); no calendar — the demo makes no outgoing requests
  await ins(s.dayPlanPrefs, [
    {
      userId: uid_.demo!,
      workStart: '09:00',
      workEnd: '18:00',
      defaultMinutes: 45,
      updatedAt: at(-7),
    },
  ]);
  await ins(timeEstimates, [
    {
      id: uid('est:RDM:2'),
      spaceId: spaceIds[PROJECTS[pkIdx('RDM')]!.space],
      taskId: tid('RDM', 2),
      minutes: 90,
      updatedBy: uid_.demo,
      updatedAt: at(-1),
    },
  ]);
  await tx
    .update(s.tasks)
    .set({ startDate: day(0), startTime: '14:00' })
    .where(eq(s.tasks.id, tid('RDM', 5)));
  // PLNRAPP-935: risk radar of Roadmap — a lower «no movement» threshold and any blocker counts, so the demo's
  // «My day» shows several kinds of signals (overdue, no movement, blocks others); the other projects — defaults
  await ins(radarSettings, [
    {
      projectId: pid('RDM'),
      config: { staleDays: 3, blockingMin: 1 },
      updatedBy: uid_.maya!,
      updatedAt: at(-10),
    },
  ]);

  // PLNRAPP-576: comments are inserted past ServerTx — the tasks counters of assigned comments from them
  await tx.execute(recountAssignedComments);
}

async function main() {
  const reset = process.argv.includes('--reset');
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set');
  const db = createDb(url);
  try {
    await migrate(db);
    await (reset ? resetDemo(db) : seedDemo(db));
  } finally {
    await db.$client.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
