# @sattva/grantscrm-mcp

Локальний **stdio MCP-сервер** для [GrantsCRM](https://github.com/sattva2020/grants_crm) —
тонкий клієнт-проксі, що підключає будь-який MCP-клієнт (Claude Code, Codex,
Cursor, тощо) до вашого GrantsCRM-воркспейсу.

Сервер нічого не обчислює локально: він ретранслює `tools/list` і `tools/call`
на remote-endpoint `/api/mcp` вашого інстансу GrantsCRM. Уся валідація, перевірки
прав (scope/RBAC), мультитенантність та аудит виконуються на сервері. Це означає,
що набір інструментів і їхні схеми **завжди синхронні** з сервером — оновлювати
пакет при додаванні нових tools не потрібно.

> **Чому окремий пакет, а не remote URL напряму?** Багато локальних агентів
> (Claude Code, Codex) очікують stdio-транспорт або не вміють в OAuth-flow remote
> MCP. Цей пакет дає простий локальний міст: ви тримаєте Bearer-токен у себе,
> а агент спілкується через stdio.

## Можливості

Усі tools GrantsCRM доступні через проксі (точний перелік і схеми сервер віддає
динамічно на `tools/list`):

- **Читання:** `search`, `get_grant`, `list_grants`, `get_task`, `list_tasks`,
  `get_document`, `list_documents`, `get_knowledge`, `list_knowledge`,
  `get_contact`, `list_contacts`.
- **Запис:** `create_grant`, `transition_grant`, `create_task`,
  `update_task_status`, `add_knowledge`, `update_knowledge`, `create_contact`,
  `update_contact`, `upload_document`.
- **Видалення (guarded, лише admin/owner):** `delete_grant`, `delete_task`,
  `delete_knowledge`, `delete_contact`, `delete_document`.

Реальний набір залежить від **scopes** вашого токена та вашої **ролі** у
воркспейсі. Якщо tool недоступний за правами — сервер поверне помилку
авторизації, а агент її побачить.

## Встановлення

Запуск напряму через `npx` (рекомендовано — без глобальної інсталяції):

```bash
npx -y @sattva/grantscrm-mcp
```

Або глобально:

```bash
npm install -g @sattva/grantscrm-mcp
grantscrm-mcp
```

Потрібен **Node.js >= 18**.

## Конфігурація (env)

| Змінна | Обовʼязкова | Опис |
| --- | --- | --- |
| `GRANTSCRM_MCP_BASE_URL` | так | Базовий URL вашого GrantsCRM, напр. `https://app.grantscrm.example`. Проксі звертається до `${BASE_URL}/api/mcp`. |
| `GRANTSCRM_MCP_TOKEN` | так | Bearer-токен: **OAuth access-token** або **API-ключ**. Отримайте у `Settings → Agents` вашого воркспейсу (raw-ключ показується один раз). |
| `GRANTSCRM_MCP_TIMEOUT_MS` | ні | Таймаут одного HTTP-запиту, мс. Дефолт `30000`. |
| `GRANTSCRM_MCP_MAX_RETRIES` | ні | Кількість повторів на мережевих/5xx помилках. Дефолт `2`. |
| `GRANTSCRM_MCP_RETRY_DELAY_MS` | ні | Базова затримка backoff між повторами, мс (експоненційно). Дефолт `500`. |

> **Безпека токена.** Токен дає доступ до даних вашого воркспейсу в межах
> наданих scopes. Не комітьте його у репозиторій і не вставляйте у публічні
> конфіги. Один OAuth-токен прив'язаний до одного воркспейсу й відкликається
> при втраті membership / зміні ролі.

## Налаштування клієнтів

### Claude Code

Через CLI (найпростіше):

```bash
claude mcp add grantscrm \
  --env GRANTSCRM_MCP_BASE_URL=https://app.grantscrm.example \
  --env GRANTSCRM_MCP_TOKEN=your-token-here \
  -- npx -y @sattva/grantscrm-mcp
```

Або вручну у `.mcp.json` (проєктний) / `~/.claude.json` (глобальний):

```json
{
  "mcpServers": {
    "grantscrm": {
      "command": "npx",
      "args": ["-y", "@sattva/grantscrm-mcp"],
      "env": {
        "GRANTSCRM_MCP_BASE_URL": "https://app.grantscrm.example",
        "GRANTSCRM_MCP_TOKEN": "your-token-here"
      }
    }
  }
}
```

### Codex

У `~/.codex/config.toml`:

```toml
[mcp_servers.grantscrm]
command = "npx"
args = ["-y", "@sattva/grantscrm-mcp"]

[mcp_servers.grantscrm.env]
GRANTSCRM_MCP_BASE_URL = "https://app.grantscrm.example"
GRANTSCRM_MCP_TOKEN = "your-token-here"
```

### Будь-який MCP-клієнт (stdio)

Запустіть бінар із заданими env-змінними — клієнт спілкується через stdin/stdout:

```bash
GRANTSCRM_MCP_BASE_URL=https://app.grantscrm.example \
GRANTSCRM_MCP_TOKEN=your-token-here \
npx -y @sattva/grantscrm-mcp
```

## Як це працює

```
MCP-клієнт ──stdio──▶ @sattva/grantscrm-mcp ──HTTPS JSON-RPC (Bearer)──▶ GrantsCRM /api/mcp
   (Claude Code)         (цей пакет)                                (tool-registry, RBAC, аудит)
```

- Транспорт до клієнта — **stdio** (через офіційний `@modelcontextprotocol/sdk`).
- Транспорт до сервера — **stateless JSON-RPC 2.0 over HTTPS POST** з
  `Authorization: Bearer <token>`.
- `tools/list` і `tools/call` пробрасуються 1:1. Помилки авторизації/валідації
  з сервера повертаються клієнту як MCP-помилки; мережеві збої — як
  `isError`-результат (щоб агент міг відреагувати).
- Повтори (retry) з експоненційним backoff на тимчасових помилках
  (`408/429/502/503/504`, мережа, таймаут). `401` не ретраїться — це сигнал
  перевірити токен.

## Розробка

```bash
pnpm install        # ізольовано від root-репозиторію (власний lockfile)
pnpm run build      # tsc → dist/
pnpm run typecheck  # tsc --noEmit
node dist/index.js  # локальний запуск (потрібні env-змінні)
```

> Пакет **самодостатній** і **публікується незалежно у npm**. Він НЕ входить у
> Docker-образ застосунку GrantsCRM і не бере участі у root `pnpm install`
> (власний `package.json` + власний `pnpm-lock.yaml`).

## Ліцензія

UNLICENSED — частина проєкту GrantsCRM.
