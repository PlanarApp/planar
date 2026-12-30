// PLNRAPP-936: busy time of one day from an ICS subscription (Google / Outlook / Yandex / Nextcloud iCal link).
// A small reader of what calendars actually send: VEVENT with UTC / TZID / floating times, DURATION,
// RRULE DAILY/WEEKLY/MONTHLY/YEARLY (INTERVAL, UNTIL, COUNT, BYDAY, BYMONTHDAY), EXDATE, RECURRENCE-ID;
// cancelled, free (TRANSP:TRANSPARENT) and all-day events do not take time.

export interface Busy {
  /** minutes from local midnight of the day, wall clock; clipped to 0..1440 */
  start: number;
  end: number;
  title: string;
}

const DAY = 86_400_000;
const WD = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

const fmts = new Map<string, Intl.DateTimeFormat>();
function fmt(tz: string) {
  let f = fmts.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    fmts.set(tz, f);
  }
  return f;
}

/** a valid IANA zone, else the fallback (Windows names like «Russian Standard Time» come from Outlook) */
export function zoneOr(tz: string | null | undefined, fallback: string): string {
  if (!tz) return fallback;
  try {
    fmt(tz);
    return tz;
  } catch {
    return fallback;
  }
}

/** wall clock of an instant in a zone */
export function wall(ms: number, tz: string) {
  const p = Object.fromEntries(
    fmt(tz)
      .formatToParts(ms)
      .map((x) => [x.type, Number(x.value)]),
  );
  return { y: p.year!, m: p.month!, d: p.day!, hh: p.hour!, mi: p.minute!, ss: p.second! };
}

/** instant of a wall clock time in a zone (the gap of a DST switch — shifted by the offset) */
export function zoned(
  y: number,
  m: number,
  d: number,
  hh: number,
  mi: number,
  ss: number,
  tz: string,
) {
  const guess = Date.UTC(y, m - 1, d, hh, mi, ss);
  const off = (ms: number) => {
    const w = wall(ms, tz);
    return Date.UTC(w.y, w.m - 1, w.d, w.hh, w.mi, w.ss) - ms;
  };
  const r = guess - off(guess);
  const o2 = off(r);
  return o2 === guess - r ? r : guess - o2;
}

/** 'YYYY-MM-DD' ↔ day number (UTC days since epoch) */
const dayNo = (y: number, m: number, d: number) => Date.UTC(y, m - 1, d) / DAY;
const ymd = (n: number) => {
  const t = new Date(n * DAY);
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
};

interface Prop {
  value: string;
  params: Record<string, string>;
}
interface Ev {
  props: Map<string, Prop[]>;
}

/** unfolded content lines → VEVENTs (properties of nested VALARM are skipped) */
function events(text: string): Ev[] {
  const out: Ev[] = [];
  let cur: Ev | null = null;
  let depth = 0;
  for (const line of text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/)) {
    const c = line.indexOf(':');
    if (c < 0) continue;
    const head = line.slice(0, c);
    const value = line.slice(c + 1);
    const [rawName, ...ps] = head.split(';');
    const name = rawName!.toUpperCase();
    if (name === 'BEGIN') {
      if (value.toUpperCase() === 'VEVENT' && !cur) cur = { props: new Map() };
      else if (cur) depth++;
      continue;
    }
    if (name === 'END') {
      if (cur && depth) depth--;
      else if (cur && value.toUpperCase() === 'VEVENT') {
        out.push(cur);
        cur = null;
      }
      continue;
    }
    if (!cur || depth) continue;
    const params: Record<string, string> = {};
    for (const p of ps) {
      const e = p.indexOf('=');
      if (e > 0) params[p.slice(0, e).toUpperCase()] = p.slice(e + 1).replace(/^"|"$/g, '');
    }
    const list = cur.props.get(name) ?? [];
    list.push({ value, params });
    cur.props.set(name, list);
  }
  return out;
}

interface Stamp {
  ms: number;
  /** the wall clock in the event zone */
  y: number;
  m: number;
  d: number;
  hh: number;
  mi: number;
  ss: number;
  tz: string;
  allDay: boolean;
}

