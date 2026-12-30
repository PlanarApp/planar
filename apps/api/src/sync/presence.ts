import { PRESENCE_TTL_MS } from '@planar/shared';

/** A connection of one tab: the hub knows only its user and how to send to it. */
export interface PresenceConn {
  userId: string;
  send: (msg: string) => void;
}
export interface PresenceState {
  rooms: { entity: string; id: string; field: string | null }[];
  hidden: boolean;
}
type Entry = { field: string | null; hidden: boolean };

/**
 * PLNRAPP-933: who has a task/doc/project open now. Memory only (not in changes, not in the replica).
 * Access is checked once when a connection enters a room; beats only refresh the time and touch no DB.
 * A roster goes to the room's connections only when it changes.
 */
export class PresenceHub {
  /** room "entity:id" → connection → its entry */
  private rooms = new Map<string, Map<PresenceConn, Entry>>();
  private seen = new Map<PresenceConn, number>();
  /** state updates of a connection run one after another (an access check is async) */
  private queue = new Map<PresenceConn, Promise<void>>();
  /** the last roster sent to a room: an unchanged one is not sent again */
  private last = new Map<string, string>();
  /** rooms refused to a connection: beats do not ask the DB again */
  private denied = new WeakMap<PresenceConn, Set<string>>();

  constructor(
    private canSee: (userId: string, entity: string, id: string) => Promise<boolean>,
    private now: () => number = Date.now,
  ) {}

  update(c: PresenceConn, s: PresenceState): Promise<void> {
    this.seen.set(c, this.now());
    const run = (this.queue.get(c) ?? Promise.resolve()).then(() => this.apply(c, s));
    this.queue.set(c, run);
    return run;
  }

  /** The connection closed (tab closed) — leave at once. */
  drop(c: PresenceConn) {
    this.seen.delete(c);
    this.queue.delete(c);
    for (const [key, room] of this.rooms) if (room.delete(c)) this.changed(key, room);
  }

  /** Connections without a beat for `PRESENCE_TTL_MS` (lost network) leave. */
  sweep() {
    const old = this.now() - PRESENCE_TTL_MS;
    for (const [c, t] of this.seen) if (t <= old) this.drop(c);
  }

  private async apply(c: PresenceConn, s: PresenceState) {
    if (!this.seen.has(c)) return; // dropped while waiting
    const want = new Map(s.rooms.map((r) => [`${r.entity}:${r.id}`, r]));
    for (const [key, room] of this.rooms)
      if (!want.has(key) && room.delete(c)) this.changed(key, room);
    for (const [key, r] of want) {
      const room = this.rooms.get(key);
      const cur = room?.get(c);
      const next = { field: r.field, hidden: s.hidden };
      if (cur) {
        if (cur.field === next.field && cur.hidden === next.hidden) continue;
        room!.set(c, next);
        this.changed(key, room!);
        continue;
      }
      const no = this.denied.get(c) ?? new Set<string>();
      if (no.has(key)) continue;
      let ok = false;
      try {
        ok = await this.canSee(c.userId, r.entity, r.id);
        if (!ok) this.denied.set(c, no.add(key));
      } catch {
        // DB failure: not joined now, the next beat tries again
      }
      if (!ok || !this.seen.has(c)) continue;
      const fresh = this.rooms.get(key) ?? new Map<PresenceConn, Entry>();
      this.rooms.set(key, fresh);
      fresh.set(c, next);
      this.changed(key, fresh, c);
    }
  }

  /** `joined` — a connection that just entered: it gets the roster even if it did not change (a hidden one). */
  private changed(key: string, room: Map<PresenceConn, Entry>, joined?: PresenceConn) {
    if (!room.size) {
      this.rooms.delete(key);
      this.last.delete(key);
      return;
    }
    // one user in several tabs — one line; editing in any of them wins
    const users = new Map<string, string | null>();
    for (const [c, e] of room)
      if (!e.hidden) users.set(c.userId, e.field ?? users.get(c.userId) ?? null);
    const i = key.indexOf(':');
    const msg = JSON.stringify({
      t: 'presence',
      entity: key.slice(0, i),
      id: key.slice(i + 1),
      users: [...users].map(([userId, field]) => ({ userId, field })),
    });
    if (this.last.get(key) === msg) return joined?.send(msg);
    this.last.set(key, msg);
    for (const c of room.keys()) c.send(msg);
  }

  /** for tests: rooms and connections in memory */
  size() {
    return { rooms: this.rooms.size, conns: this.seen.size };
  }
}
