<script setup lang="ts">
// PLNRAPP-934: phone capture — what came from «Поделиться», a typed note or a voice note → a preview of the new tasks.
// Every capture is in the IndexedDB queue until its tasks are created: offline it waits and is parsed once online.
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { Mic, Paperclip, Square, Trash2, X } from '@lucide/vue';
import type { Row } from '@planar/shared';
import { Button, IconButton, Input, Select } from '../ui';
import { toast } from '../ui/toast';
import { db, newId, useQuery } from '../sync';
import { formatDue } from '../views/list/due';
import { openTask } from '../views/open';
import {
  SpeechError,
  pickEngine,
  recordAudio,
  useSpeech,
  useSpeechSettings,
} from '../speech/speech';
import {
  applyDraft,
  isOffline,
  makeDraft,
  transcribeFiles,
  type CommandChangeLike,
  type Draft,
} from '../capture/capture';
import {
  deleteCapture,
  getCapture,
  listCaptures,
  putCapture,
  type Capture,
} from '../capture/queue';

const { t, locale } = useI18n();
const route = useRoute();
const router = useRouter();
const LAST = 'planar.capture.project';
const QUICK_LAST = 'planar.quickCreate.project';

const all = useQuery(() => db.table<Row<'projects'>>('projects').toArray());
const spaces = useQuery(() => db.table<Row<'spaces'>>('spaces').toArray());
const options = computed(() => {
  const name = new Map((spaces.value ?? []).map((s) => [s.id, s.name]));
  return (all.value ?? [])
    .filter((p) => !p.archivedAt)
    .map((p) => ({ value: p.id, label: `${name.get(p.spaceId) ?? ''} / ${p.name}` }))
    .sort((a, b) => a.label.localeCompare(b.label));
});

const fresh = (): Capture => ({
  id: newId(),
  createdAt: Date.now(),
  text: '',
  files: [],
  source: 'screen',
});
const cap = reactive<Capture>(fresh());
const projectId = ref('');
const phase = ref<'edit' | 'thinking' | 'preview' | 'saving'>('edit');
const draft = ref<Draft | null>(null);
const error = ref('');
const queue = ref<Capture[]>([]);
const online = ref(typeof navigator === 'undefined' ? true : navigator.onLine);

const stored = (k: string) => {
  try {
    return localStorage.getItem(k) ?? '';
  } catch {
    return '';
  }
};
const pickProject = () => {
  const ids = new Set(options.value.map((o) => o.value));
  projectId.value =
    [cap.projectId, stored(LAST), stored(QUICK_LAST)].find((x) => x && ids.has(x)) ??
    options.value[0]?.value ??
    '';
};
watch(options, () => !projectId.value && pickProject());

const others = computed(() => queue.value.filter((c) => c.id !== cap.id));
const reload = async () => {
  queue.value = await listCaptures().catch(() => []);
};
const empty = computed(() => !cap.text.trim() && !cap.files.length);

function load(c: Capture) {
  Object.assign(cap, fresh(), structuredCopy(c));
  draft.value = null;
  error.value = '';
  phase.value = 'edit';
  pickProject();
}
// files are Blobs — kept as they are, the rest copied so the queue row is not edited in place
const structuredCopy = (c: Capture): Capture => ({ ...c, files: c.files.map((f) => ({ ...f })) });

const plain = (): Capture => ({
  id: cap.id,
  createdAt: cap.createdAt,
  text: cap.text,
  files: cap.files.map((f) => ({ ...f })),
  projectId: projectId.value || undefined,
  source: cap.source,
});
const save = async () => {
  await putCapture(plain());
  await reload();
};

// ——— files: previews by object URLs, freed when the file goes away
const urls = new Map<Blob, string>();
const urlOf = (b: Blob) => {
  let u = urls.get(b);
  if (!u) urls.set(b, (u = URL.createObjectURL(b)));
  return u;
};
onBeforeUnmount(() => urls.forEach((u) => URL.revokeObjectURL(u)));
const fileInput = ref<HTMLInputElement>();
const onPick = (e: Event) => {
  const el = e.target as HTMLInputElement;
  for (const f of el.files ?? [])
    cap.files.push({ name: f.name, type: f.type || 'application/octet-stream', blob: f });
  el.value = '';
};
const removeFile = (i: number) => cap.files.splice(i, 1);

