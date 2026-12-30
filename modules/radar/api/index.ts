import { Logger, Module } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { JobApi, JobDef } from '@planar/server-kit';
import { uuidv7, type BackendModuleManifest } from '@planar/shared';
import { evaluate, explain, shared } from '../shared/index.js';
import { configFor, digestText, loadSnapshot, todayOf, type RadarProject } from './feed.js';

export * from './feed.js';

@Module({})
class RadarModule {}

const log = new Logger('radar');
type Row = Record<string, unknown>;

export const CHAT_QUEUE = 'radar.chat';

/**
 * The daily digest of a project into the chat channel of its settings: at 9:xx in the time zone of the admin who
 * saved the settings, on their behalf (the channel checks their access), once a day. Dismissals are personal and
 * do not apply here. The personal digest (notification / e-mail) is a core job (apps/api/src/jobs/radar.ts).
 */
export async function chatDigests(api: JobApi, now = new Date()): Promise<number> {
  const at = now.toISOString();
  const list = (
    await api.db.execute(sql`select p.id, p.space_id as "spaceId", p.name, p.key, p.modules,
        p.members_mode as "membersMode", r.updated_by as "by", r.config->>'chatChannelId' as "channelId"
      from radar_settings r join projects p on p.id = r.project_id
      join users u on u.id = r.updated_by and u.deactivated_at is null
      left join pg_timezone_names z on z.name = u.timezone
      where 'radar' = any(p.modules) and p.archived_at is null
        and coalesce(r.config->>'chatChannelId', '') <> ''
        and extract(hour from ${at}::timestamptz at time zone coalesce(z.name, 'UTC')) = 9`)
  ).rows as Row[];
  let sent = 0;
  for (const r of list) {
    const p = r as unknown as RadarProject & { by: string; channelId: string };
    const today = await todayOf(api.db, p.by, now);
    const cfg = await configFor(api.db, p.id);
    if (!cfg.chatChannelId) continue;
    const signals = evaluate(await loadSnapshot(api.db, p, cfg, now, today), cfg);
    if (!signals.length) continue;
    const mark = await api.db.execute(sql`insert into radar_digests (scope, day)
      values (${`chat:${p.id}`}, ${today}) on conflict do nothing returning 1`);
    if (!mark.rows.length) continue;
    const names = new Map(
      ((await api.db.execute(sql`select id, name from users`)).rows as Row[]).map((u) => [
        u.id as string,
        u.name as string,
      ]),
    );
    const text = digestText([
      {
        id: p.id,
        name: p.name,
        key: p.key,
        canConfigure: false,
        notify: false,
        signals: signals.map((s) => ({ ...s, why: explain(s, (id) => names.get(id) ?? '?') })),
      },
    ]);
    const body = {
      type: 'doc',
      content: text
        .split('\n')
        .map((l) => ({ type: 'paragraph', content: [{ type: 'text', text: l }] })),
    };
    try {
      await api.execute(p.by, [
        {
          name: 'chat.message.send',
          args: { id: uuidv7(), channelId: cfg.chatChannelId, body, readId: uuidv7() },
        },
      ]);
      sent++;
    } catch (e) {
      // no access to the channel any more, channel deleted: the digest of the day is skipped
      log.warn(`chat digest ${p.key}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  await api.db.execute(sql`delete from radar_digests where created_at < now() - interval '7 days'`);
  return sent;
}

const jobs: JobDef<never>[] = [
  {
    queue: CHAT_QUEUE,
    cron: '*/15 * * * *',
    handler: async (_: unknown, api: JobApi) => void (await chatDigests(api)),
  },
] as JobDef<never>[];

export const api: BackendModuleManifest = {
  id: shared.id,
  nestModule: RadarModule,
  mutators: shared.mutators,
  entities: shared.entities,
  jobs,
};
