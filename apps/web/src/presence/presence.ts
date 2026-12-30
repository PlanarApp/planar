import { computed, onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue';
import { PRESENCE_BEAT_MS, wsPresenceServerSchema } from '@planar/shared';

/** PLNRAPP-933: who has the same task/doc/project open. Memory only: no replica, no changes. */
export interface PresenceUser {
  userId: string;
  field: string | null;
}
type Handle = { entity: string; id: string; field: Ref<string | null> };

/** typing pause after which the field is no longer «being edited» */
export const TYPING_IDLE_MS = 4000;
const MAX_BACKOFF_MS = 10_000;

const me = shallowRef<{ id: string; hidden: boolean } | null>(null);
const handles = new Set<Handle>();
/** room "entity:id" → roster (with self); empty while our socket is closed */
const rosters = ref<Record<string, PresenceUser[]>>({});
let ws: WebSocket | null = null;
let beat: ReturnType<typeof setInterval> | undefined;
let retry: ReturnType<typeof setTimeout> | undefined;
let failures = 0;
let factory: ((url: string) => WebSocket) | null = null;

const keyOf = (entity: string, id: string) => `${entity}:${id}`;

function state() {
  const rooms = new Map<string, { entity: string; id: string; field: string | null }>();
  for (const h of handles) {
    if (!h.id) continue;
    const k = keyOf(h.entity, h.id);
    const r = rooms.get(k);
    if (!r) rooms.set(k, { entity: h.entity, id: h.id, field: h.field.value });
    else r.field ??= h.field.value;
  }
  return { t: 'presence', rooms: [...rooms.values()].slice(0, 8), hidden: !!me.value?.hidden };
}

function send() {
  if (ws?.readyState !== 1) return;
  try {
    ws.send(JSON.stringify(state()));
  } catch {
    // closing: onclose reconnects
  }
}

function close() {
  clearInterval(beat);
  clearTimeout(retry);
  const s = ws;
  ws = null;
  rosters.value = {};
  if (s) {
    s.onclose = null;
    s.close();
  }
}

/** Socket while there is a user and a room on screen; state sent on change and every beat. */
function sync() {
  if (!me.value || !factory || ![...handles].some((h) => h.id)) return close();
  if (ws) return send();
  if (retry) return;
  const base = globalThis.location?.origin ?? '';
  const s = factory(base.replace(/^http/, 'ws') + '/ws?presence');
  ws = s;
  s.onopen = () => {
    failures = 0;
    send();
    beat = setInterval(send, PRESENCE_BEAT_MS);
  };
  s.onmessage = (ev) => {
    let m;
    try {
      m = wsPresenceServerSchema.safeParse(JSON.parse(String(ev.data)));
    } catch {
      return;
    }
    if (m.success)
      rosters.value = { ...rosters.value, [keyOf(m.data.entity, m.data.id)]: m.data.users };
  };
  s.onclose = (ev) => {
    clearInterval(beat);
    if (ws !== s) return;
    ws = null;
    rosters.value = {}; // our network is gone: we do not know who is here
    if (ev.code === 4401) return;
    retry = setTimeout(
      () => {
        retry = undefined;
        sync();
      },
      Math.min(1000 * 2 ** failures++, MAX_BACKOFF_MS),
    );
  };
}

/**
 * Who is signed in and whether they hide their presence (null — signed out); called by the session.
 * `make` — the socket (tests); by default the browser WebSocket.
 */
export function setPresenceUser(
  u: { id: string; hidden: boolean } | null,
  make: ((url: string) => WebSocket) | null = typeof WebSocket === 'undefined'
    ? null
    : (url) => new WebSocket(url),
) {
  const was = me.value;
  me.value = u;
  factory = make;
  if (!u || was?.id !== u.id) close();
  sync();
}

/**
 * Enters the room of a row for the lifetime of the calling component. `others` — who else is here (without self,
 * names are resolved by the caller); `typing(field)` — on input: «editing field» until a pause or `idle()`.
 */
export function usePresence(entity: string, id: () => string) {
  const h: Handle = { entity, id: id(), field: ref(null) };
  handles.add(h);
  sync();
  watch(id, (v) => {
    h.id = v;
    h.field.value = null;
    sync();
  });
  watch(h.field, () => send());
  let timer: ReturnType<typeof setTimeout> | undefined;
  const idle = () => {
    clearTimeout(timer);
    h.field.value = null;
  };
  onScopeDispose(() => {
    clearTimeout(timer);
    handles.delete(h);
    sync();
  });
  const others = computed(() =>
    (rosters.value[keyOf(entity, h.id)] ?? []).filter((u) => u.userId !== me.value?.id),
  );
  return {
    others,
    /** who else edits `field` now */
    editing: (field: string) => others.value.filter((u) => u.field === field),
    typing(field: string) {
      clearTimeout(timer);
      h.field.value = field;
      timer = setTimeout(idle, TYPING_IDLE_MS);
    },
    idle,
  };
}
export type Presence = ReturnType<typeof usePresence>;
