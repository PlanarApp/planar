import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../api/http';
import { ids, reset } from '../../tasks/__tests__/data';

// PLNRAPP-934: phone capture — the queue, the share target of the service worker, the draft and its batch
const m = vi.hoisted(() => ({
  api: vi.fn(),
  upload: vi.fn(),
  transcribe: vi.fn(),
  mutateMany: vi.fn(),
  aiOn: true,
}));
vi.mock('../../api/http', async (orig) => ({
  ...(await orig<typeof import('../../api/http')>()),
  api: m.api,
}));
vi.mock('../../api/files', () => ({ uploadFile: m.upload }));
vi.mock('../../speech/speech', () => ({ transcribeAudio: m.transcribe }));
vi.mock('../../modules/registry', () => ({ enabledForProject: () => m.aiOn }));
vi.mock('../../sync', async (orig) => ({
  ...(await orig<typeof import('../../sync')>()),
  mutateMany: m.mutateMany,
}));

const q = await import('../queue');
const c = await import('../capture');

const plan = (over: Record<string, unknown> = {}) => ({
  summary: 'Одна задача',
  question: null,
  unknown: [],
  items: [
    {
      taskId: 't1',
      title: 'Починить вход',
      changes: [
        { field: 'created', from: null, to: 'P' },
        { field: 'status', from: null, to: 'Todo' },
        { field: 'description', from: null, to: 'Скриншот\nhttps://x.example' },
        { field: 'dueDate', from: null, to: '2026-12-31' },
      ],
    },
  ],
  mutations: [
    {
      name: 'task.create',
      args: {
        id: 't1',
        projectId: ids.project,
        statusId: ids.todo,
        title: 'Починить вход',
        rank: 'a0',
        dueDate: '2026-12-31',
        description: { type: 'doc', content: [] },
      },
    },
  ],
  ...over,
});

beforeEach(async () => {
  await reset();
  for (const x of await q.listCaptures()) await q.deleteCapture(x.id);
  m.api.mockReset();
  m.upload.mockReset();
  m.transcribe.mockReset();
  m.mutateMany.mockReset();
  m.aiOn = true;
});

describe('очередь захватов (IndexedDB)', () => {
  it('сохраняет текст и файлы, отдаёт старые первыми, удаляет', async () => {
    const blob = new Blob(['img'], { type: 'image/png' });
    await q.putCapture({ id: 'b', createdAt: 2, text: 'второй', files: [], source: 'screen' });
    await q.putCapture({
      id: 'a',
      createdAt: 1,
      text: 'первый',
      files: [{ name: 's.png', type: 'image/png', blob }],
      source: 'share',
    });
    expect((await q.listCaptures()).map((x) => x.id)).toEqual(['a', 'b']);
    const a = await q.getCapture('a');
    expect(a?.files[0]?.name).toBe('s.png');
    // the bytes themselves: fake-indexeddb can't clone a happy-dom Blob; browsers keep Blobs in IndexedDB
    expect(a?.files[0]?.type).toBe('image/png');
    await q.deleteCapture('a');
    expect((await q.listCaptures()).map((x) => x.id)).toEqual(['b']);
  });
});

describe('service worker: Web Share Target', () => {
  const src = readFileSync(resolve(__dirname, '../../../public/capture-sw.js'), 'utf8');
  const origin = 'https://app.example';
  function load() {
    const h: Record<string, (e: unknown) => void> = {};
    const self = {
      addEventListener: (t: string, f: (e: unknown) => void) => (h[t] = f),
      location: { origin },
    };
    const redirect = (url: string, status: number) => ({ url, status });
    runInNewContext(src, {
      self,
      indexedDB,
      crypto,
      URL,
      console,
      Response: { redirect },
    });
    return (method: string, path: string, fd?: FormData) => {
      let res: Promise<{ url: string; status: number }> | undefined;
      h.fetch!({
        request: { method, url: origin + path, formData: async () => fd },
        respondWith: (p: Promise<{ url: string; status: number }>) => (res = p),
      });
      return res;
    };
  }

  it('POST /capture/share — в очередь (текст без повторов, файлы), 303 на /capture?shared=<id>', async () => {
    const fetch = load();
    const fd = new FormData();
    fd.append('title', 'Статья');
    fd.append('text', 'Посмотреть https://x.example/a');
    fd.append('url', 'https://x.example/a');
    fd.append('files', new File(['png'], 'shot.png', { type: 'image/png' }));
    const r = await fetch('POST', '/capture/share', fd)!;
    expect(r.status).toBe(303);
    const id = new URL(r.url).searchParams.get('shared')!;
    expect(r.url).toBe(`${origin}/capture?shared=${id}`);
    const saved = await q.getCapture(id);
    expect(saved?.text).toBe('Статья\nПосмотреть https://x.example/a');
    expect(saved?.source).toBe('share');
    expect(saved?.files.map((f) => [f.name, f.type])).toEqual([['shot.png', 'image/png']]);
  });

  it('GET, чужой путь и чужой origin не перехватываются', () => {
    const fetch = load();
    expect(fetch('GET', '/capture/share')).toBeUndefined();
    expect(fetch('POST', '/api/x')).toBeUndefined();
  });
});

