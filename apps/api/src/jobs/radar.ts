import { sql } from 'drizzle-orm';
import { radarFeed } from '@planar/module-radar/api';
import { KIND_TITLE, SIGNAL_KINDS } from '@planar/module-radar/shared';
import { uuidv7 } from '@planar/shared';
import type { Db } from '../db/index.js';
import { ServerTx } from '../sync/server-tx.js';

export const RADAR_QUEUE = 'core.radar.digest';
// every quarter of an hour: zones with :30/:45 offsets reach 9:00 off the UTC hour (as jobs/due.ts)
export const RADAR_CRON = '*/15 * * * *';

/** Notification text (≤ 140, notifications.body): the total and the counts by kind. */
export function radarBody(counts: Partial<Record<string, number>>): string {
  const total = Object.values(counts).reduce<number>((a, b) => a + (b ?? 0), 0);
  const parts = SIGNAL_KINDS.filter((k) => counts[k]).map(
    (k) => `${KIND_TITLE[k].toLowerCase()} ${counts[k]}`,
  );
  const s = `Радар рисков: ${total} — ${parts.join(', ')}`;
  return s.length > 140 ? `${s.slice(0, 139)}…` : s;
}

/**
 * PLNRAPP-935: at 9:xx in the profile's zone (unknown — UTC) — once a day a «risk_radar» notification with the
 * user's feed (projects with the radar module they can see, settings notify on, without their dismissed signals).
 * No signals — no notification. E-mail goes by the email module (notify setting), push — by the returned ids.
 */
export async function radarDigest(
  db: Db,
  systemUserId: string,
  now = new Date(),
): Promise<string[]> {
  const at = now.toISOString();
  const { rows } = await db.execute<{ id: string; day: string }>(sql`
    select u.id, (${at}::timestamptz at time zone coalesce(z.name, 'UTC'))::date::text as day
    from users u left join pg_timezone_names z on z.name = u.timezone
    where u.deactivated_at is null and not u.bot
      and extract(hour from ${at}::timestamptz at time zone coalesce(z.name, 'UTC')) = 9
      and exists (select 1 from projects p where 'radar' = any(p.modules) and p.archived_at is null
        and project_role(u.id, p.id) is not null)
      and not exists (select 1 from radar_digests d where d.scope = 'user:' || u.id and d.day =
        (${at}::timestamptz at time zone coalesce(z.name, 'UTC'))::date::text)
  `);
  const ids: string[] = [];
  for (const u of rows) {
    const feed = await radarFeed(db, u.id, { now });
    const projects = feed.projects.filter((p) => p.notify && p.signals.length);
    if (!projects.length) continue;
    const counts: Record<string, number> = {};
    for (const s of projects.flatMap((p) => p.signals)) counts[s.kind] = (counts[s.kind] ?? 0) + 1;
    const id = await db.transaction(async (q) => {
      const mark = await q.execute(sql`insert into radar_digests (scope, day)
        values (${`user:${u.id}`}, ${u.day}) on conflict do nothing returning 1`);
      if (!mark.rows.length) return null;
      const tx = ServerTx.asSystem(q, { userId: systemUserId });
      const nid = uuidv7();
      await tx.put('notifications', {
        id: nid,
        userId: u.id,
        // a digest over several spaces: workspace level of the inbox
        spaceId: null,
        kind: 'risk_radar',
        taskId: null,
        url: '/my',
        body: radarBody(counts),
        commentId: null,
        changes: null,
        actorId: systemUserId,
        readAt: null,
        createdAt: at,
      });
      await tx.finish();
      return nid;
    });
    if (id) ids.push(id);
  }
  return ids;
}
