import { z } from 'zod';
import type { ExtArea, ExtOp } from './types.js';
import { getPrefs, planDay, setPrefs } from './dayplan.service.js';

// PLNRAPP-936: day plan — «My day» tasks laid out in the working hours around the calendar meetings
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'HH:MM');

const ops: ExtOp[] = [
  {
    tool: 'get_day_plan',
    description:
      'План моего дня: задачи «Моего дня» (срок в этот день, сегодня — и просроченные; или закреплённые startDate+startTime на этот день) разложены по рабочим часам вокруг встреч подключённого календаря. Порядок: закреплённые на своём времени, затем просроченные, приоритет, время срока, ручной порядок; нет оценки — оценка по умолчанию (estimated=false). Сегодня план начинается с текущего времени. overflow — что не помещается (reason: time | capacity). Закрепить задачу на время — update_task startDate+startTime, перенести — dueDate',
    method: 'get',
    path: '/api/v1/me/day-plan',
    shape: { date: z.iso.date().optional().describe('YYYY-MM-DD, по умолчанию сегодня') },
    write: false,
    run: (d, u, i) => planDay(d, u, (i as { date?: string }).date),
  },
  {
    tool: 'get_day_plan_prefs',
    description:
      'Мои настройки плана дня: рабочие часы, оценка по умолчанию (минуты) и подключён ли календарь (ICS-ссылка не выдаётся)',
    method: 'get',
    path: '/api/v1/me/day-plan/prefs',
    shape: {},
    write: false,
    run: (d, u) => getPrefs(d, u),
  },
  {
    tool: 'set_day_plan_prefs',
    description:
      'Изменить мои настройки плана дня: рабочие часы (HH:MM), оценка по умолчанию в минутах, ICS-ссылка календаря (http(s)/webcal; null — отключить)',
    method: 'put',
    path: '/api/v1/me/day-plan/prefs',
    shape: {
      workStart: time.optional(),
      workEnd: time.optional(),
      defaultMinutes: z.number().int().min(5).max(480).optional(),
      icsUrl: z.string().min(1).max(2000).nullable().optional(),
    },
    write: true,
    run: (d, u, i) => setPrefs(d, u, i as Parameters<typeof setPrefs>[2]),
  },
];

export const area: ExtArea = { name: 'dayplan', ops };
