// PLNRAPP-931: «Пока тебя не было» — the last moment the app was seen (a visible tab) is kept in localStorage; an
// entry after an absence longer than the threshold offers a replay of what changed since then.
import { ref } from 'vue';
import type { Row } from '@planar/shared';

const SEEN = 'planar.lastSeen';
const LAST = 'planar.lastAway';
const HOURS = 'planar.awayHours';
export const AWAY_HOURS_DEFAULT = 8;
const TICK = 60_000;

const read = (k: string) => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
const write = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* private mode: nothing is remembered */
  }
};

/** the threshold in hours; 0 — never offered on entry (the command still opens it) */
export const awayHours = ref(Number(read(HOURS) ?? AWAY_HOURS_DEFAULT) || 0);
export function setAwayHours(h: number): void {
  awayHours.value = Math.max(0, Math.round(h));
  write(HOURS, String(awayHours.value));
}

/** the start of the absence the banner offers; null — no banner */
export const awaySince = ref<string | null>(null);
/** the replay is open since this moment */
export const replaySince = ref<string | null>(null);

/** An absence longer than the threshold since the last seen moment → the banner. */
export function checkAway(now = Date.now()): void {
  const last = Number(read(SEEN)) || 0;
  if (last && awayHours.value > 0 && now - last > awayHours.value * 3_600_000) {
    awaySince.value = new Date(last).toISOString();
    write(LAST, awaySince.value);
  }
  if (typeof document === 'undefined' || document.visibilityState === 'visible')
    write(SEEN, String(now));
}

let started = false;
/** On start of the shell: check now, on return to the tab, and mark the tab as seen every minute. */
export function trackAway(): void {
  if (started || typeof window === 'undefined') return;
  started = true;
  checkAway();
  setInterval(
    () => document.visibilityState === 'visible' && write(SEEN, String(Date.now())),
    TICK,
  );
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') checkAway();
    else write(SEEN, String(Date.now()));
  });
}

/** The replay by hand: since the last absence, or the last day. */
export function openReplay(since?: string): void {
  awaySince.value = null;
  replaySince.value = since ?? read(LAST) ?? new Date(Date.now() - 86_400_000).toISOString();
}

export interface AwayEvent {
  act: Row<'activity'>;
  kind: 'created' | 'closed' | 'moved' | 'other';
}
export interface AwayGroup {
  taskId: string;
  events: AwayEvent[];
}

/**
 * The others' actions since `since`, grouped by task in the order of the first action; closed — a status into
 * a done/cancelled category, moved — another project or status.
 */
export function groupAway(
  acts: readonly Row<'activity'>[],
  since: string,
  me: string | undefined,
  closedStatus: (id: string) => boolean,
): AwayGroup[] {
  const groups = new Map<string, AwayGroup>();
  const list = acts
    .filter((a) => a.createdAt > since && a.actorId !== me)
    .sort((a, b) =>
      a.createdAt === b.createdAt ? (a.id < b.id ? -1 : 1) : a.createdAt < b.createdAt ? -1 : 1,
    );
  for (const act of list) {
    const c = act.changes as Record<string, [unknown, unknown] | undefined>;
    const kind: AwayEvent['kind'] =
      act.kind === 'created'
        ? 'created'
        : c.statusId && closedStatus(String(c.statusId[1]))
          ? 'closed'
          : act.kind === 'updated' && (c.projectId || c.statusId)
            ? 'moved'
            : 'other';
    let g = groups.get(act.taskId);
    if (!g) groups.set(act.taskId, (g = { taskId: act.taskId, events: [] }));
    g.events.push({ act, kind });
  }
  return [...groups.values()];
}
