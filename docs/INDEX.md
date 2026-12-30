---
type: "registry"
status: "active"
module: ""
updated: "2026-12-30"
summary: "Точка входа: модули docs/ по подпроектам, прочие документы по типам."
related: []
generated: true
---

# Индекс документации

Точка входа; руками не править (`.dpcli/dpcli docs index`). Читать по кусочку, не целиком:
- найти — `.dpcli/dpcli docs find <слова>` (путь — summary), выводы — `.dpcli/dpcli docs findings <слова>` ([реестр выводов](registry/findings.md)), журналы модулей — `.dpcli/dpcli search`;
- читать — `.dpcli/dpcli docs section <путь>` (оглавление), затем `.dpcli/dpcli docs section <путь> <номер|заголовок>`.

Модули — по подпроектам (area), внутри — по дате плана: строка на модуль, под ней — его прочие документы.

## Модули без area

- **docs-en** — Перевод на английский документов, попадающих в публичный репозиторий — docs/contracts и docs/guides [closed 2026-10-30] — [план](plan/docs-en.md) · [решения](plan/docs-en/decisions.md) · [сводка](plan/docs-en/summary.md) · полный журнал: `archive/docs-en`
- **collab** — План модуля collab: чат (каналы, треды, личные сообщения, push) и документы (дерево страниц на TipTap, связь с задачами) [closed 2026-11-02] — [план](plan/collab.md) · [контракты](contracts/collab.md) · [решения](plan/collab/decisions.md) · [сводка](plan/collab/summary.md) · полный журнал: `676d0b6`
- **core** — План модуля core: каркас, БД, синхронизация, мутаторы, авторизация, файлы, уведомления, модули, API-токены, MCP [closed 2026-11-02] — [план](plan/core.md) · [контракты](contracts/core.md) · [решения](plan/core/decisions.md) · [сводка](plan/core/summary.md) · полный журнал: `93e7309`
  - [docs/contracts/core-api-v1.md](contracts/core-api-v1.md) — API tokens, Bearer, REST /api/v1 and MCP /mcp — part of C-http v8 (docs/contracts/core.md); examples are checked by the contract test [closed]
  - [docs/contracts/core-mutators.md](contracts/core-mutators.md) — Domain mutators of C-mutators v17 — names, args, rules; checked against domainMutators in packages/shared/test/check-mutators.ts [closed]
  - [docs/contracts/core-schema.md](contracts/core-schema.md) — Entities of C-schema v21 — tables, fields, nullability, scope/write/bootstrap/indexes; checked by the contract test [closed]
  - [docs/guides/mcp.md](guides/mcp.md) — Connecting an AI client to Planar over MCP: token, /mcp URL, configuration, tools, read/write permissions
  - [docs/guides/time-machine.md](guides/time-machine.md) — Time machine (PLNRAPP-931) — a project and a task at a past moment, Restore, While you were away; how the state is reconstructed from activity and the changes journal
- **design** — План модуля design: визуал Planar в стиле Linear — C-ui v3, оболочка, Список/Доска, карточка, настройки, mobile, скриншоты [closed 2026-11-02] — [план](plan/design.md) · [контракты](contracts/design.md) · [решения](plan/design/decisions.md) · [сводка](plan/design/summary.md) · полный журнал: `c55b909`
- **features** — План модуля features: ярус A v1 — пользовательские поля, Таблица, Календарь, связи задач [closed 2026-11-02] — [план](plan/features.md) · [контракты](contracts/features.md) · [решения](plan/features/decisions.md) · [сводка](plan/features/summary.md) · полный журнал: `f1e8baf`
- **ops** — План ops: prod-стек с Caddy и TLS, бэкапы с тестом восстановления, health и метрики, обновление, инструкция по развёртыванию [closed 2026-11-02] — [план](plan/ops.md) · [контракты](contracts/ops.md) · [решения](plan/ops/decisions.md) · [сводка](plan/ops/summary.md) · полный журнал: `7090e90`
  - [docs/guides/deploy.md](guides/deploy.md) — Deploying planar on a single VPS - .env, first start, backups and restore, upgrade, monitoring, troubleshooting
- **p3** — План модуля p3: совместное редактирование (Yjs), Timeline, Workload, дашборды, формы, GitLab (опрос API) [closed 2026-11-02] — [план](plan/p3.md) · [контракты](contracts/p3.md) · [решения](plan/p3/decisions.md) · [сводка](plan/p3/summary.md) · полный журнал: `dca93da`
- **p4** — План модуля p4: повторяющиеся задачи и шаблоны, цели и вехи, email-уведомления (SMTP), внешние плагины через iframe [closed 2026-11-02] — [план](plan/p4.md) · [контракты](contracts/p4.md) · [решения](plan/p4/decisions.md) · [сводка](plan/p4/summary.md) · полный журнал: `febbb8d`
- **polish** — Доводка после фазы 2: тёплый старт до бюджета 400 мс и мелкие недочёты автоматизаций, webhooks и e2e [closed 2026-11-02] — [план](plan/polish.md) · [решения](plan/polish/decisions.md) · [сводка](plan/polish/summary.md) · полный журнал: `8487630`
  - [docs/research/pl1-warm-start.md](research/pl1-warm-start.md) — Тёплый старт ~405–420 мс: время в чтении IndexedDB и монтировании Vue; модули и zod не причина; бюджет поднят до 450 [closed]
