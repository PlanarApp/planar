import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { VueWrapper } from '@vue/test-utils';
import { setPresenceUser } from '../../presence/presence';
import { ids, open, setup, until } from './h';

// PLNRAPP-933: who else has the task open — avatars in the header, «typing…» at the fields
const sockets: { onopen?: () => void; onmessage?: (e: { data: string }) => void }[] = [];
const make = () => {
  const s = {
    readyState: 1,
    send: () => {},
    close: () => {},
    onopen: undefined,
    onmessage: undefined,
  };
  sockets.push(s as never);
  return s as unknown as WebSocket;
};
let w: VueWrapper | undefined;
let taskId = '';
beforeEach(async () => {
  sockets.length = 0;
  taskId = (await setup()).id;
  setPresenceUser({ id: ids.ann, hidden: false }, make);
});
afterEach(() => {
  w?.unmount();
  setPresenceUser(null);
});

const roster = (users: { userId: string; field: string | null }[]) => {
  const s = sockets.at(-1)!;
  s.onopen?.();
  s.onmessage?.({ data: JSON.stringify({ t: 'presence', entity: 'tasks', id: taskId, users }) });
};

describe('PLNRAPP-933: присутствие в задаче', () => {
  it('аватар второго зрителя в шапке, «печатает…» у описания и у комментария; себя нет', async () => {
    w = await open();
    expect(w.find('[data-testid=presence]').exists()).toBe(false);
    roster([
      { userId: ids.ann, field: null },
      { userId: ids.bob, field: 'description' },
    ]);
    await until(() => w!.find('[data-testid=presence]').exists());
    expect(w.find('[data-testid=presence]').attributes('aria-label')).toBe('Сейчас здесь: Bob');
    expect(w.find('[data-testid=presence-typing-description]').text()).toBe('Bob печатает…');
    expect(w.find('[data-testid=presence-typing-comment]').exists()).toBe(false);
    roster([
      { userId: ids.ann, field: null },
      { userId: ids.bob, field: 'comment' },
    ]);
    await until(() => w!.find('[data-testid=presence-typing-comment]').exists());
    expect(w.find('[data-testid=presence-typing-description]').exists()).toBe(false);
    roster([{ userId: ids.ann, field: null }]);
    await until(() => !w!.find('[data-testid=presence]').exists());
  });
});
