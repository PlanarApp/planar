import { spawn } from 'node:child_process';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createInterface } from 'node:readline';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { apiTokenCreatedSchema, uuidv7 } from '@planar/shared';
import { createApp } from '../../src/app.js';
import { normIcsUrl } from '../../src/rest/ext/dayplan.service.js';
import { ORIGIN, loginCookie } from '../auth.js';
import { dbUrl, newDb, taskArgs, workspaceModule, world, type World } from '../sync/helpers.js';

// PLNRAPP-936: day plan over REST v1 and MCP — preferences, layout with estimates, pins and ICS meetings
const db = newDb();
let app: Awaited<ReturnType<typeof createApp>>;
let base: string;
let w: World;
let member: string;
let read: string;
let other: string;

async function issue(userId: string, scope: 'read' | 'write') {
  const r = await app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method: 'POST',
      url: '/api/tokens',
      headers: { cookie: await loginCookie(db, userId), origin: ORIGIN },
      payload: { name: 't', scope },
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
  return [r.statusCode, r.body ? r.json() : null] as const;
};

const kids: ReturnType<typeof spawn>[] = [];
async function mcp(secret: string) {
  const p = spawn(
    process.execPath,
    [new URL('./bridge.mjs', import.meta.url).pathname, `${base}/mcp`, secret],
    { cwd: new URL('../..', import.meta.url).pathname, stdio: ['pipe', 'pipe', 'inherit'] },
  );
  kids.push(p);
  const lines = createInterface({ input: p.stdout! })[Symbol.asyncIterator]();
  const next = async () => JSON.parse((await lines.next()).value as string);
  await next();
  let id = 0;
  return async (name: string, args: Record<string, unknown> = {}) => {
    p.stdin!.write(
      JSON.stringify({ id: ++id, method: 'callTool', params: { name, arguments: args } }) + '\n',
    );
    const r = await next();
    if (r.error) throw new Error(r.error);
    const res = r.result as { isError?: boolean; content: { text: string }[] };
    return [!!res.isError, JSON.parse(res.content[0]!.text)] as const;
  };
}

// the planned day: tomorrow (UTC — the users have no time zone), so «now» does not cut the day
const day = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
const ymd = day.replaceAll('-', '');
let icsHits = 0;
const srv = http.createServer((req, res) => {
  icsHits++;
  // a calendar that starts answering and never finishes
  if (req.url?.startsWith('/slow')) return void res.writeHead(200).write('BEGIN:VCALENDAR\r\n');
  res
    .writeHead(200, { 'content-type': 'text/calendar' })
    .end(
      [
        'BEGIN:VCALENDAR',
        'BEGIN:VEVENT',
        'UID:m1',
        `DTSTART:${ymd}T100000Z`,
        `DTEND:${ymd}T110000Z`,
        'SUMMARY:Созвон',
        'END:VEVENT',
        'END:VCALENDAR',
      ].join('\r\n'),
    );
});
let icsUrl: string;

beforeAll(async () => {
  app = await createApp({ databaseUrl: dbUrl, publicUrl: ORIGIN });
  await app.listen(0, '127.0.0.1');
  base = await app.getUrl();
  w = await world(db);
  await workspaceModule(db, 'workload');
  member = await issue(w.member.userId, 'write');
  read = await issue(w.member.userId, 'read');
  other = await issue(w.admin.userId, 'write');
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  icsUrl = `http://127.0.0.1:${(srv.address() as AddressInfo).port}/cal.ics`;
});
afterAll(async () => {
  delete process.env.WEBHOOKS_ALLOW_HOSTS;
  srv.close();
  kids.forEach((k) => k.kill());
  await app.close();
  await db.$client.end();
});

const mine = (over: Record<string, unknown>) =>
  w.admin.ok(
    'task.create',
    taskArgs(w, { assignees: [{ id: uuidv7(), userId: w.member.userId }], ...over }),
  );

