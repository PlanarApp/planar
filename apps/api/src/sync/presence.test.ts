import { describe, expect, it, vi } from 'vitest';
import { PRESENCE_BEAT_MS, PRESENCE_TTL_MS } from '@planar/shared';
import { PresenceHub, type PresenceConn } from './presence.js';

type Msg = { entity: string; id: string; users: { userId: string; field: string | null }[] };

function setup(allowed = (u: string) => u !== 'stranger') {
  let t = 0;
  const canSee = vi.fn(async (u: string) => allowed(u));
  const hub = new PresenceHub(canSee, () => t);
  const conn = (userId: string) => {
    const got: Msg[] = [];
    const c: PresenceConn = { userId, send: (m) => got.push(JSON.parse(m)) };
    return { c, got, last: () => got.at(-1)?.users };
  };
  const room = (field: string | null = null, id = 't1') => ({ entity: 'tasks', id, field });
  return { hub, canSee, conn, room, tick: (ms: number) => (t += ms) };
}

describe('PLNRAPP-933: PresenceHub', () => {
  it('вход, поле редактирования, выход по закрытию — состав у всех в комнате', async () => {
    const { hub, conn, room } = setup();
    const a = conn('a');
    const b = conn('b');
    await hub.update(a.c, { rooms: [room()], hidden: false });
    expect(a.last()).toEqual([{ userId: 'a', field: null }]);
    await hub.update(b.c, { rooms: [room()], hidden: false });
    expect(a.last()).toEqual([
      { userId: 'a', field: null },
      { userId: 'b', field: null },
    ]);
    await hub.update(b.c, { rooms: [room('description')], hidden: false });
    expect(a.last()?.[1]).toEqual({ userId: 'b', field: 'description' });
    hub.drop(b.c);
    expect(a.last()).toEqual([{ userId: 'a', field: null }]);
    await hub.update(a.c, { rooms: [], hidden: false });
    expect(hub.size().rooms).toBe(0);
  });

  it('без пульса дольше TTL (потеря сети) — выход; пульсы держат в комнате', async () => {
    const { hub, conn, room, tick } = setup();
    const a = conn('a');
    const b = conn('b');
    await hub.update(a.c, { rooms: [room()], hidden: false });
    await hub.update(b.c, { rooms: [room()], hidden: false });
    for (let i = 0; i < 5; i++) {
      tick(PRESENCE_BEAT_MS);
      await hub.update(a.c, { rooms: [room()], hidden: false });
      hub.sweep();
    }
    expect(a.last()).toEqual([{ userId: 'a', field: null }]);
    tick(PRESENCE_TTL_MS);
    hub.sweep();
    expect(hub.size()).toEqual({ rooms: 0, conns: 0 });
  });

  it('чужая комната — не входит, отказ не спрашивает БД на каждом пульсе', async () => {
    const { hub, canSee, conn, room } = setup();
    const a = conn('a');
    const s = conn('stranger');
    await hub.update(a.c, { rooms: [room()], hidden: false });
    for (let i = 0; i < 3; i++) await hub.update(s.c, { rooms: [room()], hidden: false });
    expect(s.got).toEqual([]);
    expect(a.last()).toEqual([{ userId: 'a', field: null }]);
    expect(canSee).toHaveBeenCalledTimes(2);
  });

  it('скрытый видит других, сам не в списке; две вкладки — одна строка', async () => {
    const { hub, conn, room } = setup();
    const a = conn('a');
    const a2 = conn('a');
    const h = conn('h');
    await hub.update(a.c, { rooms: [room()], hidden: false });
    await hub.update(a2.c, { rooms: [room('comment')], hidden: false });
    expect(a.last()).toEqual([{ userId: 'a', field: 'comment' }]);
    const before = a.got.length;
    await hub.update(h.c, { rooms: [room()], hidden: true });
    expect(h.last()).toEqual([{ userId: 'a', field: 'comment' }]);
    expect(a.got).toHaveLength(before); // the roster did not change — not sent again
  });

  it('нагрузка: 50 зрителей одной задачи — 50 проверок доступа, пульсы без БД и без рассылок', async () => {
    const { hub, canSee, conn, room, tick } = setup();
    const all = Array.from({ length: 50 }, (_, i) => conn(`u${i}`));
    for (const v of all) await hub.update(v.c, { rooms: [room()], hidden: false });
    expect(canSee).toHaveBeenCalledTimes(50);
    expect(all[0]!.last()).toHaveLength(50);
    const sent = all.reduce((n, v) => n + v.got.length, 0);
    for (let i = 0; i < 10; i++) {
      tick(PRESENCE_BEAT_MS);
      for (const v of all) await hub.update(v.c, { rooms: [room()], hidden: false });
      hub.sweep();
    }
    expect(canSee).toHaveBeenCalledTimes(50);
    expect(all.reduce((n, v) => n + v.got.length, 0)).toBe(sent);
  });
});