describe('черновик захвата', () => {
  it('splitNote: первая строка — название, остальное — описание; пусто — имя файла', () => {
    expect(c.splitNote('Купить домен\n\nдо пятницы', 'f')).toEqual({
      title: 'Купить домен',
      description: 'до пятницы',
    });
    expect(c.splitNote('  ', 'shot.png')).toEqual({ title: 'shot.png', description: '' });
    const long = 'x'.repeat(600);
    expect(c.splitNote(long, 'f').title).toHaveLength(500);
    expect(c.splitNote(long, 'f').description).toBe(long);
  });

  it('план команд → черновик: описание текстом, строки «что ещё» без created/title/description', () => {
    const d = c.draftFromPlan(plan());
    expect(d.ai).toBe(true);
    expect(d.tasks).toHaveLength(1);
    expect(d.tasks[0]).toMatchObject({
      id: 't1',
      include: true,
      title: 'Починить вход',
      description: 'Скриншот\nhttps://x.example',
    });
    expect(d.tasks[0]!.changes.map((x) => x.field)).toEqual(['status', 'dueDate']);
  });

  it('пачка: правки пользователя, исключённые задачи не создаются, файлы — к каждой задаче', () => {
    const d = c.draftFromPlan(plan());
    d.tasks.push({ ...d.tasks[0]!, id: 't2', include: false, args: { id: 't2' } });
    d.tasks[0]!.title = '  Починить вход на Android ';
    d.tasks[0]!.description = 'Падает\nна Pixel';
    const muts = c.captureMutations(d, [
      { sha256: 'h', size: 3, mime: 'image/png', width: 10, height: 20, name: 's.png' },
    ]);
    expect(muts.map((x) => x.name)).toEqual(['task.create', 'attachment.create']);
    expect(muts[0]!.input).toMatchObject({
      id: 't1',
      statusId: ids.todo,
      dueDate: '2026-12-31',
      title: 'Починить вход на Android',
      description: {
        type: 'doc',
        content: [
          { type: 'paragraph', content: [{ type: 'text', text: 'Падает' }] },
          { type: 'paragraph', content: [{ type: 'text', text: 'на Pixel' }] },
        ],
      },
    });
    expect(muts[1]!.input).toMatchObject({
      taskId: 't1',
      fileSha256: 'h',
      name: 's.png',
      mime: 'image/png',
      size: 3,
      width: 10,
      height: 20,
    });
    // an emptied description is not sent
    d.tasks[0]!.description = ' ';
    expect(c.captureMutations(d, [])[0]!.input).not.toHaveProperty('description');
  });

  it('makeDraft: ИИ в проекте — слой команд в режиме capture', async () => {
    m.api.mockResolvedValue({ plan: plan() });
    const d = await c.makeDraft('не работает вход', ids.project, 'f');
    expect(d.ai).toBe(true);
    expect(m.api).toHaveBeenCalledWith(
      'POST',
      '/api/ai/commands/plan',
      expect.objectContaining({
        text: 'не работает вход',
        projectId: ids.project,
        mode: 'capture',
      }),
    );
  });

  it('makeDraft: нет подключения ИИ (409) или модуль выключен — одна задача в статусе todo', async () => {
    m.api.mockRejectedValue(new ApiError(409, 'conflict', 'Не настроено подключение к ИИ'));
    const d = await c.makeDraft('Позвонить в банк\nпро карту', ids.project, 'f');
    expect(d.ai).toBe(false);
    expect(d.tasks).toHaveLength(1);
    expect(d.tasks[0]).toMatchObject({ title: 'Позвонить в банк', description: 'про карту' });
    expect(d.tasks[0]!.args).toMatchObject({ projectId: ids.project, statusId: ids.todo });
    m.api.mockRejectedValue(new ApiError(404, 'module_disabled', 'Модуль ai выключен'));
    expect((await c.makeDraft('x', ids.project, 'f')).ai).toBe(false);
    m.aiOn = false;
    m.api.mockClear();
    expect((await c.makeDraft('x', ids.project, 'f')).ai).toBe(false);
    expect(m.api).not.toHaveBeenCalled();
  });

  it('makeDraft: нет сети — ошибка наверх (захват остаётся в очереди)', async () => {
    m.api.mockRejectedValue(new ApiError(0, 'network', 'network'));
    const e = await c.makeDraft('x', ids.project, 'f').catch((x: unknown) => x);
    expect(c.isOffline(e)).toBe(true);
  });

  it('transcribeFiles: аудио расшифровывается один раз, текст дописывается', async () => {
    m.transcribe.mockResolvedValue('купить молоко завтра');
    const cap = {
      id: 'v',
      createdAt: 1,
      text: 'Заметка',
      source: 'screen' as const,
      files: [
        { name: 'voice.webm', type: 'audio/webm', blob: new Blob(['a']) },
        { name: 's.png', type: 'image/png', blob: new Blob(['i']) },
      ],
    };
    await c.transcribeFiles(cap, 'ru');
    await c.transcribeFiles(cap, 'ru');
    expect(m.transcribe).toHaveBeenCalledTimes(1);
    expect(cap.text).toBe('Заметка\nкупить молоко завтра');
    expect(cap.files[0]!.transcribed).toBe(true);
  });

  it('applyDraft: файлы загружаются, одна пачка via command, ids созданных задач', async () => {
    m.upload.mockResolvedValue({ sha256: 'h', size: 3, mime: 'image/png', width: 1, height: 1 });
    const ids_ = await c.applyDraft(c.draftFromPlan(plan()), [
      { name: 's.png', type: 'image/png', blob: new Blob(['png']) },
    ]);
    expect(ids_).toEqual(['t1']);
    expect((m.upload.mock.calls[0]![0] as File).name).toBe('s.png');
    const [list, opts] = m.mutateMany.mock.calls[0]!;
    expect(opts).toEqual({ via: 'command' });
    expect((list as { name: string }[]).map((x) => x.name)).toEqual([
      'task.create',
      'attachment.create',
    ]);
  });
});
