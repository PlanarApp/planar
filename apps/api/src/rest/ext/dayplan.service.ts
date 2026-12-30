import http from 'node:http';
import https from 'node:https';
import { eq, sql } from 'drizzle-orm';
import { BlockedAddress, isDemo, pinnedLookup, safeAddress } from '@planar/server-kit';
import { HttpError } from '../../auth/errors.js';
import { dayPlanPrefs, users } from '../../db/schema.js';
import { hiddenProjectIds } from '../../sync/project-access.js';
import { busyFromIcs, wall, zoneOr, type Busy } from './dayplan.ics.js';
import { layoutDay, toHhmm, toMin } from './dayplan.layout.js';
import { mySpaces } from './views.service.js';
import type { ExtDeps } from './types.js';

// PLNRAPP-936: day plan of the current user — tasks of «My day» laid out in the free working time

export const PREF_DEFAULTS = { workStart: '09:00', workEnd: '18:00', defaultMinutes: 60 };

async function prefsRow(d: ExtDeps, userId: string) {
  const [r] = await d.db.select().from(dayPlanPrefs).where(eq(dayPlanPrefs.userId, userId));
  return r;
}

/** the ICS link is a secret (a private calendar address): only whether it is set and its host go out */
const calendarOf = (url: string | null | undefined) => ({
  connected: !!url,
  host: url ? new URL(url).hostname : null,
});

export async function getPrefs(d: ExtDeps, userId: string) {
  const r = await prefsRow(d, userId);
  return {
    workStart: r?.workStart ?? PREF_DEFAULTS.workStart,
    workEnd: r?.workEnd ?? PREF_DEFAULTS.workEnd,
    defaultMinutes: r?.defaultMinutes ?? PREF_DEFAULTS.defaultMinutes,
    calendar: calendarOf(r?.icsUrl),
  };
}

