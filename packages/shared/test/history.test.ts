import { describe, expect, it } from 'vitest';
import { projectStateAt, stateAt, type HistoryAct, type Row } from '../src/index';

const P = 'p1';
const Q = 'p2';
const task = (id: string, over: Partial<Row<'tasks'>> = {}) =>
  ({
    id,
    projectId: P,
    statusId: 's-done',
    title: `now ${id}`,
    rank: 'b',
    archivedAt: null,
    ...over,
  }) as Row<'tasks'>;
let n = 0;
const act = (
  taskId: string,
  createdAt: string,
  kind: HistoryAct['kind'],
  changes: Record<string, unknown> = {},
): HistoryAct => ({ id: `a${String(++n).padStart(3, '0')}`, taskId, kind, changes, createdAt });

const T = '2026-12-10T12:00:00.000Z';

describe('stateAt (PLNRAPP-931)', () => {
  it('поля откатываются по activity после момента, от новых к старым; более ранние события не трогаются', () => {
    const r = stateAt({
      at: T,
      tasks: [task('t1')],
      assignees: [],
      labels: [],
      activity: [
        act('t1', '2026-12-01T00:00:00.000Z', 'updated', { title: ['first', 'old'] }),
        act('t1', '2026-12-11T00:00:00.000Z', 'updated', {
          title: ['old', 'mid'],
          statusId: ['s-todo', 's-doing'],
        }),
        act('t1', '2026-12-12T00:00:00.000Z', 'updated', {
          title: ['mid', 'now t1'],
          statusId: ['s-doing', 's-done'],
        }),
      ],
    });
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ title: 'old', statusId: 's-todo' });
  });

  it('исполнители и метки: добавленные после момента убираются, снятые возвращаются', () => {
    const [t] = stateAt({
      at: T,
      tasks: [task('t1')],
      assignees: [{ taskId: 't1', userId: 'u-new' }],
      labels: [{ taskId: 't1', labelId: 'l-keep' }],
      activity: [
        act('t1', '2026-12-11T00:00:00.000Z', 'assignee_added', { userId: 'u-new' }),
        act('t1', '2026-12-11T01:00:00.000Z', 'assignee_removed', { userId: 'u-old' }),
        act('t1', '2026-12-11T02:00:00.000Z', 'label_removed', { labelId: 'l-gone' }),
      ],
    });
    expect(t!.assigneeIds).toEqual(['u-old']);
    expect(t!.labelIds).toEqual(['l-gone', 'l-keep']);
  });

  it('созданная после момента задача исключается; удалённая возвращается из снимка, без снимка — нет', () => {
    const snap = task('t3', { title: 'deleted later', rank: 'a' });
    const r = stateAt({
      at: T,
      tasks: [task('t1'), task('t2')],
      assignees: [],
      labels: [],
      activity: [
        act('t2', '2026-12-11T00:00:00.000Z', 'created'),
        act('t3', '2026-12-11T00:00:00.000Z', 'assignee_removed', { userId: 'u1' }),
        act('t3', '2026-12-12T00:00:00.000Z', 'deleted'),
        act('t4', '2026-12-12T00:00:00.000Z', 'deleted'),
      ],
      snapshots: new Map([['t3', snap]]),
    });
    expect(r.map((x) => x.id).sort()).toEqual(['t1', 't3']);
    expect(r.find((x) => x.id === 't3')).toMatchObject({
      title: 'deleted later',
      assigneeIds: ['u1'],
    });
  });

  it('снимок журнала даёт порядок (rank) и точные поля; null — задачи тогда не было', () => {
    const r = stateAt({
      at: T,
      tasks: [task('t1', { rank: 'z' }), task('t2')],
      assignees: [],
      labels: [],
      activity: [],
      snapshots: new Map<string, Row<'tasks'> | null>([
        ['t1', task('t1', { rank: 'a', title: 'then' })],
        ['t2', null],
      ]),
    });
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ id: 't1', rank: 'a', title: 'then' });
  });

  it('projectStateAt: задача, перенесённая после момента, — в старом проекте; архивная тогда — нет', () => {
    const input = {
      at: T,
      tasks: [
        task('t1', { projectId: Q }),
        task('t2', { archivedAt: '2026-12-11T00:00:00.000Z' }),
        task('t3', { archivedAt: '2026-12-01T00:00:00.000Z' }),
      ],
      assignees: [],
      labels: [],
      activity: [
        act('t1', '2026-12-11T00:00:00.000Z', 'updated', { projectId: [P, Q] }),
        act('t2', '2026-12-11T00:00:00.000Z', 'updated', {
          archivedAt: [null, '2026-12-11T00:00:00.000Z'],
        }),
      ],
    };
    expect(
      projectStateAt(input, P)
        .map((x) => x.id)
        .sort(),
    ).toEqual(['t1', 't2']);
    expect(projectStateAt(input, Q)).toEqual([]);
  });
});
