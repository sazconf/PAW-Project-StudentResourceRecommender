# Week 14 PPAW — Telegram Bot Integration

**Project:** Smart Student Resource Recommender (SSR)  
**Repository:** https://github.com/sazconf/PAW-Project-StudentResourceRecommender  
**Library:** `node-telegram-bot-api` (`^2.5.0`, Long Polling v2 CommonJS API: `{ Bot, Api }`)  
**Status:** Implemented, verified with mocked automated tests, and tested live against Telegram for `/start` and automatic resource-creation notifications (see screenshot below). Additional live screenshots for `/stats`, `/recent`, and unauthorized chat rejection can still be added if desired.

---

## 1. Telegram Bot Setup (BotFather)

1. Open Telegram and search for **`@BotFather`**.
2. Send `/newbot`, choose a display name (e.g., `SSR Resource Bot`) and a username ending in `bot`.
3. Copy the HTTP API token issued by `@BotFather`.
4. Send any message (e.g., `/start`) to your newly created bot so Telegram records the chat.
5. Obtain your numeric Telegram Chat ID (for example via `@userinfobot` or by checking `https://api.telegram.org/bot<TOKEN>/getUpdates` locally — **never commit or share this URL/token**).
6. Add both values to your local `.env` file (never to `.env.example` or Git):

```env
TELEGRAM_BOT_TOKEN=your_real_bot_token
TELEGRAM_CHAT_ID=your_numeric_chat_id
```

---

## 2. Architecture & Integration Workflow

The Telegram integration follows SSR's existing layered CommonJS structure (`config/`, `services/`, `bot/`, `controllers/`, `models/`):

| File | Responsibility |
| :--- | :--- |
| [`config/telegram.js`](../../config/telegram.js) | Reads `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` dynamically from `process.env`; exposes `isTelegramConfigured()`, `isTelegramNotificationConfigured()`, and fail-closed `isAdminChat(chatId)`. |
| [`services/telegram.service.js`](../../services/telegram.service.js) | Manages the v2 `Bot` singleton and `Api` client, redacts tokens in error logs (`sanitizeTelegramError`), formats resource notifications (`formatResourceCreatedMessage`), and exposes non-throwing `notifyResourceCreated(resource)`. |
| [`bot/handlers/start.handler.js`](../../bot/handlers/start.handler.js) | Handles `/start` by listing available commands and basic usage instructions without exposing tokens or admin chat IDs. |
| [`bot/handlers/stats.handler.js`](../../bot/handlers/stats.handler.js) | Handles admin-only `/stats` using existing `ResourceModel.getStats()`. |
| [`bot/handlers/recent.handler.js`](../../bot/handlers/recent.handler.js) | Handles admin-only `/recent` using existing `ResourceModel.findPage({ sort: 'newest', page: 1, limit: 5 })`. |
| [`bot/bot.js`](../../bot/bot.js) | Registers `/start`, `/stats`, `/recent`, and `bot.catch(...)`, and starts Long Polling at most once while skipping startup when `NODE_ENV === 'test'`. |
| [`app.js`](../../app.js) | Calls `startTelegramBot()` inside `if (require.main === module)` after `app.listen(...)` and calls `stopTelegramBot()` on `SIGTERM`. |
| [`controllers/apiController.js`](../../controllers/apiController.js) | Triggers `await notifyResourceCreated(created)` after `ResourceModel.create(...)` in `createResource`, wrapped so notification failures never undo or fail HTTP `201`. |

### Notification Workflow (`POST /api/resources`)

```mermaid
flowchart LR
  Admin["Admin Browser (/manage)"] -->|"POST /api/resources\n(Session + CSRF)"| API["apiController.createResource()"]
  API --> Model["ResourceModel.create()"]
  Model --> PG[("PostgreSQL resources")]
  PG -->|"created row"| API
  API -->|"try/catch"| Notify["telegram.service.notifyResourceCreated()"]
  Notify --> Check{"Token & Chat ID set?"}
  Check -->|"No"| Skip["Skip cleanly (no error)"]
  Check -->|"Yes"| Send["bot.api.sendMessage()\n(link previews disabled)"]
  Send -->|"Error"| Redact["Log via sanitizeTelegramError()\n(never throws)"]
  Send -->|"OK"| Return201["Return HTTP 201 JSON"]
  Skip --> Return201
  Redact --> Return201
```

