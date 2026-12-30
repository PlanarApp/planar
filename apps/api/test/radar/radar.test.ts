// PLNRAPP-935: risk radar over REST v1 (= MCP, ext area), access, «Не важно», settings, the daily digests.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { apiTokenCreatedSchema, uuidv7 } from '@planar/shared';
import { chatDigests, radarFeed } from '@planar/module-radar/api';
import { createApp } from '../../src/app.js';
import { radarDigest } from '../../src/jobs/radar.js';
import type { JobApi } from '../../src/modules/hooks.js';
import { PushQueue } from '../../src/push/push.js';
import { area } from '../../src/rest/ext/radar.js';
import { ensureSystemUser } from '../../src/users/system.js';
import { ORIGIN, loginCookie } from '../auth.js';
import { dbUrl, newDb, taskArgs, workspaceModule, world, type World } from '../sync/helpers.js';

const db = newDb();
const queue = new PushQueue(db, { boss: false, databaseUrl: dbUrl });
let app: Awaited<ReturnType<typeof createApp>>;
let w: World;
let tok: Record<'admin' | 'member' | 'outsider', string>;
const raw = (q: string, a: unknown[] = []) => db.$client.query(q, a).then((r) => r.rows);

async function issue(userId: string) {
  const r = await app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method: 'POST',
      url: '/api/tokens',
      headers: { cookie: await loginCookie(db, userId), origin: ORIGIN },
      payload: { name: 't', scope: 'write' },
    });
  return apiTokenCreatedSchema.parse(r.json()).secret;
}
const rest = async (secret: string, method: string, url: string, payload?: object) => {
  const r = await app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method: method as 'GET',
      url: `/api/v1${url}`,
      headers: { authorization: `Bearer ${secret}` },
      payload,
    });
  const j = r.body ? r.json() : null;
  return [r.statusCode, j && 'data' in j ? j.data : j] as const;
};
type Feed = Awaited<ReturnType<typeof radarFeed>>;
const keys = (f: Feed) => f.projects.flatMap((p) => p.signals.map((s) => s.key));

let overdue: string;
let stale: string;
beforeAll(async () => {
  app = await createApp({ databaseUrl: dbUrl, publicUrl: ORIGIN });
  await app.listen(0, '127.0.0.1');
  w = await world(db);
  tok = {
    admin: await issue(w.admin.userId),
    member: await issue(w.member.userId),
    outsider: await issue(w.outsider.userId),
  };
  overdue = uuidv7();
  stale = uuidv7();
  await w.admin.ok(
    'task.create',
    taskArgs(w, {
      id: overdue,
      dueDate: '2020-01-10',
      assignees: [{ id: uuidv7(), userId: w.member.userId }],
    }),
  );
  await w.admin.ok('task.create', taskArgs(w, { id: stale, statusId: w.statusIds[2] }));
  // no movement for 10 days
  await raw(
    `update tasks set created_at = now() - interval '10 days', updated_at = now() - interval '10 days' where id = $1`,
    [stale],
  );
  await raw(`update activity set created_at = now() - interval '10 days' where task_id = $1`, [
    stale,
  ]);
});
afterAll(async () => {
  await queue.onApplicationShutdown();
  await app.close();
  await db.$client.end();
});

