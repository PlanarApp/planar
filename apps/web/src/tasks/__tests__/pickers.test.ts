import 'fake-indexeddb/auto';
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createI18n } from 'vue-i18n';
import en from '../../i18n/en';
import ru from '../../i18n/ru';
import {
  AssigneePicker,
  DueDatePicker,
  LabelPicker,
  PriorityPicker,
  StatusPicker,
  TaskDatesPicker,
} from '../index';
import { localToday } from '../../views/filter';
import { resetBreakpoint } from '../../ui/useBreakpoint';
import { ids, reset } from './data';

beforeEach(reset);
const i18n = createI18n({
  legacy: false,
  locale: 'ru',
  fallbackLocale: 'ru',
  messages: { ru, en },
});
const opts = { global: { plugins: [i18n] }, attachTo: document.body };
const key = async (k: string) => {
  const el = document.body.querySelector('[role="listbox"]')!.parentElement!;
  el.querySelector('input')!.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
  await flushPromises();
};
const open = async (w: ReturnType<typeof mount>) => {
  await w.find('button').trigger('click');
  await flushPromises();
};

describe('tasks:pickers', () => {
  it('StatusPicker: ↓ Enter выбирает статус', async () => {
    const w = mount(StatusPicker, { ...opts, props: { spaceId: ids.space, modelValue: ids.todo } });
    await flushPromises();
    await open(w);
    await key('ArrowDown');
    await key('Enter');
    expect(w.emitted('update:modelValue')?.[0]).toEqual([ids.done]);
    w.unmount();
  });
  it('PriorityPicker: ↓ Enter выбирает приоритет', async () => {
    const w = mount(PriorityPicker, { ...opts, props: { modelValue: 0 } });
    await open(w);
    await key('ArrowDown');
    await key('Enter');
    expect(w.emitted('update:modelValue')?.[0]).toEqual([1]);
    w.unmount();
  });
  it('PriorityPicker: compact без приоритета рендерит видимый значок', () => {
    const w = mount(PriorityPicker, { ...opts, props: { modelValue: 0, compact: true } });
    expect(w.find('button svg').exists()).toBe(true);
    w.unmount();
  });
  it('AssigneePicker: множественный выбор, деактивированные не показаны', async () => {
    const w = mount(AssigneePicker, { ...opts, props: { spaceId: ids.space, modelValue: [] } });
    await open(w);
    await vi.waitFor(() =>
      expect(document.body.querySelectorAll('[role="option"]')).toHaveLength(1),
    );
    await key('Enter');
    expect(w.emitted('update:modelValue')?.[0]).toEqual([[ids.ann]]);
    w.unmount();
  });
  it('PriorityPicker: Popover монтируется лениво; фокус с клавиатуры сохраняется, клик открывает', async () => {
    const w = mount(PriorityPicker, { ...opts, props: { modelValue: 0 } });
    expect(document.body.querySelector('[aria-expanded]')).toBeNull(); // a light button without reka-ui
    const plain = w.find('button').element;
    expect(plain.getAttribute('aria-label')).toBeTruthy();
    plain.focus();
    plain.dispatchEvent(new FocusEvent('focus')); // keyboard focus (in happy-dom :focus-visible is not computed)
    await flushPromises();
    const trigger = w.find('button').element;
    expect(trigger.getAttribute('aria-expanded')).toBe('false'); // the Popover trigger
    expect(document.activeElement).toBe(trigger);
    expect(trigger.getAttribute('aria-label')).toBe(plain.getAttribute('aria-label'));
    await w.find('button').trigger('click'); // Enter and Space on a button are click
    await flushPromises();
    const list = document.body.querySelector('[role="listbox"]')!;
    expect(list).not.toBeNull();
    expect(list.parentElement!.contains(document.activeElement)).toBe(true); // focus in the picker window
    w.unmount();
  });
  it('PriorityPicker: клик без наведения и фокуса открывает окно сразу', async () => {
    const w = mount(PriorityPicker, { ...opts, props: { modelValue: 0 } });
    await open(w);
    expect(document.body.querySelector('[role="listbox"]')).not.toBeNull();
    w.unmount();
  });
  it('LabelPicker PJ-5: «Создать» только для новой метки и только с projectId', async () => {
    const type = async (v: string) => {
      const input = document.body
        .querySelector('[role="listbox"]')!
        .parentElement!.querySelector('input')!;
      input.value = v;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await flushPromises();
    };
    const w = mount(LabelPicker, {
      ...opts,
      props: { spaceId: ids.space, projectId: ids.project, modelValue: [] },
    });
    await open(w);
    await type('new-one');
    expect(document.body.textContent).toContain('Создать «new-one»');
    await type('BUG'); // exists (case-insensitive)
    expect(document.body.textContent).not.toContain('Создать');
    w.unmount();
    const s = mount(LabelPicker, { ...opts, props: { spaceId: ids.space, modelValue: [] } });
    await open(s);
    await type('new-one');
    expect(document.body.textContent).not.toContain('Создать');
    s.unmount();
  });
  it('DueDatePicker: ленивый Popover, клик открывает поле даты', async () => {
    const w = mount(DueDatePicker, { ...opts, props: { modelValue: null } });
    expect(document.body.querySelector('[aria-expanded]')).toBeNull();
    await open(w);
    expect(document.body.querySelector('input[type="date"]')).not.toBeNull();
    w.unmount();
  });

  describe('TaskDatesPicker (PLNRAPP-208)', () => {
    const value = (start: string | null, due: string | null) => {
      const w = mount(TaskDatesPicker, { ...opts, props: { start, due } });
      const v = w.find('[data-testid=task-dates-value]');
      const res = {
        text: v.exists() ? v.text() : '',
        alarm: w.find('[data-testid=task-dates-due]').exists(),
        // the color of each date: start, due (the separator is not a date)
        tones: v.exists()
          ? v
              .findAll(':scope > span:not(.text-fg-muted)')
              .map((x) => x.classes().find((c) => c.startsWith('text-')))
          : [],
      };
      w.unmount();
      return res;
    };
    const y = new Date().getFullYear();
    it('без дат — только иконка', () => {
      expect(value(null, null)).toEqual({ text: '', alarm: false, tones: [] });
    });
    it('период, только начало, только срок', () => {
      expect(value(`${y + 1}-11-12`, `${y + 1}-11-19`).text).toBe(
        `12 нояб. ${y + 1} – 19 нояб. ${y + 1}`,
      );
      expect(value(`${y + 1}-11-12`, null).text).toBe(`с 12 нояб. ${y + 1}`);
      expect(value(null, `${y + 1}-11-20`)).toMatchObject({
        alarm: true,
        tones: ['text-due-future'],
      });
    });
    it('каждая дата своим цветом: прошлое — красным, сегодня — зелёным, будущее — цветом текста', () => {
      expect(value(null, localToday(-1)).tones).toEqual(['text-due-overdue']);
      expect(value(localToday(-5), localToday()).tones).toEqual([
        'text-due-overdue',
        'text-due-today',
      ]);
      expect(value(localToday(), localToday(3)).tones).toEqual([
        'text-due-today',
        'text-due-future',
      ]);
      expect(value(localToday(2), null).tones).toEqual(['text-due-future']);
    });
    it('диалог: начало и срок, очистка обеих', async () => {
      const w = mount(TaskDatesPicker, { ...opts, props: { start: null, due: '2026-11-20' } });
      await open(w);
      const inputs = document.body.querySelectorAll<HTMLInputElement>('input[type="date"]');
      expect(inputs).toHaveLength(2);
      inputs[0]!.value = '2026-11-12';
      inputs[0]!.dispatchEvent(new Event('input'));
      expect(w.emitted('update:start')?.[0]).toEqual(['2026-11-12']);
      const clear = [...document.body.querySelectorAll('button')].find(
        (b) => b.textContent?.trim() === 'Очистить',
      )!;
      clear.click();
      await flushPromises();
      expect(w.emitted('update:due')?.at(-1)).toEqual([null]);
      w.unmount();
    });
    it('время — необязательное, поле появляется только у заданной даты; в значении — после даты', async () => {
      const w = mount(TaskDatesPicker, {
        ...opts,
        props: { start: null, due: '2026-11-20', dueTime: '14:30' },
      });
      expect(w.get('[data-testid=task-dates-value]').text()).toContain('14:30');
      await open(w);
      const times = document.body.querySelectorAll<HTMLInputElement>('input[type="time"]');
      expect(times).toHaveLength(1); // no start date — no start time
      expect(times[0]!.value).toBe('14:30');
      times[0]!.value = '09:00';
      times[0]!.dispatchEvent(new Event('input'));
      expect(w.emitted('update:dueTime')?.[0]).toEqual(['09:00']);
      w.unmount();
    });
    it('PLNRAPP-922: без задачи «Сегодня»/«Завтра» ставят срок новой задачи и закрывают выбор', async () => {
      const w = mount(TaskDatesPicker, { ...opts, props: { start: null, due: localToday() } });
      await open(w);
      const today = document.body.querySelector('[data-testid=day-options-today]')!;
      expect(today.getAttribute('aria-pressed')).toBe('true');
      document.body.querySelector<HTMLElement>('[data-testid=day-options-tomorrow]')!.click();
      await flushPromises();
      expect(w.emitted('update:due')?.[0]).toEqual([localToday(1)]);
      expect(w.emitted('update:open')?.at(-1)).toEqual([false]);
      w.unmount();
    });
    it('«Напомнить за» — только при времени срока, по умолчанию 10 минут', async () => {
      const w = mount(TaskDatesPicker, { ...opts, props: { start: null, due: '2026-11-20' } });
      await open(w);
      expect(document.body.querySelector('[data-testid=task-due-remind]')).toBeNull();
      w.unmount();
      const w2 = mount(TaskDatesPicker, {
        ...opts,
        props: { start: null, due: '2026-11-20', dueTime: '14:30' },
      });
      await open(w2);
      const sel = document.body.querySelector<HTMLSelectElement>('[data-testid=task-due-remind]')!;
      expect(sel.value).toBe('10');
      sel.value = '60';
      sel.dispatchEvent(new Event('change'));
      expect(w2.emitted('update:dueRemindMin')?.[0]).toEqual([60]);
      w2.unmount();
    });
  });
});

