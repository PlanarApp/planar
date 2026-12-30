// PLNRAPP-935: «Радар рисков» in «My day» — signals of the level's projects with why, «Не важно», refresh.
import 'fake-indexeddb/auto';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createI18n } from 'vue-i18n';
import { createMemoryHistory, createRouter } from 'vue-router';
import ru from '../../i18n/ru';
import type { RadarFeed } from '../radar';

const calls: [string, string, unknown?][] = [];
let feed: RadarFeed;
vi.mock('../../api/http', () => ({
  api: vi.fn(async (method: string, url: string, body?: unknown) => {
    calls.push([method, url, body]);
    return method === 'GET' ? { data: feed } : { data: {} };
  }),
}));
vi.mock('../../modules/registry', () => ({
  enabledForProject: (id: string, p?: string[]) => id === 'radar' && !!p?.includes('p1'),
}));

const RadarPanel = (await import('../RadarPanel.vue')).default;
const i18n = createI18n({ legacy: false, locale: 'ru', messages: { ru } });
const router = createRouter({
  history: createMemoryHistory(),
  routes: [{ path: '/', component: {} }],
});
enableAutoUnmount(afterEach);

const signal = (kind: 'overdue' | 'stale', key: string) => ({
  key: `${kind}:${key}`,
  kind,
  projectId: 'p1',
  taskId: key,
  userId: null,
  facts: { task: 'P-1', title: 'Релиз', dueDate: '2026-12-01', lateDays: 3 },
  fingerprint: '2026-12-01',
  why: '',
});
const mk = (projectIds: string[]) =>
  mount(RadarPanel, { props: { projectIds }, global: { plugins: [i18n, router] } });

describe('RadarPanel', () => {
  it('сигналы проектов уровня с объяснением; «Не важно» — скрыть и перечитать', async () => {
    feed = {
      generatedAt: '',
      today: '2026-12-04',
      hidden: 0,
      projects: [
        {
          id: 'p1',
          name: 'Сайт',
          key: 'P',
          canConfigure: false,
          notify: true,
          signals: [signal('overdue', 't1')],
        },
        {
          id: 'p2',
          name: 'Чужой',
          key: 'Q',
          canConfigure: false,
          notify: true,
          signals: [signal('overdue', 't2')],
        },
      ],
    };
    calls.length = 0;
    const w = mk(['p1']);
    await flushPromises();
    const rows = w.findAll('[data-testid="radar-signal"]');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.text()).toContain('Просрочено');
    expect(rows[0]!.text()).toContain('Срок 2026-12-01 прошёл 3 дн. назад');
    expect(w.find('[data-testid="radar-settings"]').exists()).toBe(false);
    await w.find('[data-testid="radar-dismiss"]').trigger('click');
    await flushPromises();
    expect(calls).toEqual([
      ['GET', '/api/v1/radar', undefined],
      ['POST', '/api/v1/radar/dismiss', { key: 'overdue:t1', fingerprint: '2026-12-01' }],
      ['GET', '/api/v1/radar', undefined],
    ]);
  });

  it('модуль выключен в проектах уровня — блока нет и запроса нет', async () => {
    calls.length = 0;
    const w = mk(['p2']);
    await flushPromises();
    expect(w.find('[data-testid="radar"]').exists()).toBe(false);
    expect(calls).toEqual([]);
  });
});
