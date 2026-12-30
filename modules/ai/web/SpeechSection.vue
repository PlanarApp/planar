<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { mutate, useSpeechSettings } from '@planar/web/modules';
import { SPEECH_MODES, SPEECH_SETTING, type SpeechMode } from '@planar/shared';
import type { AiConnectionView } from '../shared/index.js';
import { tr, type Key } from './data';

// PLNRAPP-937: speech recognition of the instance (the `settings` row `speech`, written by an instance admin)
const props = defineProps<{ connections: AiConnectionView[] }>();
const saved = useSpeechSettings();
const f = reactive({ mode: 'auto' as SpeechMode, connectionId: '', model: '' });
watch(
  saved,
  (s) => Object.assign(f, { mode: s.mode, connectionId: s.connectionId ?? '', model: s.model }),
  { immediate: true },
);
// Anthropic has no speech-to-text
const usable = computed(() => props.connections.filter((c) => c.provider !== 'anthropic'));
const needServer = computed(() => f.mode === 'auto' || f.mode === 'server');
const err = ref('');
const done = ref(false);
async function save() {
  err.value = '';
  done.value = false;
  if (f.mode === 'server' && !f.connectionId) return void (err.value = tr('speechNeedConn'));
  try {
    await mutate('settings.set', {
      id: SPEECH_SETTING,
      value: {
        mode: f.mode,
        connectionId: needServer.value && f.connectionId ? f.connectionId : null,
        model: f.model.trim() || 'whisper-1',
      },
    });
    done.value = true;
  } catch (e) {
    err.value = (e as Error).message;
  }
}
</script>

<template>
  <section class="flex flex-col gap-2" data-testid="ai-speech">
    <h3 class="font-medium">{{ tr('speechTitle') }}</h3>
    <p class="text-sm text-fg-muted">{{ tr('speechHint') }}</p>
    <p v-if="err" role="alert" class="text-sm text-danger" data-testid="ai-speech-error">
      {{ err }}
    </p>
    <form class="flex flex-col gap-2" @submit.prevent="save">
      <label class="flex flex-col gap-1 text-sm"
        >{{ tr('speechMode') }}
        <select
          v-model="f.mode"
          data-testid="ai-speech-mode"
          class="rounded-md border border-border bg-bg px-2 py-1"
        >
          <option v-for="m in SPEECH_MODES" :key="m" :value="m">
            {{ tr(`speech_${m}` as Key) }}
          </option>
        </select>
      </label>
      <template v-if="needServer">
        <label class="flex flex-col gap-1 text-sm"
          >{{ tr('speechConn') }}
          <select
            v-model="f.connectionId"
            data-testid="ai-speech-conn"
            class="rounded-md border border-border bg-bg px-2 py-1"
          >
            <option value="">{{ tr('speechNoServer') }}</option>
            <option v-for="c in usable" :key="c.id" :value="c.id">
              {{ c.provider }}{{ c.baseUrl ? ` (${c.baseUrl})` : '' }}, {{ c.model }}
            </option>
          </select>
        </label>
        <label v-if="f.connectionId" class="flex flex-col gap-1 text-sm"
          >{{ tr('speechModel') }}
          <input
            v-model="f.model"
            maxlength="100"
            placeholder="whisper-1"
            data-testid="ai-speech-model"
            class="rounded-md border border-border bg-bg px-2 py-1"
          />
          <span class="text-xs text-fg-muted">{{ tr('speechModelHint') }}</span>
        </label>
      </template>
      <div class="flex items-center gap-3">
        <button
          type="submit"
          data-testid="ai-speech-save"
          class="rounded-md border border-border px-3 py-1"
        >
          {{ tr('speechSave') }}
        </button>
        <span v-if="done" class="text-sm text-fg-muted" data-testid="ai-speech-saved">{{
          tr('saved')
        }}</span>
      </div>
    </form>
  </section>
</template>
