import { createHmac, timingSafeEqual } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import nodemailer from 'nodemailer';
import { decrypt, isDemo, secretKey, type Db, type JobDef } from '@planar/server-kit';
import { emailConfig as C } from './schema.js';

const log = new Logger('email');
const MIN = 60_000;
const HOUR = 3_600_000;

export type Kind = 'notify' | 'digest';
export interface SmtpCfg {
  host: string;
  port: number;
  secure: boolean;
  username: string | null;
  password: string | null;
  from: string;
}
export interface Mail {
  to: string;
  subject: string;
  text: string;
  html: string;
  /** without it — no List-Unsubscribe header (a one-off mail, not a subscription) */
  unsub?: string;
}
export type Send = (cfg: SmtpCfg, m: Mail) => Promise<void>;

export const publicUrl = () =>
  (process.env.PUBLIC_URL ?? 'http://localhost:5173').replace(/\/+$/, '');

// --- unsubscribe token: <userId>.<kind>.<sig> ---
const sig = (key: Buffer, userId: string, kind: Kind) =>
  createHmac('sha256', key).update(`email-unsub:v1:${userId}:${kind}`).digest('base64url');
export const unsubToken = (key: Buffer, userId: string, kind: Kind) =>
  `${userId}.${kind}.${sig(key, userId, kind)}`;
export function parseUnsub(key: Buffer, t: unknown): { userId: string; kind: Kind } | null {
  const [userId, kind, s, extra] = typeof t === 'string' ? t.split('.') : [];
  if (extra !== undefined || !userId || (kind !== 'notify' && kind !== 'digest') || !s) return null;
  const a = Buffer.from(s);
  const b = Buffer.from(sig(key, userId, kind));
  return a.length === b.length && timingSafeEqual(a, b) ? { userId, kind } : null;
}

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Config with the decrypted password; no settings or key (no emails) → null. */
export async function loadCfg(q: Pick<Db, 'select'>): Promise<SmtpCfg | null> {
  const [r] = await q.select().from(C);
  const key = secretKey();
  if (!r || !r.host || !r.fromAddress || !key || isDemo()) return null; // demo: no email
  return {
    host: r.host,
    port: r.port,
    secure: r.secure,
    username: r.username,
    password: r.passwordEnc ? decrypt(r.passwordEnc, key) : null,
    from: r.fromAddress,
  };
}

export const send: Send = async (cfg, m) => {
  const t = nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    auth: cfg.username ? { user: cfg.username, pass: cfg.password ?? '' } : undefined,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
  try {
    await t.sendMail({
      from: cfg.from,
      to: m.to,
      subject: m.subject,
      text: m.text,
      html: m.html,
      headers: m.unsub
        ? {
            'List-Unsubscribe': `<${m.unsub}>`,
            'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
          }
        : undefined,
    });
  } finally {
    t.close();
  }
};

/** SMTP error text without the password and with a length limit. */
export const safeErr = (e: unknown, cfg?: SmtpCfg | null) => {
  let s = (e instanceof Error ? e.message : String(e)).slice(0, 500);
  if (cfg?.password) s = s.split(cfg.password).join('***');
  return s;
};

const KINDS = ['assigned', 'mentioned', 'chat_mention', 'risk_radar'];
const SUBJECT: Record<string, string> = {
  assigned: 'Вас назначили исполнителем',
  mentioned: 'Вас упомянули',
  chat_mention: 'Вас упомянули в чате',
  risk_radar: 'Радар рисков',
};
type Row = Record<string, unknown>;
const rowsOf = async (db: Pick<Db, 'execute'>, q: ReturnType<typeof sql>) =>
  (await db.execute(q)).rows as Row[];

/** Link: a job — /t/<KEY>-<n>, otherwise notifications.url (path only, as in Web Push). */
function link(n: Row): string {
  const path = n.key && n.number ? `/t/${n.key}-${n.number}` : String(n.url ?? '');
  return publicUrl() + (path.startsWith('/') && !path.startsWith('//') ? path : '');
}

const wrap = (body: string, unsub: string, what: string) =>
  `<div style="font-family:sans-serif;font-size:14px;color:#222">${body}` +
  `<p style="color:#888;font-size:12px;margin-top:24px">Вы получили это письмо, потому что включили ${what} в Planar. ` +
  `<a href="${esc(unsub)}">Отписаться</a></p></div>`;

/**
 * A message row that is not retried: sent or skipped, or an attempt younger than 10 minutes. A failed attempt
 * (SMTP down) or a 'sending' left by a crashed process is taken again — notifications within their 24 h window,
 * a digest within its day.
 */