Every resource-creation notification includes the available fields from the inserted row:
- `ID`
- `Title`
- `Subject`
- `Difficulty`
- `Type` (`resource_type`)
- `URL`

No duplicate SQL queries were added: `/stats` reuses `ResourceModel.getStats()` and `/recent` reuses `ResourceModel.findPage({ sort: 'newest', page: 1, limit: 5 })` (`ORDER BY created_at DESC, id DESC`).

---

## 3. Commands & Authorization

| Command | Access | Existing Data Method Used | Behavior |
| :--- | :--- | :--- | :--- |
| `/start` | Public (any chat) | None | Displays available commands and usage note. Does not expose tokens, internal config, or admin chat ID. |
| `/stats` | **Admin only** | `ResourceModel.getStats()` | Returns `total`, `assessed` (approved), and `unassessed` resource counts. Rejects unauthorized chats without querying PostgreSQL. |
| `/recent` | **Admin only** | `ResourceModel.findPage({ sort: 'newest', page: 1, limit: 5 })` | Lists up to 5 newest resources (ID, title, subject, difficulty, type, URL) with link previews disabled. Handles empty catalogues cleanly. Rejects unauthorized chats without querying PostgreSQL. |

### Authorization Rule (`config/telegram.js`)
- `isAdminChat(chatId)` compares `String(chatId).trim()` strictly against `process.env.TELEGRAM_CHAT_ID.trim()`.
- Fails closed: if `TELEGRAM_CHAT_ID` is empty/unset or `chatId` is missing, access is denied.
- Rejected response: `"Access denied. This command is restricted to the SSR administrator."`

---

## 4. Long Polling & Test Isolation

SSR uses **`node-telegram-bot-api` v2.5.0** with Long Polling via `bot.startPolling()` (no public HTTPS webhook URL required for local development):

- **Single startup:** `startTelegramBot()` keeps a module-level singleton via `getBotInstance()` / `setBotInstance()`. Repeated calls return the existing instance without starting a second polling loop.
- **Main entrypoint guard:** `app.js` calls `startTelegramBot()` strictly inside `if (require.main === module)` after `app.listen(...)`, wrapped in `try/catch` so startup errors cannot crash the Express HTTP server.
- **Test-import protection:** `startTelegramBot()` also returns `null` when `process.env.NODE_ENV === 'test'` unless `{ allowInTest: true }` is explicitly passed in unit/integration tests.
- **Graceful shutdown:** `SIGTERM` in `app.js` invokes `stopTelegramBot()` (calling `bot.stop()`, awaiting the polling promise, and calling `bot.close()`) alongside `server.close()`.
- **Error redaction:** `sanitizeTelegramError()` strips both the configured `TELEGRAM_BOT_TOKEN` value and any `/bot\d+:[A-Za-z0-9_-]+/g` pattern before writing errors to `console.error`.

*Note on library version:* `npm install node-telegram-bot-api` resolved to **v2.5.0**, which is a redesigned v2 API (`new Bot(token)`, `new Api(token)`, `bot.command(...)`, `ctx.reply({ text })`, `api.sendMessage({ chat_id, text })`, `bot.startPolling()`, `bot.stop()`). It is incompatible with v1 tutorials using `new TelegramBot(token, { polling: true })` and `onText(...)`.

---

## 5. Environment Configuration & Secret Protection

Placeholders added to [`.env.example`](../../.env.example):

```env
# Telegram Bot Configuration
TELEGRAM_BOT_TOKEN=
TELEGRAM_CHAT_ID=
```

Verified Git safety:
- `.gitignore` line 2 ignores `.env` (confirmed via `git check-ignore -v .env`).
- Local `.env` values were not overwritten or printed.
- Automated tests explicitly blank `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` and mock `node-telegram-bot-api` in `tests/setup/test-setup.js`, so tests never touch real Telegram credentials or networks.

---

## 6. Automated Test Cases & Actual Results

Added [`tests/integration/week14Telegram.test.js`](../../tests/integration/week14Telegram.test.js) and global `node-telegram-bot-api` v2 mocking in [`tests/setup/test-setup.js`](../../tests/setup/test-setup.js).

