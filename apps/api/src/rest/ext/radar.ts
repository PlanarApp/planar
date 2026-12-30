import { z } from 'zod';
import { sql } from 'drizzle-orm';
import { configFor, radarFeed } from '@planar/module-radar/api';
import { radarConfig, radarPatch } from '@planar/module-radar/shared';
import { HttpError } from '../../auth/errors.js';
import { projectAccess } from '../../sync/project-access.js';
import type { ExtArea, ExtDeps, ExtOp } from './types.js';

// PLNRAPP-935: «Радар рисков» — the feed of signals, «Не важно», project settings (the radar module)
const id = z.uuid();

const settingsOf = async (d: ExtDeps, u: string, pid: string) => {
  await d.visibleProject(u, pid);
  await d.moduleOn(u, 'radar', pid);
  return configFor(d.db, pid);
};

const ops: ExtOp[] = [
  {
    tool: 'risk_radar',
    description:
      'Радар рисков: сигналы по моим проектам с модулем radar — без движения, просрочено, блокирует другие, веха под угрозой, перегруз, рост переоткрытий, напряжение в комментариях (ИИ). У каждого сигнала — факты (facts), объяснение (why), ключ и отпечаток для скрытия. Считается заново при каждом вызове',
    method: 'get',
    path: '/api/v1/radar',
    shape: {
      projectId: id.optional().describe('только этот проект; по умолчанию все доступные'),
    },
    write: false,
    run: async (d, u, i) => {
      const { projectId } = i as { projectId?: string };
      if (projectId) await settingsOf(d, u, projectId);
      return radarFeed(d.db, u, { projectIds: projectId ? [projectId] : undefined });
    },
  },
  {
    tool: 'dismiss_risk_signal',
    description:
      '«Не важно»: скрыть сигнал радара для себя. Сигнал вернётся, когда изменятся его данные (отпечаток)',
    method: 'post',
    path: '/api/v1/radar/dismiss',
    shape: {
      key: z.string().min(1).max(200).describe('key сигнала из risk_radar'),
      fingerprint: z.string().max(4000).describe('fingerprint сигнала из risk_radar'),
    },
    write: true,
    run: async (d, u, i) => {
      const { key, fingerprint } = i as { key: string; fingerprint: string };
      await d.db.execute(sql`insert into radar_dismissals (user_id, key, fingerprint)
        values (${u}, ${key}, ${fingerprint})
        on conflict (user_id, key) do update set fingerprint = excluded.fingerprint, created_at = now()`);
      return { key, fingerprint };
    },
  },
  {
    tool: 'get_radar_settings',
    description: 'Настройки радара рисков проекта: набор сигналов, пороги, доставка сводки',
    method: 'get',
    path: '/api/v1/projects/{id}/radar-settings',
    shape: { id },
    write: false,
    run: (d, u, i) => settingsOf(d, u, (i as { id: string }).id),
  },
  {
    tool: 'set_radar_settings',
    description:
      'Изменить настройки радара рисков проекта (админ проекта): включить/выключить сигналы, пороги, уведомление о сводке, канал чата для сводки',
    method: 'put',
    path: '/api/v1/projects/{id}/radar-settings',
    shape: { id, ...radarPatch.shape },
    write: true,
    run: async (d, u, i) => {
      const { id: pid, ...patch } = i as { id: string } & Record<string, unknown>;
      const cur = await settingsOf(d, u, pid);
      if ((await projectAccess(d.db, u, pid)) !== 'admin')
        throw new HttpError(403, 'forbidden', 'Настройки радара меняет админ проекта');
      const next = radarConfig.parse({
        ...cur,
        ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)),
      });
      if (next.chatChannelId && next.chatChannelId !== cur.chatChannelId) {
        // a channel of the project's space; a project with its own members — no space-wide channel
        const ok = await d.db
          .execute(sql`select 1 from chat_channels c join projects p on p.id = ${pid}
          where c.id = ${next.chatChannelId} and c.kind = 'channel' and c.archived_at is null
            and c.space_id = p.space_id and p.members_mode = 'inherit'`);
        if (!ok.rows.length)
          throw new HttpError(
            400,
            'invalid_request',
            'Канал не найден: нужен открытый канал пространства проекта (проект без отдельного состава)',
          );
      }
      await d.db.execute(sql`insert into radar_settings (project_id, config, updated_by, updated_at)
        values (${pid}, ${JSON.stringify(next)}::jsonb, ${u}, now())
        on conflict (project_id) do update set config = excluded.config,
          updated_by = excluded.updated_by, updated_at = now()`);
      return next;
    },
  },
];

export const area: ExtArea = { name: 'radar', ops };
