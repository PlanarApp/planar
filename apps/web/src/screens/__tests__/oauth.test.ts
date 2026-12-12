import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import OAuthScreen from '../OAuthScreen.vue';
import { useAuth } from '../../auth/useAuth';
import { json, mkI18n, mkRouter, mkUser, mockFetch, resetAuth } from '../../auth/__tests__/helpers';

const Q =
  '/oauth/authorize?client_id=c1&redirect_uri=https%3A%2F%2Fclaude.ai%2Fapi%2Fmcp%2Fauth_callback&response_type=code&code_challenge=x&code_challenge_method=S256&state=s1';

let assign: ReturnType<typeof vi.fn>;
beforeEach(() => {
  resetAuth();
  useAuth().user.value = mkUser();
  assign = vi.fn();
  vi.stubGlobal('location', { ...window.location, assign });
});

async function open() {
  const router = mkRouter([{ path: '/oauth/authorize', component: OAuthScreen }]);
  await router.push(Q);
  await router.isReady();
  const w = mount(OAuthScreen, { global: { plugins: [router, mkI18n()] } });
  await flushPromises();
  return { w, router };
}

const info = { client: { name: 'Claude' }, redirectHost: 'claude.ai', scope: 'write' };

describe('OAuth: экран согласия', () => {
  it('показывает клиента; «Разрешить» шлёт параметры и уходит по redirect', async () => {
    const f = mockFetch((m, p) => {
      if (m === 'GET' && p.startsWith('/api/oauth/authorize?')) return json(200, info);
      if (m === 'POST' && p === '/api/oauth/authorize')
        return json(200, { redirect: 'https://claude.ai/api/mcp/auth_callback?code=k&state=s1' });
    });
    const { w } = await open();
    expect(w.text()).toContain('Подключить Claude');
    expect(w.text()).toContain('claude.ai');
    expect(f.mock.calls[0]![0]).toContain('client_id=c1');
    await w.find('[data-testid=oauth-read]').setValue(true);
    await w.find('[data-testid=oauth-allow]').trigger('click');
    await flushPromises();
    const post = f.mock.calls.find((c) => c[1]?.method === 'POST')!;
    expect(JSON.parse(post[1]!.body as string)).toMatchObject({
      client_id: 'c1',
      state: 's1',
      code_challenge_method: 'S256',
      decision: 'allow',
      grant: 'read',
    });
    expect(assign).toHaveBeenCalledWith('https://claude.ai/api/mcp/auth_callback?code=k&state=s1');
  });

  it('«Отклонить» шлёт deny', async () => {
    const f = mockFetch((m) =>
      m === 'GET'
        ? json(200, info)
        : json(200, { redirect: 'https://claude.ai/cb?error=access_denied' }),
    );
    const { w } = await open();
    await w.find('[data-testid=oauth-deny]').trigger('click');
    await flushPromises();
    const post = f.mock.calls.find((c) => c[1]?.method === 'POST')!;
    expect(JSON.parse(post[1]!.body as string).decision).toBe('deny');
    expect(assign).toHaveBeenCalledWith('https://claude.ai/cb?error=access_denied');
  });

  it('ошибка запроса клиента сразу уходит клиенту', async () => {
    mockFetch(() => json(200, { redirect: 'https://claude.ai/cb?error=invalid_request' }));
    await open();
    expect(assign).toHaveBeenCalledWith('https://claude.ai/cb?error=invalid_request');
  });

  it('неизвестный клиент — ошибка на экране', async () => {
    mockFetch(() => json(400, { code: 'invalid_request', message: 'Неизвестное приложение' }));
    const { w } = await open();
    expect(w.find('[data-testid=oauth-error]').text()).toContain('Неизвестное приложение');
    expect(assign).not.toHaveBeenCalled();
  });

  it('сессия истекла — на вход с возвратом', async () => {
    mockFetch(() => json(401, { code: 'unauthenticated', message: 'x' }));
    const { router } = await open();
    expect(router.currentRoute.value.path).toBe('/login');
    expect(String(router.currentRoute.value.query.redirect)).toContain(
      '/oauth/authorize?client_id=c1',
    );
  });
});
