/**
 * PLNRAPP-932: a date of a text command → `YYYY-MM-DD`. The model passes a date either as ISO or as the user said it
 * («на пятницу», «на неделю позже», «next friday», «+3d»); the arithmetic is done here, not by the model.
 * Relative to `today` (the client's local day), «позже/раньше/later/earlier» — to the task's current date.
 */

const DAY = 86_400_000;
const parse = (d: string) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
export const addDays = (d: string, n: number) => iso(parse(d) + n * DAY);
/** 1 — Monday … 7 — Sunday */
const weekday = (d: string) => ((new Date(parse(d)).getUTCDay() + 6) % 7) + 1;
function addMonths(d: string, n: number) {
  const x = new Date(parse(d));
  const day = x.getUTCDate();
  x.setUTCDate(1);
  x.setUTCMonth(x.getUTCMonth() + n);
  const last = new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1, 0)).getUTCDate();
  x.setUTCDate(Math.min(day, last));
  return iso(x.getTime());
}

// stems: «пятница», «пятницу», «пятн.»; «friday», «fri»
const WEEKDAYS: [RegExp, number][] = [
  [/^(понедельник\S*|пн|monday|mon)$/, 1],
  [/^(вторник\S*|вт|tuesday|tue|tues)$/, 2],
  [/^(сред\S*|ср|wednesday|wed)$/, 3],
  [/^(четверг\S*|чт|thursday|thu|thur|thurs)$/, 4],
  [/^(пятниц\S*|пт|friday|fri)$/, 5],
  [/^(суббот\S*|сб|saturday|sat)$/, 6],
  [/^(воскресень\S*|вс|sunday|sun)$/, 7],
];
const NUMBERS: Record<string, number> = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  ten: 10,
  один: 1,
  одну: 1,
  одна: 1,
  два: 2,
  две: 2,
  три: 3,
  четыре: 4,
  пять: 5,
  шесть: 6,
  семь: 7,
  десять: 10,
  пару: 2,
  пара: 2,
};
const unitDays = (u: string): number | 'month' | null => {
  if (/^(d|day|days|д|дн|день|дня|дней)$/.test(u)) return 1;
  if (/^(w|wk|week|weeks|н|нед|неделю|недели|недель|неделя)$/.test(u)) return 7;
  if (/^(m|mo|month|months|мес|месяц|месяца|месяцев)$/.test(u)) return 'month';
  return null;
};
const shift = (d: string, n: number, u: number | 'month') =>
  u === 'month' ? addMonths(d, n) : addDays(d, n * u);

/** the nearest given weekday on or after `from` */
const onOrAfter = (from: string, wd: number) => addDays(from, (wd - weekday(from) + 7) % 7);

/**
 * `YYYY-MM-DD`; null — clear the date («без срока», «none»); undefined — not a date.
 * `current` — the task's date for «позже/раньше» (none — from today).
 */
export function resolveDate(
  phrase: string | null | undefined,
  today: string,
  current: string | null = null,
): string | null | undefined {
  if (phrase == null) return undefined;
  const raw = phrase.toLowerCase().trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (m) return valid(+m[1]!, +m[2]!, +m[3]!);
  m = /^(\d{1,2})[./](\d{1,2})(?:[./](\d{2,4}))?$/.exec(raw);
  if (m) {
    const y = m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : +today.slice(0, 4);
    const d = valid(y, +m[2]!, +m[1]!);
    // a day without a year that has passed — next year
    return d && !m[3] && d < today ? valid(y + 1, +m[2]!, +m[1]!) : d;
  }
  const s = raw
    .replace(/ё/g, 'е')
    .replace(/[«»"',.!?]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return undefined;
  if (/^(none|null|clear|no date|no due date|remove|без срока|без даты|убрать|нет|снять)$/.test(s))
    return null;
  // «на», «в», «к», «до», «by», «on», «to», «until» before the date itself
  const words = s
    .split(' ')
    .filter((w) => !/^(на|в|во|к|ко|до|by|on|to|until|for|the|срок|due)$/.test(w));
  const t = words.join(' ');
  if (/^(today|сегодня|сегодняшний день)$/.test(t)) return today;
  if (/^(tomorrow|завтра)$/.test(t)) return addDays(today, 1);
  if (/^(day after tomorrow|послезавтра)$/.test(t)) return addDays(today, 2);
  if (/^(yesterday|вчера)$/.test(t)) return addDays(today, -1);
  if (/^(next week|следующ\S* недел\S*)$/.test(t)) return addDays(today, 8 - weekday(today)); // Monday of the next week
  if (/^(end of (the )?week|конец недели|конца недели)$/.test(t)) return onOrAfter(today, 5);
  if (/^(end of (the )?month|конец месяца|конца месяца)$/.test(t))
    return iso(Date.UTC(+today.slice(0, 4), +today.slice(5, 7), 0));
  if (/^(next month|следующ\S* месяц\S*)$/.test(t)) return addMonths(today, 1);

  // weekdays: «пятница», «эту пятницу», «следующую пятницу», «next friday», «this friday»
  const next = /^(next|следующ\S*)$/.test(words[0] ?? '');
  const rest = words.filter((w) => !/^(next|this|coming|следующ\S*|эт\S*|ближайш\S*)$/.test(w));
  if (rest.length === 1) {
    const wd = WEEKDAYS.find(([re]) => re.test(rest[0]!))?.[1];
    if (wd) {
      const d = onOrAfter(today, wd);
      if (!next) return d;
      // «next friday» — the one of the next week
      const nextWeek = addDays(today, 8 - weekday(today));
      return d >= nextWeek ? d : addDays(d, 7);
    }
  }

  // shifts: «+3d», «+1w», «-2d»; «через 3 дня», «in 2 weeks»; «на неделю позже», «a week later», «2 days earlier»
  m = /^([+-])\s?(\d+)\s?([a-zа-я]+)$/.exec(t);
  if (m) {
    const u = unitDays(m[3]!);
    if (u) return shift(today, (m[1] === '-' ? -1 : 1) * +m[2]!, u);
  }
  const count = (w: string | undefined) =>
    w === undefined ? undefined : /^\d+$/.test(w) ? +w : NUMBERS[w];
  // [через|in] [N] unit [позже|раньше|later|earlier|later than now]
  const ws = t.split(' ');
  let i = 0;
  const lead = ws[0] === 'через' || ws[0] === 'in' || ws[0] === 'after';
  if (lead) i++;
  let n = count(ws[i]);
  if (n !== undefined) i++;
  else n = 1;
  const u = unitDays(ws[i] ?? '');
  if (!u) return undefined;
  i++;
  const tail = ws.slice(i).join(' ');
  const later = /^(позже|позднее|later|after)$/.test(tail);
  const earlier = /^(раньше|ранее|earlier|before|sooner)$/.test(tail);
  if (tail && !later && !earlier) return undefined;
  if (!lead && !tail) return undefined; // «неделя» alone is not a date
  const base = later || earlier ? (current ?? today) : today;
  return shift(base, earlier ? -n : n, u);
}

function valid(y: number, mo: number, d: number) {
  const t = Date.UTC(y, mo - 1, d);
  const x = new Date(t);
  return x.getUTCFullYear() === y && x.getUTCMonth() === mo - 1 && x.getUTCDate() === d
    ? iso(t)
    : undefined;
}
