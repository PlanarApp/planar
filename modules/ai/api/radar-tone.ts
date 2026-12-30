import { Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { JSONContent } from '@tiptap/core';
import type { JobApi } from '@planar/server-kit';
import { uuidv7 } from '@planar/shared';
import { resolveConnection, secretOf } from './connections.js';
import { textOf } from './email.js';
import { generateStructured } from './llm.js';
import { blocked } from './run.js';

// PLNRAPP-935: the AI part of the risk radar — the tone of recent comments of a project's open tasks. Runs only
// here, in the ai module: a project needs both modules (ai, radar) and the radar setting «tone»; the workspace AI
// switch and the project's daily limits apply (the call is an ai_runs row of kind radar_tone).

export const RADAR_TONE_QUEUE = 'ai.radar.tone';
const log = new Logger('ai.radar');
type Row = Record<string, unknown>;
/** comments of the last days, per task / per project at most */
const DAYS = 3;
const PER_TASK = 10;
const TASKS = 30;

const answer = z.object({
  tasks: z.array(
    z.object({
      key: z.string().describe('ключ задачи из запроса'),
      score: z.number().int().min(0).max(10).describe('0 — спокойно, 10 — открытый конфликт'),
      reason: z.string().max(200).describe('коротко, в чём напряжение (по-русски)'),
    }),
  ),
});

const SYSTEM = `Ты оцениваешь напряжение в рабочих обсуждениях задач: раздражение, обвинения, споры, срывы договорённостей, усталость.
Для каждой задачи поставь score от 0 (спокойный рабочий тон) до 10 (открытый конфликт) и одной фразой укажи причину.
Обычные технические разногласия без эмоций — не выше 3. Не выдумывай: оценивай только приведённые комментарии.`;

/** Once a day (UTC) per project: the assessment replaces the project's previous rows. */
export async function radarTone(api: JobApi, now = new Date()): Promise<number> {
  const day = now.toISOString().slice(0, 10);
  const projects = (
    await api.db
      .execute(sql`select p.id, p.key from projects p join radar_settings r on r.project_id = p.id
      where 'ai' = any(p.modules) and 'radar' = any(p.modules) and p.archived_at is null
        and (r.config->>'tone')::boolean is true
        and not exists (select 1 from radar_digests d where d.scope = 'tone:' || p.id and d.day = ${day})`)
  ).rows as Row[];
  let done = 0;
  for (const p of projects) {
    const pid = p.id as string;
    if (await blocked(api.db, pid)) continue; // AI off / limit spent: try again next hour
    const conn = await resolveConnection(api.db, pid);
    if (!conn) continue;
    const mark = await api.db.execute(sql`insert into radar_digests (scope, day)
      values (${`tone:${pid}`}, ${day}) on conflict do nothing returning 1`);
    if (!mark.rows.length) continue;
    const comments = (
      await api.db.execute(sql`select * from (
          select c.id, c.task_id as "taskId", ${p.key as string} || '-' || t.number as key, t.title, u.name, c.body,
            c.created_at, row_number() over (partition by c.task_id order by c.created_at desc) as n
          from comments c join tasks t on t.id = c.task_id join statuses s on s.id = t.status_id
          join users u on u.id = c.author_id
          where t.project_id = ${pid} and t.archived_at is null and s.category not in ('done', 'cancelled')
            and not u.bot and c.created_at > ${now.toISOString()}::timestamptz - ${DAYS} * interval '1 day'
        ) x where n <= ${PER_TASK} order by key, created_at`)
    ).rows as Row[];
    await api.db.execute(sql`delete from radar_tone where project_id = ${pid}`);
    const byTask = new Map<string, Row[]>();
    for (const c of comments)
      byTask.set(c.key as string, [...(byTask.get(c.key as string) ?? []), c]);
    const keys = [...byTask.keys()].slice(0, TASKS);
    if (!keys.length) continue;
    const prompt = keys
      .map((k) => {
        const cs = byTask.get(k)!;
        return `## ${k} «${String(cs[0]!.title)}»\n${cs
          .map(
            (c) =>
              `${String(c.name)}: ${textOf(c.body as JSONContent)
                .replace(/\s+/g, ' ')
                .slice(0, 500)}`,
          )
          .join('\n')}`;
      })
      .join('\n\n');
    const runId = uuidv7();
    await api.db
      .execute(sql`insert into ai_runs (id, project_id, kind, state, chain_id, chain_depth)
      values (${runId}, ${pid}, 'radar_tone', 'running', ${runId}, 0)`);
    try {
      const { object, usage } = await generateStructured(secretOf(conn), {
        schema: answer,
        system: SYSTEM,
        prompt,
      });
      await api.db
        .execute(sql`update ai_runs set state = 'done', input_tokens = ${usage.inputTokens},
        output_tokens = ${usage.outputTokens}, cost = ${usage.cost}, updated_at = now() where id = ${runId}`);
      for (const a of object.tasks) {
        const cs = byTask.get(a.key);
        if (!cs || !keys.includes(a.key)) continue; // a key the model made up
        await api.db
          .execute(sql`insert into radar_tone (task_id, project_id, score, reason, comment_ids, checked_at)
          values (${cs[0]!.taskId as string}, ${pid}, ${a.score}, ${a.reason}, ${JSON.stringify(cs.map((c) => c.id))}::jsonb, now())
          on conflict (task_id) do update set score = excluded.score, reason = excluded.reason,
            comment_ids = excluded.comment_ids, checked_at = excluded.checked_at`);
      }
      done++;
    } catch (e) {
      // the provider's own text is dropped: it may quote the key
      await api.db.execute(sql`update ai_runs set state = 'failed',
        log = log || ${`провайдер: ${e instanceof Error ? e.name : 'error'}\n`}, updated_at = now() where id = ${runId}`);
      log.warn(`radar tone ${String(p.key)}: ${e instanceof Error ? e.name : 'error'}`);
    }
  }
  return done;
}
