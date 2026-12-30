<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { useUsers } from '../task/queries';
import type { Presence } from './presence';

// PLNRAPP-933: «Anna is typing…» next to a field someone else edits now (soft conflict guard)
const props = defineProps<{ presence: Presence; field: string }>();
const { t } = useI18n();
const users = useUsers();
const names = computed(() =>
  props.presence
    .editing(props.field)
    .map((p) => users.value?.find((x) => x.id === p.userId)?.name ?? '?'),
);
</script>

<template>
  <p
    v-if="names.length"
    role="status"
    class="text-xs text-fg-muted"
    :data-testid="`presence-typing-${field}`"
  >
    {{
      t(names.length > 1 ? 'presence.typingMany' : 'presence.typing', { names: names.join(', ') })
    }}
  </p>
</template>