describe('план дня (ext/dayplan)', () => {
  it('настройки: по умолчанию, изменение, ICS-ссылка не выдаётся, проверки', async () => {
    expect(await rest(member, 'GET', '/me/day-plan/prefs')).toEqual([
      200,
      {
        data: {
          workStart: '09:00',
          workEnd: '18:00',
          defaultMinutes: 60,
          calendar: { connected: false, host: null },
        },
      },
    ]);
    const [st, body] = await rest(member, 'PUT', '/me/day-plan/prefs', {
      workStart: '10:00',
      defaultMinutes: 30,
      icsUrl,
    });
    expect(st).toBe(200);
    expect(body.data).toEqual({
      workStart: '10:00',
      workEnd: '18:00',
      defaultMinutes: 30,
      calendar: { connected: true, host: '127.0.0.1' },
    });
    expect(JSON.stringify(body)).not.toContain('cal.ics');
    expect((await rest(member, 'PUT', '/me/day-plan/prefs', { workEnd: '09:00' }))[0]).toBe(400);
    expect((await rest(member, 'PUT', '/me/day-plan/prefs', { icsUrl: 'ftp://x/c.ics' }))[0]).toBe(
      400,
    );
    expect((await rest(read, 'PUT', '/me/day-plan/prefs', { defaultMinutes: 45 }))[0]).toBe(403);
    // settings are personal
    expect((await rest(other, 'GET', '/me/day-plan/prefs'))[1].data.workStart).toBe('09:00');
    expect(normIcsUrl('webcal://cal.example.com/x.ics')).toBe('https://cal.example.com/x.ics');
  });

  it('раскладка: встреча из календаря занята, срочное первым, без оценки — по умолчанию, закреплённое на своём времени', async () => {
    process.env.WEBHOOKS_ALLOW_HOSTS = '127.0.0.1';
    const a = uuidv7();
    const b = uuidv7();
    const pin = uuidv7();
    await mine({ id: a, title: 'A', dueDate: day, rank: 'a1' });
    await mine({ id: b, title: 'B', dueDate: day, priority: 1, rank: 'a2' });
    await mine({ id: pin, title: 'Pin', startDate: day, startTime: '15:00', rank: 'a3' });
    // not in the plan: done, someone else's, another day
    await mine({ title: 'Done', dueDate: day, statusId: w.statusIds[3] });
    await w.admin.ok('task.create', taskArgs(w, { title: 'Alien', dueDate: day }));
    await mine({ title: 'Later', dueDate: '2099-01-01' });
    await db.$client.query(
      `insert into time_estimates (id, space_id, task_id, minutes, updated_by, updated_at)
       values ($1, $2, $3, 90, $4, now())`,
      [uuidv7(), w.spaceId, a, w.admin.userId],
    );
    const [st, body] = await rest(member, 'GET', `/me/day-plan?date=${day}`);
    expect(st).toBe(200);
    const p = body.data;
    expect(p).toMatchObject({
      date: day,
      timezone: 'UTC',
      workStart: '10:00',
      from: '10:00',
      defaultMinutes: 30,
      capacityMinutes: null,
      plannedMinutes: 150,
      calendar: { connected: true, host: '127.0.0.1', error: null },
      busy: [{ start: '10:00', end: '11:00', title: 'Созвон' }],
      overflow: [],
    });
    expect(
      p.blocks.map((x: Record<string, unknown>) => [
        x.title,
        x.start,
        x.end,
        x.estimated,
        x.pinned,
      ]),
    ).toEqual([
      ['B', '11:00', '11:30', false, false],
      ['A', '11:30', '13:00', true, false],
      ['Pin', '15:00', '15:30', false, true],
    ]);
    expect(p.blocks[0].key).toMatch(/^[A-Z0-9]+-\d+$/);
    // the same over MCP
    const call = await mcp(read);
    const [err, viaMcp] = await call('get_day_plan', { date: day });
    expect(err).toBe(false);
    expect(viaMcp.blocks).toEqual(p.blocks);
  });

  it('ёмкость из workload ограничивает день: остальное — в overflow', async () => {
    await w.admin.ok('workload.setCapacity', {
      id: uuidv7(),
      spaceId: w.spaceId,
      userId: w.member.userId,
      hoursPerWeek: 10, // 120 min a day
    });
    const p = (await rest(member, 'GET', `/me/day-plan?date=${day}`))[1].data;
    expect(p.capacityMinutes).toBe(120);
    expect(p.overflow.map((o: Record<string, unknown>) => [o.title, o.reason])).toEqual([
      ['A', 'capacity'],
    ]);
  });

  it('календарь недоступен — план строится, ошибка видна', async () => {
    delete process.env.WEBHOOKS_ALLOW_HOSTS;
    await rest(member, 'PUT', '/me/day-plan/prefs', { icsUrl: `${icsUrl}?v=2` });
    const hits = icsHits;
    const p = (await rest(member, 'GET', `/me/day-plan?date=${day}`))[1].data;
    expect(p.calendar).toMatchObject({ connected: true, error: 'blocked_address' });
    expect(p.busy).toEqual([]);
    expect(p.blocks.length).toBeGreaterThan(0);
    expect(icsHits).toBe(hits);
    // a slow calendar does not hold the plan past the timeout
    process.env.WEBHOOKS_ALLOW_HOSTS = '127.0.0.1';
    process.env.DAYPLAN_ICS_TIMEOUT_MS = '300';
    await rest(member, 'PUT', '/me/day-plan/prefs', {
      icsUrl: icsUrl.replace('/cal.ics', '/slow'),
    });
    const t0 = Date.now();
    const slow = (await rest(member, 'GET', `/me/day-plan?date=${day}`))[1].data;
    expect(slow.calendar.error).toBe('fetch_failed');
    expect(Date.now() - t0).toBeLessThan(2000);
    delete process.env.DAYPLAN_ICS_TIMEOUT_MS;
    await rest(member, 'PUT', '/me/day-plan/prefs', { icsUrl: null });
    expect((await rest(member, 'GET', '/me/day-plan/prefs'))[1].data.calendar).toEqual({
      connected: false,
      host: null,
    });
  });
});