- **tails** — Визуальные хвосты фазы 3: карточки доски, крошки на телефоне, раздел чата, экран входа, иконка приоритета, пустые ячейки строки [closed 2026-11-02] — [план](plan/tails.md) · [решения](plan/tails/decisions.md) · [сводка](plan/tails/summary.md) · полный журнал: `af6e562`
- **web** — План модуля web: PWA на Vue 3, клиент синхронизации, Список, Доска, карточка задачи, Cmd+K, виды, Inbox, настройки, токены [closed 2026-11-02] — [план](plan/web.md) · [контракты](contracts/web.md) · [решения](plan/web/decisions.md) · [сводка](plan/web/summary.md) · полный журнал: `6dc403d`
- **work** — План модуля work: учёт времени, спринты, автоматизации, webhooks, связи в REST/MCP, импорт, хвосты фазы 1 [closed 2026-11-02] — [план](plan/work.md) · [контракты](contracts/work.md) · [решения](plan/work/decisions.md) · [сводка](plan/work/summary.md) · полный журнал: `e1f61be`
  - [docs/contracts/work-api.md](contracts/work-api.md) — Work contracts, part 2 — C-modules v5 and v6 (enqueue, SDK, module settings, collab fixes), REST v1 and MCP (WK-5) [closed]
  - [docs/research/wk16-budgets.md](research/wk16-budgets.md) — A/B 5×5 main против feature/work — бюджеты §7 не ухудшились за шумом; switch +8 % не доказано, хост у порогов [closed]
- **projects** — Проект как единица настройки — статусы, метки и модули в проекте; личный вид узла на сервере; доводка списка, PWA-обновления и мелочи UI [closed 2026-11-03] — [план](plan/projects.md) · [контракты](contracts/projects.md) · [решения](plan/projects/decisions.md) · [сводка](plan/projects/summary.md) · полный журнал: `archive/projects`
- **ai4** — Модуль ai4 (PLNRAPP-169): harness в документах проекта — формат, diff, «Применить harness», загрузка, пакет «Разработка» [closed 2026-11-11] — [план](plan/ai4.md) · [решения](plan/ai4/decisions.md) · [сводка](plan/ai4/summary.md) · полный журнал: `archive/ai4`
- **ai10** — ИИ-10 (PLNRAPP-176) — Runner: сервис ai-runner, LLM-прокси в api, протокол агент-образа, образ planar-ai-agent [closed 2026-11-12] — [план](plan/ai10.md) · [контракты](contracts/ai10.md) · [решения](plan/ai10/decisions.md) · [сводка](plan/ai10/summary.md) · полный журнал: `archive/ai10`
  - [docs/research/agent-env.md](research/agent-env.md) — Окружение прогона «Разработка» — образ старше main, сеть только через squid; npm доступен, падает corepack (fetch без прокси, noexec /tmp); Docker закрыт намеренно [closed]