/** DTSTART-like value: 20261230T100000Z | 20261230T100000 (TZID or floating) | 20261230 (date) */
function stamp(p: Prop | undefined, zone: string): Stamp | null {
  if (!p) return null;
  const v = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(p.value.trim());
  if (!v) return null;
  const [y, m, d] = [Number(v[1]), Number(v[2]), Number(v[3])];
  if (v[4] === undefined)
    return {
      ms: zoned(y, m, d, 0, 0, 0, zone),
      y,
      m,
      d,
      hh: 0,
      mi: 0,
      ss: 0,
      tz: zone,
      allDay: true,
    };
  const [hh, mi, ss] = [Number(v[4]), Number(v[5]), Number(v[6] ?? 0)];
  if (v[7]) {
    const ms = Date.UTC(y, m - 1, d, hh, mi, ss);
    return { ms, ...wall(ms, 'UTC'), tz: 'UTC', allDay: false };
  }
  const tz = zoneOr(p.params.TZID, zone);
  return { ms: zoned(y, m, d, hh, mi, ss, tz), y, m, d, hh, mi, ss, tz, allDay: false };
}

/** P1W | P1DT2H30M | PT45M → ms (negative durations are not used for events) */
function duration(v: string | undefined): number | null {
  const x =
    v && /^\+?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(v.trim());
  if (!x) return null;
  const [w, d, h, m, s] = x.slice(1).map((n) => Number(n ?? 0));
  return ((((w! * 7 + d!) * 24 + h!) * 60 + m!) * 60 + s!) * 1000;
}

const unescape = (s: string) =>
  s.replace(/\\([\\;,nN])/g, (_, c: string) => (c === 'n' || c === 'N' ? ' ' : c));

type Rule = Record<string, string>;
const rule = (v: string): Rule =>
  Object.fromEntries(
    v.split(';').map((kv) => {
      const [k, x] = kv.split('=');
      return [k!.toUpperCase(), (x ?? '').toUpperCase()];
    }),
  );

/** does the rule produce an occurrence on day `n` (the event's own calendar)? COUNT is checked apart */
function onDay(r: Rule, s: Stamp, n: number): boolean {
  const start = dayNo(s.y, s.m, s.d);
  if (n < start) return false;
  const iv = Math.max(1, Number(r.INTERVAL) || 1);
  const t = ymd(n);
  const wd = WD[new Date(n * DAY).getUTCDay()]!;
  const byday = (r.BYDAY ?? '').split(',').filter(Boolean);
  const plainDays = byday.map((b) => b.slice(-2));
  switch (r.FREQ) {
    case 'DAILY':
      return (n - start) % iv === 0 && (!byday.length || plainDays.includes(wd));
    case 'WEEKLY': {
      const days = byday.length ? plainDays : [WD[new Date(start * DAY).getUTCDay()]!];
      if (!days.includes(wd)) return false;
      const wkst = Math.max(0, WD.indexOf(r.WKST ?? 'MO'));
      const weekOf = (k: number) => k - ((new Date(k * DAY).getUTCDay() - wkst + 7) % 7);
      return ((weekOf(n) - weekOf(start)) / 7) % iv === 0;
    }
    case 'MONTHLY': {
      if (((t.y - s.y) * 12 + t.m - s.m) % iv !== 0) return false;
      if (r.BYMONTHDAY) {
        const last = ymd(dayNo(t.y, t.m + 1, 1) - 1).d;
        return r.BYMONTHDAY.split(',').some((x) => {
          const k = Number(x);
          return k > 0 ? k === t.d : last + k + 1 === t.d;
        });
      }
      if (byday.length) {
        const last = ymd(dayNo(t.y, t.m + 1, 1) - 1).d;
        return byday.some((b) => {
          if (b.slice(-2) !== wd) return false;
          const k = Number(b.slice(0, -2) || 0);
          if (!k) return true;
          return k > 0 ? Math.ceil(t.d / 7) === k : Math.ceil((last - t.d + 1) / 7) === -k;
        });
      }
      return t.d === s.d;
    }
    case 'YEARLY':
      return (t.y - s.y) % iv === 0 && t.m === s.m && t.d === s.d;
    default:
      return false;
  }
}