// ——— the voice note: the server engine records (the audio is attached) and transcribes; the browser one gives text
const settings = useSpeechSettings();
const engine = computed(() => pickEngine(settings.value));
const speech = useSpeech({ locale: () => locale.value, settings });
const recording = ref<{ stop: () => Promise<Blob>; cancel: () => void } | null>(null);
const voiceBusy = computed(() => !!recording.value || speech.state.value !== 'idle');
const voiceError = (e: unknown) => {
  const code = e instanceof SpeechError ? e.code : 'failed';
  error.value =
    code === 'denied'
      ? t('cmd.voice.denied')
      : code === 'no-speech'
        ? t('cmd.voice.noSpeech')
        : code === 'unsupported'
          ? t('cmd.voice.noBrowser')
          : t('cmd.voice.failed', { message: (e as Error)?.message ?? code });
};
const appendText = (s: string) => {
  const x = s.trim();
  if (x) cap.text = cap.text.trim() ? `${cap.text.trim()}\n${x}` : x;
};
async function toggleVoice() {
  error.value = '';
  if (recording.value) {
    const r = recording.value;
    recording.value = null;
    const blob = await r.stop();
    const ext = blob.type.includes('mp4') ? 'm4a' : blob.type.includes('ogg') ? 'ogg' : 'webm';
    cap.files.push({
      name: `${t('capture.voiceFile')}.${ext}`,
      type: blob.type || 'audio/webm',
      blob,
    });
    await save();
    // offline — the audio waits in the queue and is transcribed when the capture is parsed
    if (!online.value) return;
    try {
      phase.value = 'thinking';
      const c = plain();
      await transcribeFiles(c, locale.value);
      cap.text = c.text;
      cap.files = c.files;
      await save();
    } catch (e) {
      if (!isOffline(e)) voiceError(e);
    } finally {
      phase.value = 'edit';
    }
    return;
  }
  if (speech.state.value !== 'idle') return void speech.stop();
  try {
    if (engine.value === 'server') recording.value = await recordAudio();
    else {
      const text = await speech.start();
      if (speech.error.value) voiceError(speech.error.value);
      else if (text) appendText(text);
    }
  } catch (e) {
    voiceError(e);
  }
}

// ——— parse → preview → create
const fallbackTitle = () =>
  cap.files[0]?.name ?? t('capture.untitled', { date: new Date().toLocaleString(locale.value) });

async function parse() {
  if (empty.value || !projectId.value || phase.value !== 'edit') return;
  error.value = '';
  await save(); // in the queue before anything can fail
  if (!online.value) {
    toast(t('capture.queued'));
    return load(fresh());
  }
  phase.value = 'thinking';
  try {
    if (engine.value === 'server') {
      const c = plain();
      await transcribeFiles(c, locale.value);
      cap.text = c.text;
      cap.files = c.files;
      await save();
    }
    draft.value = await makeDraft(cap.text, projectId.value, fallbackTitle());
    phase.value = 'preview';
  } catch (e) {
    phase.value = 'edit';
    error.value = isOffline(e)
      ? t('capture.offline')
      : t('capture.failed', { message: (e as Error).message });
  }
}

const chosen = computed(() => draft.value?.tasks.filter((x) => x.include && x.title.trim()) ?? []);
async function create() {
  const d = draft.value;
  if (!d || !chosen.value.length || phase.value !== 'preview') return;
  phase.value = 'saving';
  error.value = '';
  try {
    const ids = await applyDraft(d, cap.files);
    await deleteCapture(cap.id);
    try {
      localStorage.setItem(LAST, projectId.value);
    } catch {
      /* not a big deal */
    }
    toast(t('capture.created', { n: ids.length }));
    const pid = projectId.value;
    load(fresh());
    await reload();
    if (ids.length === 1) openTask(ids[0]!);
    else void router.push(`/p/${pid}`);
  } catch (e) {
    phase.value = 'preview';
    error.value = isOffline(e)
      ? t('capture.offline')
      : t('capture.failed', { message: (e as Error).message });
  }
}

async function drop(c: Capture) {
  await deleteCapture(c.id);
  if (c.id === cap.id) load(fresh());
  await reload();
}