describe('tasks:pickers mobile', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    resetBreakpoint();
  });
  it('PLNRAPP-824: StatusPicker в мобильной раскладке — лист на всю ширину, высота списка прежняя (max-h-60)', async () => {
    vi.stubGlobal('matchMedia', (q: string) => ({
      matches: true,
      media: q,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    resetBreakpoint();
    const w = mount(StatusPicker, { ...opts, props: { spaceId: ids.space, modelValue: ids.todo } });
    await flushPromises();
    await open(w);
    const list = document.body.querySelector('[data-testid=sheet] [role="listbox"]')!;
    expect(list).not.toBeNull();
    const box = list.parentElement!.classList;
    expect(box.contains('w-full')).toBe(true); // not a fixed 14rem — half of a phone screen
    expect(box.contains('w-56')).toBe(false);
    expect(list.classList.contains('max-h-60')).toBe(true);
    expect(list.classList.contains('max-h-[60vh]')).toBe(false);
    w.unmount();
  });
  it('PLNRAPP-809: селекторы дат в мобильной раскладке — лист на всю ширину, на десктопе прежние 14rem', async () => {
    vi.stubGlobal('matchMedia', (q: string) => ({
      matches: true,
      media: q,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    resetBreakpoint();
    for (const w of [
      mount(DueDatePicker, { ...opts, props: { modelValue: null } }),
      mount(TaskDatesPicker, { ...opts, props: { start: null, due: null } }),
    ]) {
      await open(w);
      // the picker body: the first child of the sheet content wrapper (Popover.vue, mobile)
      const body = document.body.querySelector('[data-testid=sheet] .p-3 > div')!;
      expect(body.querySelector('input[type="date"]')).not.toBeNull();
      const box = body.classList;
      expect(box.contains('w-full')).toBe(true);
      expect(box.contains('md:w-56')).toBe(true);
      expect(box.contains('w-56')).toBe(false);
      w.unmount();
    }
  });
});