/** ordinal of the occurrence on day n (1-based); a walk from the start — only for COUNT */
function ordinal(r: Rule, s: Stamp, n: number): number {
  const start = dayNo(s.y, s.m, s.d);
  let k = 0;
  // shortcut: walks day by day, up to ~55 years of a daily rule; enough for meeting series
  for (let i = start; i <= n && i - start < 20_000; i++) if (onDay(r, s, i)) k++;
  return k;
}

/** busy intervals of `date` ('YYYY-MM-DD') in `zone`, in wall-clock minutes of that day, sorted */
export function busyFromIcs(text: string, date: string, zone: string): Busy[] {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const n0 = dayNo(y, m, d);
  const t1 = ymd(n0 + 1);
  const from = zoned(y, m, d, 0, 0, 0, zone);
  const to = zoned(t1.y, t1.m, t1.d, 0, 0, 0, zone);
  const evs = events(text);
  const first = (e: Ev, k: string) => e.props.get(k)?.[0];
  // instances replaced by RECURRENCE-ID overrides: uid → instants
  const moved = new Map<string, Set<number>>();
  for (const e of evs) {
    const rid = stamp(first(e, 'RECURRENCE-ID'), zone);
    const uid = first(e, 'UID')?.value ?? '';
    if (rid) moved.set(uid, (moved.get(uid) ?? new Set()).add(rid.ms));
  }
  const out: Busy[] = [];
  const add = (a: number, b: number, title: string) => {
    if (b <= from || a >= to) return;
    const mins = (ms: number) => {
      if (ms <= from) return 0;
      if (ms >= to) return 1440;
      const w = wall(ms, zone);
      return w.hh * 60 + w.mi;
    };
    const s = mins(a);
    const e = mins(b);
    if (e > s) out.push({ start: s, end: e, title });
  };
  for (const e of evs) {
    if (first(e, 'STATUS')?.value.toUpperCase() === 'CANCELLED') continue;
    if (first(e, 'TRANSP')?.value.toUpperCase() === 'TRANSPARENT') continue;
    const s = stamp(first(e, 'DTSTART'), zone);
    if (!s || s.allDay) continue;
    const end = stamp(first(e, 'DTEND'), zone);
    const dur = end ? end.ms - s.ms : (duration(first(e, 'DURATION')?.value) ?? 0);
    if (dur <= 0) continue;
    const title = unescape(first(e, 'SUMMARY')?.value ?? '');
    const rr = first(e, 'RRULE');
    if (!rr || first(e, 'RECURRENCE-ID')) {
      add(s.ms, s.ms + dur, title);
      continue;
    }
    const r = rule(rr.value);
    const until = r.UNTIL ? stamp({ value: r.UNTIL, params: {} }, s.tz) : null;
    const untilMs = until ? (until.allDay ? until.ms + DAY - 1 : until.ms) : Infinity;
    const ex = new Set<number>(moved.get(first(e, 'UID')?.value ?? '') ?? []);
    for (const p of e.props.get('EXDATE') ?? [])
      for (const v of p.value.split(',')) {
        const x = stamp({ value: v, params: p.params }, s.tz);
        if (x) ex.add(x.allDay ? zoned(x.y, x.m, x.d, s.hh, s.mi, s.ss, s.tz) : x.ms);
      }
    // the user's day seen from the event's zone: neighbouring days cover zone offsets and overnight meetings
    const wf = wall(from, s.tz);
    const center = dayNo(wf.y, wf.m, wf.d);
    for (let n = center - 1; n <= center + 1; n++) {
      if (!onDay(r, s, n)) continue;
      const t = ymd(n);
      const at = zoned(t.y, t.m, t.d, s.hh, s.mi, s.ss, s.tz);
      if (at > untilMs || ex.has(at)) continue;
      if (r.COUNT && ordinal(r, s, n) > Number(r.COUNT)) continue;
      add(at, at + dur, title);
    }
  }
  return out.sort((a, b) => a.start - b.start || a.end - b.end);
}