const changeLine = (c: CommandChangeLike) => {
  const v =
    c.to == null || c.to === ''
      ? '—'
      : c.field === 'priority'
        ? t(`tasks.priority.${c.to}`)
        : c.field === 'dueDate' || c.field === 'startDate'
          ? formatDue(c.to, locale.value)
          : c.to;
  return `${t(`capture.f.${c.field}`)}: ${v}`;
};
const snippet = (c: Capture) =>
  c.text.trim().split('\n')[0]?.slice(0, 80) || c.files[0]?.name || t('capture.emptyNote');

// back online — the oldest waiting capture is parsed by itself when nothing is being edited
const onOnline = () => {
  online.value = true;
  const next = others.value[0];
  if (phase.value === 'edit' && empty.value && next) {
    load(next);
    void parse();
  }
};
const onOffline = () => (online.value = false);

onMounted(async () => {
  window.addEventListener('online', onOnline);
  window.addEventListener('offline', onOffline);
  await reload();
  const q = route.query;
  const shared = typeof q.shared === 'string' ? q.shared : '';
  if (shared === 'failed') error.value = t('capture.shareFailed');
  const c =
    shared && shared !== 'failed' ? await getCapture(shared).catch(() => undefined) : undefined;
  if (c) load(c);
  else {
    // iOS has no share target: a Shortcut opens /capture?text=…&url=…
    const parts = ['title', 'text', 'url']
      .map((k) => (typeof q[k] === 'string' ? (q[k] as string).trim() : ''))
      .filter(Boolean);
    if (parts.length) cap.text = [...new Set(parts)].join('\n');
    pickProject();
  }
  // the link is used once: a reload must not bring the same note back
  if (shared || ['title', 'text', 'url'].some((k) => q[k]))
    void router.replace({ path: '/capture' });
});
onBeforeUnmount(() => {
  window.removeEventListener('online', onOnline);
  window.removeEventListener('offline', onOffline);
  recording.value?.cancel();
});
</script>