describe('радар рисков', () => {
  it('операции области — risk_radar, dismiss_risk_signal, get/set_radar_settings', () => {
    expect(
      Object.fromEntries(area.ops.map((o) => [`${o.method.toUpperCase()} ${o.path}`, o.tool])),
    ).toEqual({
      'GET /api/v1/radar': 'risk_radar',
      'POST /api/v1/radar/dismiss': 'dismiss_risk_signal',
      'GET /api/v1/projects/{id}/radar-settings': 'get_radar_settings',
      'PUT /api/v1/projects/{id}/radar-settings': 'set_radar_settings',
    });
  });

  it('лента: сигналы с фактами и объяснением; чужому — пусто; модуль выключен — проекта нет', async () => {
    const [st, feed] = await rest(tok.member, 'GET', '/radar');
    expect(st).toBe(200);
    expect(keys(feed)).toEqual([`stale:${stale}`, `overdue:${overdue}`]);
    const o = (feed as Feed).projects[0]!.signals.find((s) => s.kind === 'overdue')!;
    expect(o).toMatchObject({
      taskId: overdue,
      userId: w.member.userId,
      fingerprint: '2020-01-10',
    });
    expect(o.facts).toMatchObject({ dueDate: '2020-01-10' });
    expect(o.why).toMatch(/срок 2020-01-10 прошёл/);
    expect((feed as Feed).projects[0]!.canConfigure).toBe(false);
    expect((await rest(tok.outsider, 'GET', '/radar'))[1].projects).toEqual([]);
    expect((await rest(tok.outsider, 'GET', `/radar?projectId=${w.projectId}`))[0]).toBe(404);

    await w.admin.ok('project.setModule', {
      projectId: w.projectId,
      moduleId: 'radar',
      enabled: false,
    });
    expect((await rest(tok.member, 'GET', '/radar'))[1].projects).toEqual([]);
    expect((await rest(tok.member, 'GET', `/radar?projectId=${w.projectId}`))[0]).toBe(404);
    await w.admin.ok('project.setModule', {
      projectId: w.projectId,
      moduleId: 'radar',
      enabled: true,
    });
  });

  it('«Не важно»: скрытый сигнал не возвращается, пока данные те же; срок перенесли — вернулся', async () => {
    const [st] = await rest(tok.member, 'POST', '/radar/dismiss', {
      key: `overdue:${overdue}`,
      fingerprint: '2020-01-10',
    });
    expect(st).toBe(200);
    let feed = (await rest(tok.member, 'GET', '/radar'))[1] as Feed;
    expect(keys(feed)).toEqual([`stale:${stale}`]);
    expect(feed.hidden).toBe(1);
    // personal: the admin still sees it
    expect(keys((await rest(tok.admin, 'GET', '/radar'))[1])).toContain(`overdue:${overdue}`);
    await w.admin.ok('task.update', { id: overdue, dueDate: '2020-01-11' });
    feed = (await rest(tok.member, 'GET', '/radar'))[1] as Feed;
    expect(keys(feed)).toEqual([`stale:${stale}`, `overdue:${overdue}`]);
    expect(feed.hidden).toBe(0);
  });

  it('настройки: читать — участнику, менять — админу; частичная правка не трогает остальное', async () => {
    const url = `/projects/${w.projectId}/radar-settings`;
    const [, cur] = await rest(tok.member, 'GET', url);
    expect(cur).toMatchObject({ stale: true, staleDays: 5, tone: false, chatChannelId: null });
    expect((await rest(tok.member, 'PUT', url, { stale: false }))[0]).toBe(403);
    const [st, next] = await rest(tok.admin, 'PUT', url, { staleDays: 20 });
    expect(st).toBe(200);
    expect(next).toMatchObject({ stale: true, staleDays: 20, overdue: true });
    expect((await rest(tok.admin, 'PUT', url, { staleDays: 0 }))[0]).toBe(400);
    expect((await rest(tok.admin, 'PUT', url, { chatChannelId: uuidv7() }))[0]).toBe(400);
    // 10 days idle < 20: the stale signal is gone
    expect(keys((await rest(tok.member, 'GET', '/radar'))[1])).toEqual([`overdue:${overdue}`]);
    await rest(tok.admin, 'PUT', url, { staleDays: 5 });
  });

  it('блокировки, вехи и переоткрытия — по данным', async () => {
    const [a, b, c] = [uuidv7(), uuidv7(), uuidv7()];
    for (const id of [a, b, c]) await w.admin.ok('task.create', taskArgs(w, { id }));
    await w.admin.ok('link.create', { id: uuidv7(), taskId: a, targetId: b, kind: 'blocks' });
    await w.admin.ok('link.create', { id: uuidv7(), taskId: b, targetId: c, kind: 'blocks' });
    // a task closed and reopened 3 times this week
    const r = uuidv7();
    await w.admin.ok('task.create', taskArgs(w, { id: r }));
    for (let i = 0; i < 3; i++) {
      await w.admin.ok('task.update', { id: r, statusId: w.statusIds[3] });
      await w.admin.ok('task.update', { id: r, statusId: w.statusIds[1] });
    }
    const feed = await radarFeed(db, w.member.userId);
    const blocking = feed.projects[0]!.signals.find((s) => s.key === `blocking:${a}`);
    expect(blocking?.facts).toMatchObject({ count: 2, direct: 1 });
    const reopens = feed.projects[0]!.signals.find((s) => s.kind === 'reopens');
    expect(reopens?.facts).toMatchObject({ recent: 3, previous: 0 });
  });

  it('сводка по расписанию: в 9:xx по поясу — одно уведомление в день; без сигналов — нет', async () => {
    const sys = await ensureSystemUser(db);
    await raw(`update users set timezone = 'Asia/Almaty' where id = $1`, [w.member.userId]);
    const nine = new Date(Date.now() - (Date.now() % 86_400_000) + 4 * 3_600_000 + 60_000); // 04:01Z = 09:01 there
    const ids = await radarDigest(db, sys, nine);
    const rows = await raw(
      `select user_id, kind, body, url from notifications where id = any($1)`,
      [ids],
    );
    const mine = rows.filter((r) => r.user_id === w.member.userId);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ kind: 'risk_radar', url: '/my' });
    expect(mine[0].body).toMatch(/^Радар рисков: \d+ — /);
    expect(rows.some((r) => r.user_id === w.outsider.userId)).toBe(false);
    const again = await radarDigest(db, sys, new Date(+nine + 15 * 60_000));
    expect(again.filter((id) => ids.includes(id))).toEqual([]);
    expect(
      await raw(`select 1 from notifications where user_id = $1 and kind = 'risk_radar'`, [
        w.member.userId,
      ]),
    ).toHaveLength(1);
    // notify off in the project — no digest for it
    await rest(tok.admin, 'PUT', `/projects/${w.projectId}/radar-settings`, { notify: false });
    await raw(`delete from radar_digests`);
    const off = await radarDigest(db, sys, nine);
    expect(
      await raw(`select user_id from notifications where id = any($1) and user_id = $2`, [
        off,
        w.member.userId,
      ]),
    ).toEqual([]);
    await rest(tok.admin, 'PUT', `/projects/${w.projectId}/radar-settings`, { notify: true });
  });

  it('сводка в чат: канал из настроек, от имени сохранившего админа, раз в день', async () => {
    await workspaceModule(db, 'chat');
    const channelId = uuidv7();
    await w.admin.ok('chat.channel.create', { id: channelId, spaceId: w.spaceId, name: 'risks' });
    const [st] = await rest(tok.admin, 'PUT', `/projects/${w.projectId}/radar-settings`, {
      chatChannelId: channelId,
    });
    expect(st).toBe(200);
    await raw(`update users set timezone = 'UTC' where id = $1`, [w.admin.userId]);
    const api: JobApi = await queue.jobs.api();
    const nine = new Date(Date.now() - (Date.now() % 86_400_000) + 9 * 3_600_000 + 60_000);
    expect(await chatDigests(api, nine)).toBe(1);
    expect(await chatDigests(api, new Date(+nine + 15 * 60_000))).toBe(0);
    const msgs = await raw(`select author_id, body from chat_messages where channel_id = $1`, [
      channelId,
    ]);
    expect(msgs).toHaveLength(1);
    expect(msgs[0].author_id).toBe(w.admin.userId);
    expect(JSON.stringify(msgs[0].body)).toMatch(/Радар рисков/);
  });

  it('ИИ-тон: виден только при настройке tone и включённом модуле ai', async () => {
    await raw(
      `insert into radar_tone (task_id, project_id, score, reason, comment_ids) values ($1, $2, 9, 'спор о сроках', '["c1"]')`,
      [overdue, w.projectId],
    );
    const tone = async () =>
      keys(await radarFeed(db, w.member.userId)).filter((k) => k.startsWith('tone:'));
    expect(await tone()).toEqual([]);
    await rest(tok.admin, 'PUT', `/projects/${w.projectId}/radar-settings`, { tone: true });
    expect(await tone()).toEqual([`tone:${overdue}`]);
    await w.admin.ok('project.setModule', {
      projectId: w.projectId,
      moduleId: 'ai',
      enabled: false,
    });
    expect(await tone()).toEqual([]);
  });
});