const done = (t: string, now: Date) =>
  sql`(${sql.raw(t)}.status in ('sent', 'skipped') or ${sql.raw(t)}.created_at > ${new Date(+now - 10 * MIN).toISOString()}::timestamptz)`;

/** Cron email.notify: now — 'now' (substituted in tests). Returns the number of messages sent. */
export async function notifyTick(db: Db, now: Date, snd: Send = send): Promise<number> {
  const cfg = await loadCfg(db);
  const key = secretKey();
  if (!cfg || !key) return 0;
  const cand = await rowsOf(
    db,
    sql`select n.id, n.user_id as "userId", n.kind, n.url, n.body, n.comment_id as "commentId", u.email, a.name as actor,
        t.title, t.number, p.key
      from notifications n
      join users u on u.id = n.user_id and u.deactivated_at is null and coalesce(u.email, '') <> ''
      join users a on a.id = n.actor_id
      left join tasks t on t.id = n.task_id
      left join projects p on p.id = t.project_id
      left join email_prefs e on e.user_id = n.user_id
      where n.kind in (${sql.join(
        KINDS.map((k) => sql`${k}`),
        sql`, `,
      )}) and n.read_at is null
        and n.created_at >= ${new Date(+now - 24 * HOUR).toISOString()}
        and n.created_at <= ${new Date(+now - 10 * MIN).toISOString()}
        and coalesce(e.notify, true)
        and not exists (select 1 from email_outbox o where o.notification_id = n.id and ${done('o', now)})
      order by n.created_at limit 200`,
  );
  let sent = 0;
  for (const n of cand) {
    const [ins] = await rowsOf(
      db,
      sql`insert into email_outbox (notification_id, user_id, status, created_at)
        values (${n.id}, ${n.userId}, 'sending', ${now.toISOString()})
        on conflict (notification_id) do update set status = 'sending', error = null, created_at = excluded.created_at
          where not ${done('email_outbox', now)}
        returning notification_id`,
    );
    if (!ins) continue;
    const [cur] = await rowsOf(db, sql`select read_at from notifications where id = ${n.id}`);
    const set = async (status: string, error: string | null = null) =>
      db.execute(
        sql`update email_outbox set status = ${status}, error = ${error}, sent_at = ${status === 'sent' ? now.toISOString() : null} where notification_id = ${n.id}`,
      );
    if (!cur || cur.read_at) {
      await set('skipped');
      continue;
    }
    const url = link(n);
    // a comment with files (PLNRAPP-372): the task title and their names
    const what =
      String(n.title ?? n.body ?? '') + (n.commentId && n.title && n.body ? `\n${n.body}` : '');
    const unsub = `${publicUrl()}/api/email/unsubscribe?t=${unsubToken(key, String(n.userId), 'notify')}`;
    const head = `${SUBJECT[String(n.kind)] ?? 'Уведомление'}: ${n.actor}`;
    try {
      await snd(cfg, {
        to: String(n.email),
        subject: `${head}${what ? ` — ${what.slice(0, 120)}` : ''}`.replace(/[\r\n]+/g, ' '),
        text: `${head}\n${what}\n${url}\n\nОтписаться: ${unsub}`,
        html: wrap(
          `<p><b>${esc(head)}</b></p><p>${esc(what)}</p><p><a href="${esc(url)}">${esc(url)}</a></p>`,
          unsub,
          'письма об уведомлениях',
        ),
        unsub,
      });
      await set('sent');
      sent++;
    } catch (e) {
      log.warn(`notify ${String(n.id)}: ${safeErr(e, cfg)}`);
      await set('failed', safeErr(e, cfg));
    }
  }
  return sent;
}