<template>
  <div class="mx-auto flex w-full max-w-2xl flex-col gap-4 p-4" data-testid="capture">
    <header>
      <h2 class="text-xl font-semibold">{{ t('capture.title') }}</h2>
      <p class="text-sm text-fg-muted">{{ t('capture.hint') }}</p>
    </header>

    <p v-if="!online" class="rounded-md bg-bg-muted px-3 py-2 text-sm text-fg" role="status">
      {{ t('capture.offlineNote') }}
    </p>

    <template v-if="phase === 'edit' || phase === 'thinking'">
      <Select
        v-model="projectId"
        :options="options"
        :label="t('capture.project')"
        :placeholder="t('quick.noProjects')"
        data-testid="capture-project"
      />
      <label class="flex flex-col gap-1 text-sm">
        <span class="font-medium text-fg">{{ t('capture.note') }}</span>
        <textarea
          v-model="cap.text"
          rows="6"
          :placeholder="t('capture.placeholder')"
          class="w-full rounded-md border border-border bg-bg px-3 py-2 text-base text-fg outline-none focus-visible:ring-2 ring-focus"
          data-testid="capture-text"
        />
      </label>

      <ul v-if="cap.files.length" class="flex flex-col gap-2" data-testid="capture-files">
        <li
          v-for="(f, i) in cap.files"
          :key="i"
          class="flex items-center gap-3 rounded-md border border-border px-3 py-2 text-sm"
        >
          <img
            v-if="f.type.startsWith('image/')"
            :src="urlOf(f.blob)"
            alt=""
            class="size-14 shrink-0 rounded object-cover"
          />
          <audio
            v-else-if="f.type.startsWith('audio/')"
            :src="urlOf(f.blob)"
            controls
            class="h-9 min-w-0 flex-1"
          />
          <span class="min-w-0 flex-1 truncate text-fg">{{ f.name }}</span>
          <IconButton
            :icon="X"
            :label="t('capture.removeFile', { name: f.name })"
            size="sm"
            @click="removeFile(i)"
          />
        </li>
      </ul>

      <div class="flex flex-wrap items-center gap-2">
        <Button :icon="Paperclip" @click="fileInput?.click()">{{ t('capture.attach') }}</Button>
        <input
          ref="fileInput"
          type="file"
          multiple
          accept="image/*,audio/*,video/*,application/pdf,text/plain"
          class="hidden"
          data-testid="capture-file-input"
          @change="onPick"
        />
        <Button
          v-if="engine"
          :icon="voiceBusy ? Square : Mic"
          :aria-pressed="voiceBusy"
          data-testid="capture-voice"
          @click="toggleVoice"
        >
          {{
            recording || speech.state.value === 'listening'
              ? t('capture.voiceStop')
              : t('capture.voice')
          }}
        </Button>
        <span v-if="speech.state.value === 'listening'" class="text-sm text-fg-muted" role="status">
          {{ speech.text.value || t('cmd.voice.listening') }}
        </span>
        <div class="flex-1" />
        <Button
          variant="primary"
          :disabled="empty || !projectId || phase === 'thinking' || voiceBusy"
          data-testid="capture-parse"
          @click="parse"
        >
          {{
            phase === 'thinking'
              ? t('capture.thinking')
              : online
                ? t('capture.parse')
                : t('capture.saveQueue')
          }}
        </Button>
      </div>
    </template>

    <section
      v-else-if="draft"
      class="flex flex-col gap-3 text-sm"
      :aria-label="t('capture.preview')"
      data-testid="capture-preview"
    >
      <p v-if="draft.summary" class="font-medium text-fg">{{ draft.summary }}</p>
      <p v-if="!draft.ai" class="text-fg-muted">{{ t('capture.noAi') }}</p>
      <p v-if="draft.question" class="text-fg">{{ draft.question }}</p>
      <p v-if="draft.unknown.length" class="text-warning">
        {{ t('capture.unknown', { names: draft.unknown.join(', ') }) }}
      </p>
      <ul class="flex flex-col gap-3">
        <li
          v-for="(task, i) in draft.tasks"
          :key="task.id"
          class="flex flex-col gap-2 rounded-md border border-border p-3"
          data-testid="capture-task"
        >
          <label class="flex items-center gap-2 text-fg">
            <input v-model="task.include" type="checkbox" class="size-4" />
            {{ t('capture.include') }}
          </label>
          <Input v-model="task.title" :label="t('capture.taskTitle', { n: i + 1 })" />
          <label class="flex flex-col gap-1">
            <span class="font-medium text-fg">{{ t('quick.description') }}</span>
            <textarea
              v-model="task.description"
              rows="3"
              class="w-full rounded-md border border-border bg-bg px-3 py-2 text-base text-fg outline-none focus-visible:ring-2 ring-focus"
            />
          </label>
          <ul v-if="task.changes.length" class="text-xs text-fg-muted">
            <li v-for="(c, k) in task.changes" :key="k">{{ changeLine(c) }}</li>
          </ul>
        </li>
      </ul>
      <p v-if="cap.files.length" class="text-fg-muted">
        {{ t('capture.filesEach', { n: cap.files.length }) }}
      </p>
      <div class="flex flex-wrap gap-2">
        <Button :disabled="phase === 'saving'" @click="phase = 'edit'">{{
          t('capture.back')
        }}</Button>
        <div class="flex-1" />
        <Button
          variant="primary"
          :disabled="!chosen.length || phase === 'saving'"
          data-testid="capture-create"
          @click="create"
        >
          {{ t('capture.create', { n: chosen.length }) }}
        </Button>
      </div>
    </section>

    <p v-if="error" class="text-sm text-danger" role="alert">{{ error }}</p>

    <section v-if="others.length" class="flex flex-col gap-2" data-testid="capture-queue">
      <h3 class="text-sm font-semibold text-fg">
        {{ t('capture.waiting', { n: others.length }) }}
      </h3>
      <ul class="flex flex-col gap-2">
        <li
          v-for="c in others"
          :key="c.id"
          class="flex items-center gap-2 rounded-md border border-border px-3 py-2 text-sm"
        >
          <span class="min-w-0 flex-1 truncate text-fg">{{ snippet(c) }}</span>
          <span v-if="c.files.length" class="flex items-center gap-1 text-fg-muted"
            ><Paperclip :size="14" aria-hidden="true" />{{ c.files.length }}</span
          >
          <Button size="sm" :disabled="phase !== 'edit'" @click="load(c)">{{
            t('capture.open')
          }}</Button>
          <IconButton :icon="Trash2" :label="t('capture.drop')" size="sm" @click="drop(c)" />
        </li>
      </ul>
    </section>
  </div>
</template>
