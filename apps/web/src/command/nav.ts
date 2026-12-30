// PLNRAPP-937: navigation phrases of the palette — spoken or typed, without AI: «открой PLNRAPP-123»,
// «открой задачу 12» (the current project's key), «мой день», «что у меня просрочено», «мои задачи», …
export type NavTarget =
  { kind: 'task'; ref: string } | { kind: 'work'; w: 'day' | 'assigned' | 'activity' | 'mentions' };

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[.,!?;:«»"]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const OPEN = String.raw`(?:открой|открыть|открою|перейди(?:\s+к|\s+в|\s+на)?|покажи|show|open|go\s+to)`;
const TASK = String.raw`(?:задач[уаи]|task|issue)`;
// a key spoken or typed: «PLNRAPP-123», «plnrapp 123»; the number may be glued (Web Speech writes «PLNRAPP123»)
const KEY_RE = new RegExp(
  String.raw`^${OPEN}\s+(?:${TASK}\s+)?([a-z][a-z0-9]{0,9})[\s-]*(\d{1,7})$`,
);
const NUM_RE = new RegExp(
  String.raw`^${OPEN}\s+${TASK}\s+(?:номер\s+|№\s*|number\s+|#\s*)?(\d{1,7})$`,
);

const WORK: [RegExp, NavTarget][] = [
  [/просроч|overdue/, { kind: 'work', w: 'day' }],
  [/мой день|my day|на сегодня|today/, { kind: 'work', w: 'day' }],
  [/упоминани|mentions/, { kind: 'work', w: 'mentions' }],
  [/входящ|уведомлени|inbox|notifications/, { kind: 'work', w: 'activity' }],
  [/мои задачи|назначенн|my tasks|assigned to me/, { kind: 'work', w: 'assigned' }],
];
// a work phrase needs a verb or a question, so a typed search («мой день рождения») is not taken for it
const WORK_LEAD =
  /^(?:открой|открыть|покажи|перейди|что|какие|где|show|open|go to|what|which)(?:\s|$)|^(?:мой день|my day|входящие|inbox)$/;

/** The phrase → where to go; null — not a navigation phrase (an AI command or a search). */
export function navTarget(text: string, projectKey?: string | null): NavTarget | null {
  const s = norm(text);
  if (!s) return null;
  const num = NUM_RE.exec(s);
  if (num) return projectKey ? { kind: 'task', ref: `${projectKey}-${num[1]}` } : null;
  const key = KEY_RE.exec(s);
  if (key && !/^(задач|task|issue)/.test(key[1]))
    return { kind: 'task', ref: `${key[1].toUpperCase()}-${key[2]}` };
  if (!WORK_LEAD.test(s)) return null;
  return WORK.find(([re]) => re.test(s))?.[1] ?? null;
}

export const navPath = (t: NavTarget) =>
  t.kind === 'task' ? `/t/${t.ref}` : { path: '/w/work', query: { w: t.w } };
