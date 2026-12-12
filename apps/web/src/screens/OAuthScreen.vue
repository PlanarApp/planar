<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { Button } from '../ui';
import { useAuth } from '../auth/useAuth';
import { errText } from '../auth/errText';
import { ApiError, api } from '../api/http';

/** OAuth consent of an MCP client (claude.ai connector, docs-site mcp.md): allow → code → back to the client. */
const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const { user } = useAuth();

type Info = { client: { name: string }; redirectHost: string; scope: 'read' | 'write' };
const info = ref<Info | null>(null);
const grant = ref<'read' | 'write'>('write');
const error = ref('');
const busy = ref(false);

const params = () =>
  Object.fromEntries(
    Object.entries(route.query).flatMap(([k, v]) => (typeof v === 'string' ? [[k, v]] : [])),
  );

const go = (url: string) => location.assign(url);

async function fail(e: unknown) {
  if (e instanceof ApiError && e.status === 401)
    return void router.replace({ path: '/login', query: { redirect: route.fullPath } });
  error.value = e instanceof ApiError && e.status === 400 ? e.message : errText(e, t);
}

onMounted(async () => {
  try {
    const r = await api<Info | { redirect: string }>(
      'GET',
      `/api/oauth/authorize?${new URLSearchParams(params())}`,
    );
    if ('redirect' in r) return go(r.redirect);
    info.value = r;
    grant.value = r.scope;
  } catch (e) {
    await fail(e);
  }
});

async function decide(decision: 'allow' | 'deny') {
  busy.value = true;
  try {
    const r = await api<{ redirect: string }>('POST', '/api/oauth/authorize', {
      ...params(),
      decision,
      grant: grant.value,
    });
    go(r.redirect);
  } catch (e) {
    busy.value = false;
    await fail(e);
  }
}
</script>

<template>
  <main class="flex min-h-dvh items-center justify-center bg-bg-subtle p-4">
    <div
      class="flex w-full max-w-[400px] flex-col gap-5 rounded-lg border border-border bg-surface p-6 shadow-sm"
      data-testid="oauth"
    >
      <header class="flex flex-col items-center gap-2 text-center">
        <span
          class="flex size-10 items-center justify-center rounded-lg bg-accent text-lg font-semibold text-accent-fg"
          aria-hidden="true"
          >{{ t('app.name').slice(0, 1) }}</span
        >
        <h1 class="text-xl font-semibold">
          {{ info ? t('oauth.title', { client: info.client.name }) : t('app.name') }}
        </h1>
      </header>
      <p
        v-if="error"
        role="alert"
        class="rounded-md bg-danger-subtle p-3 text-sm text-danger"
        data-testid="oauth-error"
      >
        {{ error }}
      </p>
      <template v-else-if="info">
        <p class="text-sm">
          {{ t('oauth.text', { client: info.client.name, login: user?.login ?? '' }) }}
        </p>
        <fieldset v-if="info.scope === 'write'" class="flex flex-col gap-2 text-sm">
          <legend class="mb-1 font-medium">{{ t('tokens.scope') }}</legend>
          <label class="flex items-center gap-2">
            <input v-model="grant" type="radio" value="write" data-testid="oauth-write" />
            {{ t('oauth.write') }}
          </label>
          <label class="flex items-center gap-2">
            <input v-model="grant" type="radio" value="read" data-testid="oauth-read" />
            {{ t('oauth.read') }}
          </label>
        </fieldset>
        <p v-else class="text-sm">{{ t('oauth.read') }}</p>
        <p class="text-xs text-fg-muted">
          {{ t('oauth.redirect', { host: info.redirectHost }) }} {{ t('oauth.revoke') }}
        </p>
        <div class="flex gap-2">
          <Button
            variant="primary"
            class="flex-1"
            :loading="busy"
            data-testid="oauth-allow"
            @click="decide('allow')"
            >{{ t('oauth.allow') }}</Button
          >
          <Button
            class="flex-1"
            :disabled="busy"
            data-testid="oauth-deny"
            @click="decide('deny')"
            >{{ t('oauth.deny') }}</Button
          >
        </div>
      </template>
    </div>
  </main>
</template>
