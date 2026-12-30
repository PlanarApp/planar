import { describe, expect, it } from 'vitest';
import { busyFromIcs, zoned } from '../../src/rest/ext/dayplan.ics.js';
import {
  gaps,
  layoutDay,
  order,
  toHhmm,
  toMin,
  type LayoutInput,
  type PlanTask,
} from '../../src/rest/ext/dayplan.layout.js';

// PLNRAPP-936: day plan layout and the ICS reader
const task = (id: string, o: Partial<PlanTask> = {}): PlanTask => ({
  id,
  priority: 0,
  overdue: false,
  dueTime: null,
  minutes: 60,
  pinned: null,
  ...o,
});
const base = (o: Partial<LayoutInput> = {}): LayoutInput => ({
  workStart: toMin('09:00'),
  workEnd: toMin('18:00'),
  from: 0,
  busy: [],
  tasks: [],
  defaultMinutes: 60,
  capacity: null,
  ...o,
});
const hh = (b: { start: number; end: number }) => `${toHhmm(b.start)}-${toHhmm(b.end)}`;

describe('layoutDay', () => {
  it('задачи по порядку с начала рабочего дня, без оценки — оценка по умолчанию', () => {
    const r = layoutDay(
      base({ tasks: [task('a'), task('b', { minutes: null })], defaultMinutes: 30 }),
    );
    expect(r.blocks.map((b) => [b.taskId, hh(b), b.estimated])).toEqual([
      ['a', '09:00-10:00', true],
      ['b', '10:00-10:30', false],
    ]);
    expect(r.plannedMinutes).toBe(90);
    expect(r.freeMinutes).toBe(9 * 60 - 90);
    expect(r.overflow).toEqual([]);
  });

  it('порядок: просроченные, приоритет (без приоритета последним), время срока, ручной порядок', () => {
    const ids = order([
      task('none'),
      task('low', { priority: 4 }),
      task('urgent-late', { priority: 1, dueTime: '17:00' }),
      task('urgent-early', { priority: 1, dueTime: '10:00' }),
      task('overdue', { overdue: true }),
    ]).map((t) => t.id);
    expect(ids).toEqual(['overdue', 'urgent-early', 'urgent-late', 'low', 'none']);
  });

  it('встречи заняты; задача делится вокруг встречи кусками не короче 15 минут', () => {
    const r = layoutDay(
      base({
        busy: [
          { start: toMin('09:10'), end: toMin('09:30') },
          { start: toMin('10:00'), end: toMin('11:00') },
        ],
        tasks: [task('a', { minutes: 90 })],
      }),
    );
    // 09:00-09:10 is shorter than 15 min — skipped
    expect(r.blocks.map(hh)).toEqual(['09:30-10:00', '11:00-12:00']);
  });

  it('закреплённая задача стоит на своём времени, остальные перестраиваются вокруг', () => {
    const r = layoutDay(
      base({ tasks: [task('a'), task('pin', { pinned: toMin('09:00'), minutes: 30 })] }),
    );
    expect(r.blocks.map((b) => [b.taskId, hh(b), b.pinned])).toEqual([
      ['pin', '09:00-09:30', true],
      ['a', '09:30-10:30', false],
    ]);
  });

  it('сегодня план начинается с текущего времени', () => {
    const r = layoutDay(base({ from: toMin('13:05'), tasks: [task('a')] }));
    expect(r.blocks.map(hh)).toEqual(['13:05-14:05']);
  });

  it('перегруз: не влезающее по времени и сверх ёмкости — в overflow с причиной', () => {
    const r = layoutDay(
      base({
        workEnd: toMin('11:00'),
        tasks: [task('a'), task('b'), task('c')],
      }),
    );
    expect(r.overflow).toEqual([{ taskId: 'c', minutes: 60, estimated: true, reason: 'time' }]);
    const cap = layoutDay(
      base({ capacity: 90, tasks: [task('a'), task('b'), task('c', { minutes: 30 })] }),
    );
    expect(cap.blocks.map((b) => b.taskId)).toEqual(['a', 'c']);
    expect(cap.overflow.map((o) => [o.taskId, o.reason])).toEqual([['b', 'capacity']]);
  });

  it('gaps: свободное время за вычетом пересекающихся интервалов', () => {
    expect(
      gaps(0, 100, [
        { start: 10, end: 30 },
        { start: 20, end: 40 },
        { start: 90, end: 120 },
      ]),
    ).toEqual([
      { start: 0, end: 10 },
      { start: 40, end: 90 },
    ]);
  });
});

const ics = (...events: string[]) =>
  [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    ...events.map((e) => `BEGIN:VEVENT\r\n${e.trim().replace(/\n/g, '\r\n')}\r\nEND:VEVENT`),
    'END:VCALENDAR',
  ].join('\r\n');
const busy = (text: string, date = '2026-12-30', zone = 'Europe/Moscow') =>
  busyFromIcs(text, date, zone).map((b) => `${toHhmm(b.start)}-${toHhmm(b.end)} ${b.title}`);