/** webcal:// is how calendars hand out subscriptions — the same address over https */
export function normIcsUrl(v: string): string {
  const bad = () =>
    new HttpError(400, 'invalid_request', 'icsUrl: нужна ссылка http(s) или webcal');
  let u: URL;
  try {
    u = new URL(v.trim().replace(/^webcals?:\/\//i, 'https://'));
  } catch {
    throw bad();
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw bad();
  if (u.username || u.password) throw bad();
  return u.toString();
}

export async function setPrefs(
  d: ExtDeps,
  userId: string,
  p: { workStart?: string; workEnd?: string; defaultMinutes?: number; icsUrl?: string | null },
) {
  const r = await prefsRow(d, userId);
  const next = {
    workStart: p.workStart ?? r?.workStart ?? PREF_DEFAULTS.workStart,
    workEnd: p.workEnd ?? r?.workEnd ?? PREF_DEFAULTS.workEnd,
    defaultMinutes: p.defaultMinutes ?? r?.defaultMinutes ?? PREF_DEFAULTS.defaultMinutes,
    icsUrl: p.icsUrl === undefined ? (r?.icsUrl ?? null) : p.icsUrl ? normIcsUrl(p.icsUrl) : null,
  };
  if (toMin(next.workStart) >= toMin(next.workEnd))
    throw new HttpError(400, 'invalid_request', 'workStart должен быть раньше workEnd');
  await d.db
    .insert(dayPlanPrefs)
    .values({ userId, ...next, updatedAt: sql`now()` as never })
    .onConflictDoUpdate({
      target: dayPlanPrefs.userId,
      set: { ...next, updatedAt: sql`now()` as never },
    });
  if (r?.icsUrl && r.icsUrl !== next.icsUrl) icsCache.delete(r.icsUrl);
  return getPrefs(d, userId);
}

// ICS: fetched over the SSRF-checked client of webhooks, cached for a while — the plan is rebuilt often
const ICS_TTL = 5 * 60_000;
const ICS_MAX = 2 * 1024 * 1024;
const icsCache = new Map<string, { at: number; text: string }>();

function get(url: string, timeoutMs: number, hops = 3): Promise<string> {
  return (async () => {
    const u = new URL(url);
    const { address, family } = await safeAddress(u.hostname);
    return new Promise<string>((resolve, reject) => {
      const mod = u.protocol === 'https:' ? https : http;
      const req = mod.request(
        {
          host: u.hostname.replace(/^\[|\]$/g, ''),
          port: u.port || undefined,
          path: u.pathname + u.search,
          method: 'GET',
          headers: { accept: 'text/calendar, */*' },
          agent: false,
          timeout: timeoutMs,
          lookup: pinnedLookup({ address, family }) as never,
        },
        (res) => {
          const st = res.statusCode ?? 0;
          if (st >= 300 && st < 400 && res.headers.location && hops > 0) {
            res.destroy();
            // every hop is checked again by safeAddress
            return get(new URL(res.headers.location, u).toString(), timeoutMs, hops - 1).then(
              resolve,
              reject,
            );
          }
          if (st !== 200) {
            res.destroy();
            return reject(new Error(`http_${st}`));
          }
          const chunks: Buffer[] = [];
          let size = 0;
          res.on('data', (c: Buffer) => {
            size += c.length;
            if (size > ICS_MAX) {
              res.destroy();
              reject(new Error('too_large'));
            } else chunks.push(c);
          });
          res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
          res.on('error', reject);
          res.on('close', () => !res.complete && reject(new Error('aborted')));
        },
      );
      req.on('timeout', () => req.destroy(new Error('timeout')));
      // the whole answer, not only an idle socket: a slow trickle must not hold the plan
      const total = setTimeout(() => req.destroy(new Error('timeout')), timeoutMs);
      req.on('close', () => clearTimeout(total));
      req.on('error', reject);
      req.end();
    });
  })();
}

/** busy time of the day from the subscription; an error does not break the plan — it is reported */
async function busyOf(url: string, date: string, zone: string) {
  if (isDemo()) return { busy: [] as Busy[], error: 'demo' }; // demo: no outgoing requests
  try {
    let c = icsCache.get(url);
    if (!c || Date.now() - c.at > ICS_TTL) {
      c = {
        at: Date.now(),
        text: await get(url, Number(process.env.DAYPLAN_ICS_TIMEOUT_MS) || 5000),
      };
      if (icsCache.size > 500) icsCache.delete(icsCache.keys().next().value!);
      icsCache.set(url, c);
    }
    return { busy: busyFromIcs(c.text, date, zone), error: null };
  } catch (e) {
    return {
      busy: [] as Busy[],
      error: e instanceof BlockedAddress ? 'blocked_address' : 'fetch_failed',
    };
  }
}

const pgArr = (ids: string[]) => `{${ids.join(',')}}`;

export async function planDay(d: ExtDeps, userId: string, date?: string) {
  const [u] = await d.db.select({ tz: users.timezone }).from(users).where(eq(users.id, userId));
  const zone = zoneOr(u?.tz, 'UTC');
  const now = Date.now();
  const w = wall(now, zone);
  const today = `${w.y}-${String(w.m).padStart(2, '0')}-${String(w.d).padStart(2, '0')}`;
  const day = date ?? today;
  const r = await prefsRow(d, userId);
  const prefs = {
    workStart: r?.workStart ?? PREF_DEFAULTS.workStart,
    workEnd: r?.workEnd ?? PREF_DEFAULTS.workEnd,
    defaultMinutes: r?.defaultMinutes ?? PREF_DEFAULTS.defaultMinutes,
  };
  const spaces = await mySpaces(d, userId);
  const hidden = await hiddenProjectIds(d.db, userId);
  // «My day» of the date: due on it (today — overdue too) or pinned to it by a start time; unfinished only
  const rows = spaces.length
    ? ((
        await d.db.execute(sql`select t.id, p.key || '-' || t.number as key, t.title, t.priority,
            t.due_date::text as "dueDate", t.due_time::text as "dueTime",
            case when t.start_date = ${day}::date then t.start_time::text end as "startTime",
            e.minutes
          from tasks t
          join task_assignees a on a.task_id = t.id and a.user_id = ${userId}::uuid
          join projects p on p.id = t.project_id
          join statuses s on s.id = t.status_id and s.category not in ('done', 'cancelled')
          left join time_estimates e on e.task_id = t.id
          where t.archived_at is null and t.space_id = any(${pgArr(spaces)}::uuid[])
            and not (t.project_id = any(${pgArr(hidden)}::uuid[]))
            and (${day === today ? sql`t.due_date <= ${day}::date` : sql`t.due_date = ${day}::date`}
              or (t.start_date = ${day}::date and t.start_time is not null))
          order by t.rank, t.id`)
      ).rows as {
        id: string;
        key: string;
        title: string;
        priority: number;
        dueDate: string | null;
        dueTime: string | null;
        startTime: string | null;
        minutes: number | null;
      }[])
    : [];
  const cap = spaces.length
    ? ((
        await d.db.execute(sql`select min(hours_per_week)::int as h from workload_capacities
          where user_id = ${userId}::uuid and space_id = any(${pgArr(spaces)}::uuid[])`)
      ).rows[0] as { h: number | null } | undefined)
    : undefined;
  const capacity = cap?.h == null ? null : Math.round((cap.h * 60) / 5);
  const cal = r?.icsUrl ? await busyOf(r.icsUrl, day, zone) : { busy: [] as Busy[], error: null };
  const from = day === today ? Math.ceil((w.hh * 60 + w.mi) / 5) * 5 : 0;
  const out = layoutDay({
    workStart: toMin(prefs.workStart),
    workEnd: toMin(prefs.workEnd),
    from: day < today ? 1440 : from,
    busy: cal.busy,
    defaultMinutes: prefs.defaultMinutes,
    capacity,
    tasks: rows.map((t) => ({
      id: t.id,
      priority: t.priority,
      overdue: !!t.dueDate && t.dueDate < day,
      dueTime: t.dueTime?.slice(0, 5) ?? null,
      minutes: t.minutes,
      pinned: t.startTime ? toMin(t.startTime) : null,
    })),
  });
  const byId = new Map(rows.map((t) => [t.id, t]));
  const info = (id: string) => {
    const t = byId.get(id)!;
    return { taskId: id, key: t.key, title: t.title, priority: t.priority, dueDate: t.dueDate };
  };
  return {
    date: day,
    timezone: zone,
    ...prefs,
    from: toHhmm(Math.max(toMin(prefs.workStart), day === today ? from : 0)),
    capacityMinutes: capacity,
    plannedMinutes: out.plannedMinutes,
    freeMinutes: out.freeMinutes,
    calendar: { ...calendarOf(r?.icsUrl), error: cal.error },
    busy: cal.busy.map((b) => ({ start: toHhmm(b.start), end: toHhmm(b.end), title: b.title })),
    blocks: out.blocks.map((b) => ({
      ...info(b.taskId),
      start: toHhmm(b.start),
      end: toHhmm(b.end),
      minutes: b.end - b.start,
      estimated: b.estimated,
      pinned: b.pinned,
    })),
    overflow: out.overflow.map((o) => ({
      ...info(o.taskId),
      minutes: o.minutes,
      estimated: o.estimated,
      reason: o.reason,
    })),
  };
}