/** Today's date and hour in the zone tz (invalid zone → UTC). */
export function localDay(now: Date, tz: string): { date: string; hour: number } {
  const f = (zone: string) =>
    new Intl.DateTimeFormat('en-CA', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(now);
  let parts;
  try {
    parts = f(tz);
  } catch {
    parts = f('UTC');
  }
  const g = (t: string) => parts.find((p) => p.type === t)!.value;
  return { date: `${g('year')}-${g('month')}-${g('day')}`, hour: Number(g('hour')) };
}

/** Cron email.digest: once a day per user after 8:00 in settings.timezone. */
export async function digestTick(db: Db, now: Date, snd: Send = send): Promise<number> {
  const cfg = await loadCfg(db);
  const key = secretKey();
  if (!cfg || !key) return 0;
  const [tzRow] = await rowsOf(db, sql`select value from settings where id = 'timezone'`);
  const { date, hour } = localDay(now, typeof tzRow?.value === 'string' ? tzRow.value : 'UTC');
  if (hour < 8) return 0;
  const users = await rowsOf(
    db,
    sql`select u.id, u.email from email_prefs e
      join users u on u.id = e.user_id and u.deactivated_at is null and coalesce(u.email, '') <> ''
      where e.digest and not exists (select 1 from email_digests d where d.user_id = u.id and d.date = ${date} and ${done('d', now)})`,
  );
  let sent = 0;
  for (const u of users) {
    const [ins] = await rowsOf(
      db,
      sql`insert into email_digests (user_id, date, status, created_at)
        values (${u.id}, ${date}, 'sending', ${now.toISOString()})
        on conflict (user_id, date) do update set status = 'sending', error = null, created_at = excluded.created_at
          where not ${done('email_digests', now)}
        returning user_id`,
    );
    if (!ins) continue;
    const set = async (status: string, error: string | null = null) =>
      db.execute(
        sql`update email_digests set status = ${status}, error = ${error} where user_id = ${u.id} and date = ${date}`,
      );
    try {
      const unread = await rowsOf(
        db,
        sql`select n.kind, n.url, n.body, a.name as actor, t.title, t.number, p.key
          from notifications n join users a on a.id = n.actor_id
          left join tasks t on t.id = n.task_id left join projects p on p.id = t.project_id
          where n.user_id = ${u.id} and n.read_at is null and n.created_at >= ${new Date(+now - 24 * HOUR).toISOString()}
          order by n.created_at desc limit 50`,
      );
      const due = await rowsOf(
        db,
        sql`select t.title, t.number, t.due_date::text as due, p.key
          from tasks t join projects p on p.id = t.project_id and p.archived_at is null
          join task_assignees ta on ta.task_id = t.id and ta.user_id = ${u.id}
          join statuses s on s.id = t.status_id and s.category not in ('done', 'cancelled')
          where t.due_date <= ${date}::date and t.archived_at is null
            and project_role(${u.id}::uuid, t.project_id) is not null
          order by t.due_date, p.key, t.number limit 100`,
      );
      if (!unread.length && !due.length) {
        await set('skipped');
        continue;
      }
      const unsub = `${publicUrl()}/api/email/unsubscribe?t=${unsubToken(key, String(u.id), 'digest')}`;
      const taskLine = (r: Row) => `${r.key}-${r.number} ${r.title}`;
      const lines = [
        ...(unread.length
          ? [
              'Непрочитанные уведомления:',
              ...unread.map(
                (n) =>
                  `• ${SUBJECT[String(n.kind)] ?? 'Уведомление'}: ${n.actor} — ${n.title ?? n.body ?? ''}`,
              ),
            ]
          : []),
        ...(due.length
          ? [
              '',
              'Задачи со сроком на сегодня или раньше:',
              ...due.map((r) => `• ${taskLine(r)} (${r.due})`),
            ]
          : []),
      ];
      const li = (s: string, href?: string) =>
        `<li>${href ? `<a href="${esc(href)}">${esc(s)}</a>` : esc(s)}</li>`;
      const html =
        (unread.length
          ? `<p><b>Непрочитанные уведомления</b></p><ul>${unread.map((n) => li(`${SUBJECT[String(n.kind)] ?? 'Уведомление'}: ${n.actor} — ${n.title ?? n.body ?? ''}`, link(n))).join('')}</ul>`
          : '') +
        (due.length
          ? `<p><b>Задачи со сроком на сегодня или раньше</b></p><ul>${due.map((r) => li(`${taskLine(r)} (${r.due})`, `${publicUrl()}/t/${r.key}-${r.number}`)).join('')}</ul>`
          : '');
      await snd(cfg, {
        to: String(u.email),
        subject: `Дайджест Planar за ${date}`,
        text: `${lines.join('\n')}\n\nОтписаться: ${unsub}`,
        html: wrap(html, unsub, 'ежедневный дайджест'),
        unsub,
      });
      await set('sent');
      sent++;
    } catch (e) {
      log.warn(`digest ${String(u.id)}: ${safeErr(e, cfg)}`);
      await set('failed', safeErr(e, cfg));
    }
  }
  return sent;
}

export const jobs: JobDef[] = [
  {
    queue: 'email.notify',
    cron: '* * * * *',
    retryLimit: 0,
    handler: async (_d, api) => void (await notifyTick(api.db, new Date())),
  },
  {
    queue: 'email.digest',
    cron: '0 * * * *',
    retryLimit: 0,
    handler: async (_d, api) => void (await digestTick(api.db, new Date())),
  },
];