### Test Cases Covered (9 tests in `week14Telegram.test.js`)
1. Bot does **not** start polling when `app.js` is imported by tests.
2. `startTelegramBot({ allowInTest: true })` skips cleanly when token is unset, starts Long Polling **exactly once** when configured, registers `start`/`stats`/`recent`, is idempotent on repeat calls, and stops cleanly.
3. `isAdminChat()` authorizes exact string/number matches, rejects other IDs, and fails closed when `TELEGRAM_CHAT_ID` is unset.
4. `/start` returns available commands and instructions without leaking tokens or admin chat ID.
5. `/stats` returns `ResourceModel.getStats()` counts for admin, rejects unauthorized chats without querying PostgreSQL, and fails closed when `TELEGRAM_CHAT_ID` is unset.
6. `/recent` returns latest resources (`ORDER BY created_at DESC, id DESC`, `LIMIT 5 OFFSET 0`) for admin with link previews disabled, handles empty catalogues, and rejects unauthorized chats without querying PostgreSQL.
7. `POST /api/resources` sends a formatted Telegram notification (ID, title, subject, difficulty, type, URL) when configured.
8. `POST /api/resources` **still returns HTTP `201`** when Telegram `sendMessage` rejects, and redacts the bot token (`[REDACTED_TOKEN]`) from logged errors.
9. `POST /api/resources` skips Telegram cleanly when env vars are unset.

### Actual Verification Output (`npx vitest run`)
- **Command:** `npx vitest run`
- **Exit code:** `0`
- **Test Files:** `17 passed (17)`
- **Tests:** `111 passed (111)` (including `tests/integration/week14Telegram.test.js (9 tests) 423ms`)
- **Duration:** `4.12s`

*(All Telegram interactions in automated tests were mocked via `globalThis.__telegramMock`; no live Telegram API calls were performed.)*

---

## 7. Manual Verification & Screenshots Needed

Before final submission, perform these live checks using your real `.env` credentials and insert genuine screenshots below:

- [x] Set real `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` in local `.env` (do **not** commit `.env`).
- [x] Start SSR (`npm start`) and verify console shows `Telegram bot started with Long Polling.`
- [x] Send `/start` to your bot in Telegram and capture screenshot.
- [ ] Send `/stats` from your authorized admin chat and verify counts match your PostgreSQL catalogue.
- [ ] Send `/recent` from your authorized admin chat and verify the 5 newest resources match `/manage`.
- [ ] Send `/stats` and `/recent` from a second (unauthorized) Telegram account/chat and confirm access is denied without revealing catalogue data.
- [x] Create a new resource via `/manage` (`POST /api/resources`) and verify the automatic notification arrives in your admin chat with ID, title, subject, difficulty, type, and URL.
- [ ] *(Optional negative test)* Temporarily set an invalid token or disconnect network while creating a resource and confirm `/manage` still succeeds with HTTP `201` while the server logs a redacted error safely.

### Live Telegram Evidence

#### `/start` Command & Automatic Resource Creation Notification (`./screenshots/week14-telegram-live.jpg`)

![Live Telegram Bot /start Command and Resource Creation Notification](./screenshots/week14-telegram-live.jpg)

*Explanation:* Real Telegram chat screenshot showing the bot's `/start` command menu (`/start`, `/stats`, `/recent`) and automatic `New SSR Learning Resource Created` alerts delivered after creating `ID: 33` (*Full Stack Open*, Web Development, Intermediate, Course, `https://fullstackopen.com/en/`).

### Remaining Optional Screenshot Placeholders

1. **Bot Startup & Long Polling Console Output**  
   `<!-- Insert screenshot here: e.g. ![Telegram Polling Startup](./screenshots/week14-bot-startup.png) -->`  
   *Caption:* Terminal showing `SSR is running at http://localhost:3000` and `Telegram bot started with Long Polling.`

2. **`/stats` Command (Authorized Admin)**
   `<!-- Insert screenshot here: e.g. ![Telegram /stats Command](./screenshots/week14-stats-admin.png) -->`  
   *Caption:* Live catalogue statistics returned by `ResourceModel.getStats()`.

3. **`/recent` Command (Authorized Admin)**
   `<!-- Insert screenshot here: e.g. ![Telegram /recent Command](./screenshots/week14-recent-admin.png) -->`  
   *Caption:* 5 most recently added SSR resources returned by `ResourceModel.findPage()`.

4. **Unauthorized Access Rejection (`/stats` & `/recent`)**
   `<!-- Insert screenshot here: e.g. ![Telegram Unauthorized Rejection](./screenshots/week14-unauthorized.png) -->`  
   *Caption:* Rejection message shown to a non-admin Telegram chat ID.
