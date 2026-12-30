// PLNRAPP-935: the radar rules — pure functions over a project snapshot.
import { describe, expect, it } from 'vitest';
import {
  configOf,
  defaultConfig,
  evaluate,
  explain,
  visible,
  type Snapshot,
  type SnapTask,
} from '@planar/module-radar/shared';
import { radarBody } from '../../src/jobs/radar.js';
import { digestText } from '@planar/module-radar/api';

const NOW = '2026-12-30T09:00:00.000Z';
const t = (id: string, over: Partial<SnapTask> = {}): SnapTask => ({
  id,
  key: `P-${id}`,
  title: `T${id}`,
  category: 'todo',
  dueDate: null,
  assigneeIds: [],
  lastActivity: NOW,
  estimateMin: null,
  ...over,
});
const snap = (over: Partial<Snapshot> = {}): Snapshot => ({
  projectId: 'p',
  today: '2026-12-30',
  now: NOW,
  tasks: [],
  blocks: [],
  milestones: null,
  capacities: null,
  reopens: { recent: [], previous: 0 },
  tone: [],
  ...over,
});
const kinds = (s: Snapshot, cfg = defaultConfig()) => evaluate(s, cfg).map((x) => x.key);

describe('rules', () => {
  it('stale: «в работе» без активности ≥ порога; другие статусы и свежие — нет', () => {
    const s = snap({
      tasks: [
        t('1', { category: 'in_progress', lastActivity: '2026-12-25T09:00:00.000Z' }), // 5 days
        t('2', { category: 'in_progress', lastActivity: '2026-12-25T09:00:01.000Z' }), // < 5 days
        t('3', { category: 'todo', lastActivity: '2026-12-01T00:00:00.000Z' }),
      ],
    });
    const [sig] = evaluate(s, defaultConfig());
    expect(kinds(s)).toEqual(['stale:1']);
    expect(sig!.facts).toMatchObject({ task: 'P-1', idleDays: 5, threshold: 5 });
    expect(sig!.fingerprint).toBe('2026-12-25T09:00:00.000Z');
    expect(kinds(s, { ...defaultConfig(), staleDays: 3 })).toEqual(['stale:1', 'stale:2']);
    expect(kinds(s, { ...defaultConfig(), stale: false })).toEqual([]);
  });

  it('overdue: срок раньше сегодня; сегодня и без срока — нет; отпечаток — срок', () => {
    const s = snap({
      tasks: [
        t('1', { dueDate: '2026-12-27', assigneeIds: ['u1'] }),
        t('2', { dueDate: '2026-12-30' }),
        t('3'),
      ],
    });
    const out = evaluate(s, defaultConfig());
    expect(out.map((x) => x.key)).toEqual(['overdue:1']);
    expect(out[0]).toMatchObject({
      taskId: '1',
      userId: 'u1',
      fingerprint: '2026-12-27',
      facts: { dueDate: '2026-12-27', lateDays: 3 },
    });
  });

  it('blocking: цепочка blocks считается целиком, цикл не зацикливает, закрытые не в счёт', () => {
    const s = snap({
      tasks: [t('a'), t('b'), t('c'), t('d')],
      // a → b → c → a (cycle), d → x (x is closed: not in the snapshot)
      blocks: [
        { from: 'a', to: 'b' },
        { from: 'b', to: 'c' },
        { from: 'c', to: 'a' },
        { from: 'd', to: 'x' },
      ],
    });
    const out = evaluate(s, defaultConfig()).filter((x) => x.kind === 'blocking');
    expect(out.map((x) => [x.key, x.facts.count, x.facts.direct])).toEqual([
      ['blocking:a', 2, 1],
      ['blocking:b', 2, 1],
      ['blocking:c', 2, 1],
    ]);
    expect(out[0]!.facts.blocked).toEqual(['P-b', 'P-c']);
    expect(kinds(snap({ ...s, blocks: [{ from: 'a', to: 'b' }] }))).toEqual([]);
    expect(
      kinds(snap({ ...s, blocks: [{ from: 'a', to: 'b' }] }), {
        ...defaultConfig(),
        blockingMin: 1,
      }),
    ).toEqual(['blocking:a']);
  });

  it('milestone: мало дней и много открытых; без модуля goals (null) — нет', () => {
    const m = (id: string, date: string, open: number) => ({
      id,
      name: id,
      date,
      openTaskIds: Array.from({ length: open }, (_, i) => `${id}${i}`),
      total: open + 1,
    });
    const s = snap({
      milestones: [m('m1', '2027-01-06', 3), m('m2', '2027-01-07', 9), m('m3', '2027-01-02', 2)],
    });
    const out = evaluate(s, defaultConfig());
    expect(out.map((x) => x.key)).toEqual(['milestone:m1']);
    expect(out[0]!.facts).toMatchObject({ daysLeft: 7, open: 3, total: 4 });
    expect(out[0]!.fingerprint).toBe('2027-01-06:3');
    expect(kinds(snap({ milestones: null }))).toEqual([]);
  });

  it('overload: по оценкам — больше ёмкости; без оценок — больше N задач; без workload — нет', () => {
    const week = (id: string, u: string[], est: number | null, due = '2027-01-02') =>
      t(id, { dueDate: due, assigneeIds: u, estimateMin: est });
    const s = snap({
      tasks: [
        week('1', ['u1'], 30 * 60),
        week('2', ['u1', 'u2'], 24 * 60), // 12 h each
        week('3', ['u1'], 60 * 60, '2027-01-06'), // after the 7 days — not counted
      ],
      capacities: { u1: 40 },
    });
    const out = evaluate(s, defaultConfig());
    expect(out.map((x) => x.key)).toEqual(['overload:u1']);
    expect(out[0]!.facts).toMatchObject({ mode: 'hours', hours: 42, capacity: 40, count: 2 });
    expect(kinds({ ...s, capacities: { u1: 42 } })).toEqual([]);
    expect(kinds({ ...s, capacities: null })).toEqual([]);
    const many = snap({
      tasks: Array.from({ length: 11 }, (_, i) => week(String(i), ['u3'], null)),
      capacities: {},
    });
    expect(evaluate(many, defaultConfig())[0]!.facts).toMatchObject({ mode: 'count', count: 11 });
    expect(kinds(many, { ...defaultConfig(), overloadTasks: 11 })).toEqual([]);
  });

  it('reopens: ≥ порога и больше, чем неделей раньше', () => {
    expect(kinds(snap({ reopens: { recent: ['1', '2', '2'], previous: 1 } }))).toEqual([
      'reopens:p',
    ]);
    expect(kinds(snap({ reopens: { recent: ['1', '2', '3'], previous: 3 } }))).toEqual([]);
    expect(kinds(snap({ reopens: { recent: ['1', '2'], previous: 0 } }))).toEqual([]);
  });

  it('tone: только при настройке tone и не ниже порога', () => {
    const s = snap({
      tasks: [t('1'), t('2')],
      tone: [
        { taskId: '1', score: 8, reason: 'спор о сроках', commentIds: ['c2', 'c1'] },
        { taskId: '2', score: 4, reason: 'спокойно', commentIds: ['c3'] },
      ],
    });
    expect(kinds(s)).toEqual([]);
    const out = evaluate(s, { ...defaultConfig(), tone: true });
    expect(out.map((x) => x.key)).toEqual(['tone:1']);
    expect(out[0]!.fingerprint).toBe('c1,c2');
  });

  it('скрытый сигнал не виден, пока отпечаток тот же', () => {
    const s = snap({ tasks: [t('1', { dueDate: '2026-12-27' })] });
    const hidden = new Map([['overdue:1', '2026-12-27']]);
    expect(visible(evaluate(s, defaultConfig()), hidden)).toEqual([]);
    const moved = snap({ tasks: [t('1', { dueDate: '2026-12-28' })] });
    expect(visible(evaluate(moved, defaultConfig()), hidden).map((x) => x.key)).toEqual([
      'overdue:1',
    ]);
  });

  it('configOf: недопустимые и чужие ключи — по умолчанию', () => {
    expect(configOf({ staleDays: 2, overdue: false, junk: 1, blockingMin: -4 })).toEqual({
      ...defaultConfig(),
      staleDays: 2,
      overdue: false,
    });
    expect(configOf(null)).toEqual(defaultConfig());
  });

  it('explain, текст сводки и уведомления', () => {
    const s = snap({
      tasks: [
        t('1', { dueDate: '2026-12-27' }),
        t('2', { category: 'in_progress', lastActivity: '2026-12-01T00:00:00.000Z' }),
      ],
    });
    const out = evaluate(s, defaultConfig());
    expect(out.map((x) => explain(x))).toEqual([
      'P-2 «T2»: в работе без движения 29 дн. (порог 5)',
      'P-1 «T1»: срок 2026-12-27 прошёл 3 дн. назад',
    ]);
    const text = digestText(
      [
        {
          id: 'p',
          name: 'Сайт',
          key: 'P',
          canConfigure: false,
          notify: true,
          signals: out.map((x) => ({ ...x, why: explain(x) })),
        },
      ],
      1,
    );
    expect(text.split('\n')).toEqual([
      'Радар рисков: 2 сигн. в 1 проект(ах)',
      'P «Сайт»: 2',
      '• P-2 «T2»: в работе без движения 29 дн. (порог 5)',
      '…и ещё 1',
    ]);
    expect(radarBody({ overdue: 3, stale: 1 })).toBe(
      'Радар рисков: 4 — без движения 1, просрочено 3',
    );
  });
});