- **ai5** — ИИ-5 (PLNRAPP-170) — ИИ-диалог по документу (diff, «Принять») и визард инициализации ИИ в Настройки → ИИ [closed 2026-11-12] — [план](plan/ai5.md) · [решения](plan/ai5/decisions.md) · [сводка](plan/ai5/summary.md) · полный журнал: `archive/ai5`
- **ai6** — ИИ-6 (PLNRAPP-171) — мониторинг ИИ: вкладка «ИИ» в задаче, «Задачи ИИ» для админов, лимиты, выключатель [closed 2026-11-12] — [план](plan/ai6.md) · [решения](plan/ai6/decisions.md) · [сводка](plan/ai6/summary.md) · полный журнал: `archive/ai6`
- **ai7** — Модуль ai7 (PLNRAPP-172): письма от ИИ — комментарий-пачка на подтверждение, «ок» отправляет батчем через email, правки перезапускают прогон [closed 2026-11-12] — [план](plan/ai7.md) · [решения](plan/ai7/decisions.md) · [сводка](plan/ai7/summary.md) · полный журнал: `archive/ai7`
- **ai9** — ИИ-9a (PLNRAPP-175) — ИИ в чате: личный и групповой, инструменты MCP с правами инициатора, подтверждение «да» [closed 2026-11-12] — [план](plan/ai9.md) · [решения](plan/ai9/decisions.md) · [сводка](plan/ai9/summary.md) · полный журнал: `archive/ai9`
- **ai9p** — ИИ-9 (PLNRAPP-174) — harness-пакеты «Продажи», «Найм», «Поддержка» (llm-действия), тесты, демо-сид [closed 2026-11-12] — [план](plan/ai9p.md) · [решения](plan/ai9p/decisions.md) · [сводка](plan/ai9p/summary.md) · полный журнал: `archive/ai9p`
- **aifix** — PLNRAPP-187 — исправление всех 27 находок ревью модуля ИИ, 4 параллельные задачи + ревью безопасности [closed 2026-11-12] — [план](plan/aifix.md) · [решения](plan/aifix/decisions.md) · [сводка](plan/aifix/summary.md) · полный журнал: `archive/aifix`
- **docai** — PLNRAPP-219 — ИИ в комментариях к документам (шаг 2 разбивки PLNRAPP-209) [closed 2026-11-15] — [план](plan/docai.md) · [контракты](contracts/docai.md) · [решения](plan/docai/decisions.md) · [сводка](plan/docai/summary.md) · полный журнал: `archive/docai`
- **aikb** — PLNRAPP-233 — знания о Planar в базовых правилах всех ИИ-взаимодействий (подзадачи PLNRAPP-234…240) [closed 2026-11-16] — [план](plan/aikb.md) · [контракты](contracts/aikb.md) · [решения](plan/aikb/decisions.md) · [сводка](plan/aikb/summary.md) · полный журнал: `archive/aikb`
- **chatai** — PLNRAPP-210 — личный чат с ИИ с полным доступом: настройка системы, документация Planar, пачки (подзадачи PLNRAPP-266…270) [closed 2026-11-16] — [план](plan/chatai.md) · [решения](plan/chatai/decisions.md) · [сводка](plan/chatai/summary.md) · полный журнал: `archive/chatai`
- **mcpall** — PLNRAPP-271 — полное управление инстансом через MCP: ~50 функций интерфейса в REST v1 + MCP (подзадачи PLNRAPP-272…279) [closed 2026-11-16] — [план](plan/mcpall.md) · [контракты](contracts/mcpall.md) · [решения](plan/mcpall/decisions.md) · [сводка](plan/mcpall/summary.md) · полный журнал: `archive/mcpall`
- **aistat** — Статус ИИ отдельно от статуса задачи, «Отвечает ИИ» под комментарием, затраты ИИ по задаче и отчёт (PLNRAPP-399…403) [closed 2026-11-17] — [план](plan/aistat.md) · [контракты](contracts/aistat.md) · [решения](plan/aistat/decisions.md) · [сводка](plan/aistat/summary.md) · полный журнал: `archive/aistat`

## Прочие документы

### Описания систем (guide)

- [docs/guides/risk-radar.md](guides/risk-radar.md) — Risk radar (radar module) — signals of stuck and burning work, their rules and thresholds, «Not important», the daily digest, REST/MCP

### Планы (plan)

- [docs/roadmap.md](roadmap.md) — Роадмап Planar: MVP + v1(часть) + API-токены и MCP за 24 ч параллельной работы — модули, задачи, волны, контракты, приёмка

### Контракты стыков (contract)

- [docs/contracts/pwa.md](contracts/pwa.md) — C-pwa v1: usePwa() — service worker update and PWA install state for the UI [closed]

### Справка (reference)

- [docs/contracts/cloud-link.md](contracts/cloud-link.md) — Связь инстанса с облаком — ENV, setup, API состояния триала/оплаты, домена и тарифа ИИ, шлюз нашего ИИ, блокировка после триала
- [docs/contracts/launch.md](contracts/launch.md) — launch contracts — SETUP_TOKEN, DB_POOL_MAX, DEMO_MODE, GET /api/setup, demo seed and reset, images, CI and release compose [closed]

### Журналы (journal)

- [docs/plan/inbox-split/decisions.md](plan/inbox-split/decisions.md) — Решения (0) и вопросы (0, отвечено 0) модуля inbox-split [closed]
- [docs/plan/inbox-split/summary.md](plan/inbox-split/summary.md) — Сводка реализации модуля inbox-split: 1 задач, итоги и оговорки исполнителей [closed]
- [docs/plan/pwa/decisions.md](plan/pwa/decisions.md) — Decisions (0) and questions (0, 0 answered) of module pwa [closed]
- [docs/plan/pwa/summary.md](plan/pwa/summary.md) — Implementation summary of module pwa: 2 tasks, executor outcomes and caveats [closed]

### Реестры (registry)

- [docs/registry/findings.md](registry/findings.md) — Реестр выводов: что мы знаем, по модулям (пишется вручную).
