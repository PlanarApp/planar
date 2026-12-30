import { describe, expect, it } from 'vitest';
import { navPath, navTarget } from '../nav';

// PLNRAPP-937: navigation phrases of the palette, spoken or typed
describe('navTarget', () => {
  it('«открой PLNRAPP-123» — ключ в любом виде, как его пишет распознавание', () => {
    for (const s of [
      'открой PLNRAPP-123',
      'Открой задачу PLNRAPP 123.',
      'перейди к plnrapp123',
      'open PLNRAPP-123',
      'покажи задачу PLNRAPP-7',
    ])
      expect(navTarget(s), s).toMatchObject({ kind: 'task' });
    expect(navTarget('открой PLNRAPP 123')).toEqual({ kind: 'task', ref: 'PLNRAPP-123' });
  });

  it('«открой задачу 12» — ключ текущего проекта; вне проекта — не навигация', () => {
    expect(navTarget('открой задачу 12', 'RDM')).toEqual({ kind: 'task', ref: 'RDM-12' });
    expect(navTarget('открой задачу номер 12', 'RDM')).toEqual({ kind: 'task', ref: 'RDM-12' });
    expect(navTarget('open task #5', 'RDM')).toEqual({ kind: 'task', ref: 'RDM-5' });
    expect(navTarget('открой задачу 12')).toBeNull();
  });

  it('«покажи мой день», «что у меня просрочено», «мои задачи», «входящие», «упоминания»', () => {
    expect(navTarget('покажи мой день')).toEqual({ kind: 'work', w: 'day' });
    expect(navTarget('Мой день')).toEqual({ kind: 'work', w: 'day' });
    expect(navTarget('что у меня просрочено?')).toEqual({ kind: 'work', w: 'day' });
    expect(navTarget("what's overdue")).toBeNull(); // no lead word
    expect(navTarget('what is overdue')).toEqual({ kind: 'work', w: 'day' });
    expect(navTarget('открой мои задачи')).toEqual({ kind: 'work', w: 'assigned' });
    expect(navTarget('покажи входящие')).toEqual({ kind: 'work', w: 'activity' });
    expect(navTarget('открой упоминания')).toEqual({ kind: 'work', w: 'mentions' });
  });

  it('команды и поиск — не навигация', () => {
    for (const s of [
      'перенеси мои просроченные на пятницу',
      'создай задачу позвонить клиенту',
      'мой день рождения',
      'PLNRAPP-123',
      '',
    ])
      expect(navTarget(s), s).toBeNull();
  });

  it('navPath', () => {
    expect(navPath({ kind: 'task', ref: 'RDM-1' })).toBe('/t/RDM-1');
    expect(navPath({ kind: 'work', w: 'day' })).toEqual({ path: '/w/work', query: { w: 'day' } });
  });
});
