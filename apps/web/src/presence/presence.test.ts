import { effectScope, nextTick } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PRESENCE_BEAT_MS } from '@planar/shared';
import { TYPING_IDLE_MS, setPresenceUser, usePresence } from './presence';

class FakeWs {
  static all: FakeWs[] = [];
  readyState = 0;
  sent: Record<string, unknown>[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onclose: ((ev: { code: number }) => void) | null = null;
  closed = false;
  constructor(public url: string) {
    FakeWs.all.push(this);
  }
  send(s: string) {
    this.sent.push(JSON.parse(s));
  }
  close() {
    this.closed = true;
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  roster(id: string, users: { userId: string; field: string | null }[]) {
    this.onmessage?.({ data: JSON.stringify({ t: 'presence', entity: 'tasks', id, users }) });
  }
  drop() {
    this.readyState = 3;
    this.onclose?.({ code: 1006 });
  }
}
const make = (url: string) => new FakeWs(url) as unknown as WebSocket;
const last = () => FakeWs.all.at(-1)!;

beforeEach(() => {
  vi.useFakeTimers();
  FakeWs.all = [];
});
afterEach(() => {
  setPresenceUser(null);
  vi.useRealTimers();
});

describe('PLNRAPP-933: usePresence', () => {
  it('без комнат сокета нет; комната — сокет /ws?presence, состояние и пульс', () => {
    setPresenceUser({ id: 'me', hidden: false }, make);
    expect(FakeWs.all).toHaveLength(0);
    const scope = effectScope();
    scope.run(() => usePresence('tasks', () => 't1'));
    expect(last().url).toMatch(/\/ws\?presence$/);
    last().open();
    expect(last().sent).toEqual([
      { t: 'presence', rooms: [{ entity: 'tasks', id: 't1', field: null }], hidden: false },
    ]);
    vi.advanceTimersByTime(PRESENCE_BEAT_MS * 3);
    expect(last().sent).toHaveLength(4);
    scope.stop();
    expect(last().closed).toBe(true);
  });

  it('состав без себя; «печатает» до паузы; разрыв — список пуст и переподключение', async () => {
    setPresenceUser({ id: 'me', hidden: true }, make);
    const scope = effectScope();
    const p = scope.run(() => usePresence('tasks', () => 't1'))!;
    const ws = last();
    ws.open();
    ws.roster('t1', [
      { userId: 'me', field: null },
      { userId: 'anna', field: 'description' },
    ]);
    expect(p.others.value).toEqual([{ userId: 'anna', field: 'description' }]);
    expect(p.editing('description')).toHaveLength(1);
    expect(p.editing('title')).toHaveLength(0);

    p.typing('comment');
    await nextTick();
    expect(ws.sent.at(-1)).toEqual({
      t: 'presence',
      rooms: [{ entity: 'tasks', id: 't1', field: 'comment' }],
      hidden: true,
    });
    vi.advanceTimersByTime(TYPING_IDLE_MS);
    await nextTick();
    expect((ws.sent.at(-1)!.rooms as { field: unknown }[])[0]!.field).toBeNull();

    ws.drop();
    expect(p.others.value).toEqual([]);
    vi.advanceTimersByTime(1000);
    expect(FakeWs.all).toHaveLength(2);
    scope.stop();
  });

  it('две части экрана в одной комнате — одна комната, поле любой из них', async () => {
    setPresenceUser({ id: 'me', hidden: false }, make);
    const scope = effectScope();
    const [a] = scope.run(() => [
      usePresence('tasks', () => 't1'),
      usePresence('tasks', () => 't1'),
    ])!;
    last().open();
    a!.typing('title');
    await nextTick();
    expect(last().sent.at(-1)!.rooms).toEqual([{ entity: 'tasks', id: 't1', field: 'title' }]);
    scope.stop();
  });
});
