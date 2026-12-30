<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { AvatarStack } from '../ui';
import { avatarSrc } from '../pickers/avatar';
import { useUsers } from '../task/queries';
import type { Presence } from './presence';

// PLNRAPP-933: who else has this task/doc/project open — avatars in the header
const props = defineProps<{ presence: Presence }>();
const { t } = useI18n();
const users = useUsers();
const people = computed(() =>
  props.presence.others.value.map((p) => {
    const u = users.value?.find((x) => x.id === p.userId);
    return { name: u?.name ?? '?', src: avatarSrc(u) };
  }),
);
</script>

<template>
  <span
    v-if="people.length"
    role="status"
    class="inline-flex shrink-0 items-center px-1"
    :aria-label="t('presence.here', { names: people.map((p) => p.name).join(', ') })"
    data-testid="presence"
  >
    <AvatarStack :people="people" :max="4" />
  </span>
</template>