describe('busyFromIcs', () => {
  it('UTC, TZID и плавающее время переводятся в часы пользователя; DURATION', () => {
    const t = ics(
      'UID:1\nDTSTART:20261230T070000Z\nDTEND:20261230T080000Z\nSUMMARY:Стендап',
      'UID:2\nDTSTART;TZID=Europe/Berlin:20261230T120000\nDURATION:PT30M\nSUMMARY:Берлин',
      'UID:3\nDTSTART:20261230T160000\nDTEND:20261230T163000\nSUMMARY:Плавающее',
    );
    expect(busy(t)).toEqual(['10:00-11:00 Стендап', '14:00-14:30 Берлин', '16:00-16:30 Плавающее']);
  });

  it('пропускает весь день, отменённые, свободные и другие дни; VALARM не мешает', () => {
    const t = ics(
      'UID:1\nDTSTART;VALUE=DATE:20261230\nDTEND;VALUE=DATE:20261231\nSUMMARY:Весь день',
      'UID:2\nDTSTART:20261230T070000Z\nDTEND:20261230T080000Z\nSTATUS:CANCELLED',
      'UID:3\nDTSTART:20261230T090000Z\nDTEND:20261230T100000Z\nTRANSP:TRANSPARENT',
      'UID:4\nDTSTART:20261231T090000Z\nDTEND:20261231T100000Z\nSUMMARY:Завтра',
      'UID:5\nDTSTART:20261230T100000Z\nDTEND:20261230T110000Z\nSUMMARY:Есть\nBEGIN:VALARM\nDURATION:PT15M\nEND:VALARM',
    );
    expect(busy(t)).toEqual(['13:00-14:00 Есть']);
  });

  it('встреча через полночь обрезается границами дня', () => {
    const t = ics('UID:1\nDTSTART:20261229T200000Z\nDTEND:20261229T220000Z\nSUMMARY:Ночь');
    expect(busy(t)).toEqual(['00:00-01:00 Ночь']);
  });

  it('RRULE WEEKLY BYDAY с INTERVAL, EXDATE и перенос экземпляра (RECURRENCE-ID)', () => {
    // 2026-12-30 is a Wednesday; the series started on Monday 2026-12-14
    const weekly = (extra = '') =>
      `UID:w\nDTSTART;TZID=Europe/Moscow:20261214T100000\nDTEND;TZID=Europe/Moscow:20261214T110000\nRRULE:FREQ=WEEKLY;BYDAY=MO,WE\nSUMMARY:Планёрка${extra}`;
    expect(busy(ics(weekly()))).toEqual(['10:00-11:00 Планёрка']);
    expect(busy(ics(weekly('\nEXDATE;TZID=Europe/Moscow:20261230T100000')))).toEqual([]);
    const every2 = ics(weekly().replace('BYDAY=MO,WE', 'INTERVAL=2;BYDAY=MO,WE'));
    expect(busy(every2)).toEqual(['10:00-11:00 Планёрка']); // weeks 14.12, 28.12
    expect(busy(every2, '2026-12-23')).toEqual([]);
    const moved = ics(
      weekly(),
      'UID:w\nRECURRENCE-ID;TZID=Europe/Moscow:20261230T100000\nDTSTART;TZID=Europe/Moscow:20261230T150000\nDTEND;TZID=Europe/Moscow:20261230T153000\nSUMMARY:Планёрка',
    );
    expect(busy(moved)).toEqual(['15:00-15:30 Планёрка']);
  });

  it('RRULE DAILY с UNTIL и COUNT, MONTHLY по дню недели', () => {
    const daily = (r: string) =>
      ics(
        `UID:d\nDTSTART:20261228T060000Z\nDTEND:20261228T061500Z\nRRULE:FREQ=DAILY;${r}\nSUMMARY:D`,
      );
    expect(busy(daily('UNTIL=20261230T235959Z'))).toEqual(['09:00-09:15 D']);
    expect(busy(daily('UNTIL=20261229T235959Z'))).toEqual([]);
    expect(busy(daily('COUNT=3'))).toEqual(['09:00-09:15 D']);
    expect(busy(daily('COUNT=2'))).toEqual([]);
    // the last Wednesday of the month
    const monthly = ics(
      'UID:m\nDTSTART:20261028T120000Z\nDTEND:20261028T130000Z\nRRULE:FREQ=MONTHLY;BYDAY=-1WE\nSUMMARY:M',
    );
    expect(busy(monthly)).toEqual(['15:00-16:00 M']);
    expect(busy(monthly, '2026-12-23')).toEqual([]);
  });

  it('свёрнутые строки и экранирование в SUMMARY; неизвестная TZID — зона пользователя', () => {
    const t = ics(
      'UID:1\nDTSTART;TZID=Russian Standard Time:20261230T100000\nDTEND;TZID=Russian Standard Time:20261230T110000\nSUMMARY:Обзор\\, итоги\\;\n  года',
    );
    expect(busy(t)).toEqual(['10:00-11:00 Обзор, итоги; года']);
  });

  it('zoned учитывает переход на летнее время', () => {
    expect(new Date(zoned(2026, 3, 29, 12, 0, 0, 'Europe/Berlin')).toISOString()).toBe(
      '2026-03-29T10:00:00.000Z',
    );
    expect(new Date(zoned(2026, 1, 15, 12, 0, 0, 'Europe/Berlin')).toISOString()).toBe(
      '2026-01-15T11:00:00.000Z',
    );
  });
});
