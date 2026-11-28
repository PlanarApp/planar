import { describe, expect, it } from 'vitest';
import { shownColumns } from '../columns';
import { TITLE_MIN, autoWidth, parentWidth, textWidth, titleRoom } from '../widths';
import type { TaskView } from '../../../tasks';

const ctx = {
  labels: new Map<string, string>(),
  labelNames: false,
  projects: new Map<string, string>(),
  priority: () => 'High',
  locale: 'ru',
};

describe('PLNRAPP-911 ширины колонок и место под название', () => {
  it('пустая колонка — по иконке, без запаса до 64 px', () => {
    const t = { assigneeIds: [], labelIds: [], priority: 0 } as unknown as TaskView;
    expect(autoWidth('assignee', [t], ctx)).toBe(32);
    expect(autoWidth('priority', [t], ctx)).toBe(32);
    expect(autoWidth('labels', [t], ctx)).toBe(32);
  });
  it('Git и AI — по замеру содержимого в строках (самое широкое), без постоянных 72/96 px', () => {
    const a = { id: 'a' } as unknown as TaskView;
    const b = { id: 'b' } as unknown as TaskView;
    // не замерены / пустые — минимальная ширина
    expect(autoWidth('git', [a, b], ctx)).toBe(32);
    expect(autoWidth('ai', [a], ctx)).toBe(32);
    const m = new Map([
      ['git|a', 10],
      ['git|b', 61],
      ['aiCost|a', 40.2],
    ]);
    const x = { ...ctx, measured: (c: string, id: string) => m.get(`${c}|${id}`) };
    expect(autoWidth('git', [a, b], x)).toBe(61 + 4);
    expect(autoWidth('git', [a], x)).toBe(32); // задача b скрыта фильтром — не расширяет
    expect(autoWidth('aiCost', [a, b], x)).toBe(45);
  });
  it('метки скрыты уже 1024 px, остальные колонки — до мобильного брейкпоинта 768', () => {
    const cols = ['project', 'labels', 'priority'] as const;
    expect(shownColumns(cols, 1024)).toEqual(cols);
    expect(shownColumns(cols, 1023)).toEqual(['project', 'priority']);
    expect(shownColumns(cols, 767)).toEqual([]);
  });
  it('место под название — ширина строки минус колонки, отступы и элементы перед названием', () => {
    const o = { cols: [100, 100], status: true, depth: 0, fold: false, extra: 0 };
    // 28 отступов + чекбокс 16 + меню 28 + статус 28 + колонки 200 + 4 зазора по 8
    expect(titleRoom(600, o)).toBe(600 - 28 - 16 - 28 - 28 - 200 - 32);
    // подзадача: отступ глубины и шеврон
    expect(titleRoom(600, { ...o, depth: 2, fold: true })).toBe(titleRoom(600, o) - 40 - 12 - 16);
    expect(titleRoom(600, { ...o, extra: 50 })).toBe(titleRoom(600, o) - 50);
    expect(TITLE_MIN).toBe(160);
  });
  it('метка родителя — по своему тексту в пределах min-w-20…max-w-48, плюс зазор', () => {
    expect(parentWidth({ key: 'A-1', title: '' })).toBe(80 + 4);
    expect(parentWidth({ key: 'PLNRAPP-179', title: 'Интеграция с GitHub и много текста' })).toBe(
      192 + 4,
    );
    const mid = { key: 'A-1', title: 'Родитель средний' };
    const natural = textWidth(mid.key, 12) + 4 + textWidth(mid.title, 12) + 4 + textWidth('›', 12);
    expect(parentWidth(mid)).toBe(Math.ceil(natural) + 4);
  });
});
