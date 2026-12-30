import { describe, expect, it } from 'vitest';
import { resolveDate } from '@planar/module-ai/api';

// 2026-12-30 — Wednesday
const TODAY = '2026-12-30';

describe('команды: относительные даты (PLNRAPP-932)', () => {
  it.each([
    // weekdays: the nearest on or after today; «следующая»/next — the one of the next week
    ['пятница', '2027-01-01'],
    ['на пятницу', '2027-01-01'],
    ['в пятницу', '2027-01-01'],
    ['friday', '2027-01-01'],
    ['on Friday', '2027-01-01'],
    ['среда', TODAY],
    ['wednesday', TODAY],
    ['понедельник', '2027-01-04'],
    ['next friday', '2027-01-08'],
    ['следующую пятницу', '2027-01-08'],
    ['на следующий понедельник', '2027-01-04'],
    // days
    ['сегодня', TODAY],
    ['today', TODAY],
    ['завтра', '2026-12-31'],
    ['tomorrow', '2026-12-31'],
    ['послезавтра', '2027-01-01'],
    ['day after tomorrow', '2027-01-01'],
    // shifts from today
    ['через 3 дня', '2027-01-02'],
    ['in 3 days', '2027-01-02'],
    ['+3d', '2027-01-02'],
    ['через неделю', '2027-01-06'],
    ['in a week', '2027-01-06'],
    ['+1w', '2027-01-06'],
    ['через две недели', '2027-01-13'],
    ['in two weeks', '2027-01-13'],
    ['через месяц', '2027-01-30'],
    // periods
    ['на следующей неделе', '2027-01-04'],
    ['next week', '2027-01-04'],
    ['конец месяца', '2026-12-31'],
    ['end of month', '2026-12-31'],
    // absolute
    ['2027-02-03', '2027-02-03'],
    ['31.12', '2026-12-31'],
    ['15.01', '2027-01-15'],
    ['01.03.2027', '2027-03-01'],
  ])('«%s» → %s', (phrase, want) => {
    expect(resolveDate(phrase, TODAY)).toBe(want);
  });

  it.each([
    ['на неделю позже', '2026-12-27'],
    ['неделю позже', '2026-12-27'],
    ['a week later', '2026-12-27'],
    ['на 2 дня раньше', '2026-12-18'],
    ['2 days earlier', '2026-12-18'],
    ['на день позже', '2026-12-21'],
    ['one day later', '2026-12-21'],
  ])('«%s» — от текущего срока 2026-12-20 → %s', (phrase, want) => {
    expect(resolveDate(phrase, TODAY, '2026-12-20')).toBe(want);
  });

  it('«позже» без срока — от сегодня; месяц на конце короткого месяца', () => {
    expect(resolveDate('на неделю позже', TODAY, null)).toBe('2027-01-06');
    expect(resolveDate('+1m', '2027-01-31')).toBe('2027-02-28');
  });

  it('очистка — null, не дата — undefined', () => {
    for (const s of ['без срока', 'none', 'убрать']) expect(resolveDate(s, TODAY)).toBeNull();
    for (const s of ['неделя', 'когда-нибудь', 'someday', '2027-02-30', '', '   '])
      expect(resolveDate(s, TODAY)).toBeUndefined();
    expect(resolveDate(undefined, TODAY)).toBeUndefined();
  });
});
