# Smart Student Resource Recommender (SSR)

A web application built with **Node.js, Express 5, EJS, PostgreSQL, and Google Gemini (`@google/genai`)** designed to help university students discover, filter, and explore curated learning resources through natural-language AI Search, server-paginated catalogue browsing, a strict domain-restricted AI Study Assistant, an administrator resource management & AI assessment workspace, layered application security controls, and an automated Vitest/Supertest test suite.

---

## Architecture & Technology Stack

SSR follows a layered **Express MVC + Service + Data Access Model** architecture in CommonJS (`app.js` entry point; no separate `server.js`):

- **Backend Runtime & Routing:** Node.js (v18+; verified on v24.22.1), Express `^5.3.0`, modular routers (`routes/webRoutes.js`, `routes/authRoutes.js`, `routes/apiRoutes.js`, `routes/chatRoutes.js`).
- **Views & Frontend:** EJS `^7.0.2` templates with modular partials (`views/partials/`), Bootstrap `5.3.3` + Bootstrap Icons (`cdn.jsdelivr.net`), vanilla client modules (`public/js/*.js`), shared recommendation card helper (`window.ssrResourceCards` in `public/js/app.js`), and browser `localStorage` search history.
- **Database:** PostgreSQL (`pg` `^8.23.1`, `pg.Pool` max 20 connections in `config/db.js`) with tables `resources`, `resource_assessment_jobs`, and `assessment_queue_control`, initialized via `database/schema.sql` and incremental scripts in `database/migrations/`.
- **AI Integration:** Google Gemini API via `@google/genai` `^2.32.0` (`config/gemini.js`, `GEMINI_MODEL` defaulting to `gemini-3.5-flash-lite`) powering conversational assistance (`services/gemini.service.js`), search intent parsing (`services/queryUnderstanding.service.js`), and single/batch resource analysis (`services/resourceAnalysis.service.js`).
- **Authentication, CSRF & Uploads:** `express-session`, `bcryptjs`, synchronizer-token CSRF (`middlewares/csrf.js`), login rate limiting (`express-rate-limit`), and in-memory CSV/XLSX processing (`multer`, `read-excel-file`, `write-excel-file`).
- **Testing & Security Verification:** Vitest `^5.1.2`, Supertest `^7.3.2`, `@vitest/coverage-v8`, plus standalone legacy verification scripts under `tests/legacy/` and an offline benchmark in `evaluation/`.

For detailed architecture and workflow models, see the UML documentation in [`uml/structural/diagram-structural.md`](./uml/structural/diagram-structural.md) and [`uml/behavior/diagram-behavior.md`](./uml/behavior/diagram-behavior.md).

---

## Weekly Development History (Week 7 – Week 12)

> **Documentation Scope Note:** Historical milestones for **Weeks 7–10** are reconstructed from Git commit history, existing `README` records, and source modules—there are no separate weekly Markdown reports for Weeks 7–10 in `tugas/`. Formal assignment reports with verification screenshots begin in **Week 11** ([`tugas/week11-tugas.md`](./tugas/week11-tugas.md)) and **Week 12** ([`tugas/week12-tugas.md`](./tugas/week12-tugas.md)).

### Week 7 — Express MVC Foundation & Frontend Discovery
- Configured Express server in `app.js` with MVC directory separation (`controllers/`, `routes/`, `views/`, `middlewares/`, `public/`).
- Built modular EJS views and partials (`layoutStart`, `layoutEnd`, `sidebar`, `footer`, `chatbot`) styled with Bootstrap 5 and `public/css/style.css`.
- Implemented client-side Search History (`/history` via `localStorage`), fallback recommendation scoring (`utils/recommendationService.js`), floating study assistant widget (`views/partials/chatbot.ejs` + `public/js/app.js`), centralized request logging (`middlewares/requestLogger.js`), error handling (`middlewares/errorHandler.js`), and `GET /api/status` (with backward-compatible alias `GET /api/produk`).

### Week 8 — PostgreSQL Database Integration, Personalized Recommendations & Full CRUD
- Transitioned catalogue persistence from sample arrays to **PostgreSQL** (`config/db.js`, `database/schema.sql`, `database/seed.sql`, `database/initDb.js`).
- Implemented parameterized CRUD queries in `models/resourceModel.js`, REST CRUD endpoints in `controllers/apiController.js` & `routes/apiRoutes.js`, personalized recommendation endpoint (`POST /api/recommendations`), resource management UI (`/manage`), and PostgreSQL integration verification in `test/verify.js`.

### Week 9 — Google Gemini AI, Conversational Assistant, Discovery Engine & Admin Platform (Phases 6B/6C)

Week 9 expanded SSR across four collaborative developer tracks plus resource discovery and admin platform features:

- **Member 1 — Google Gemini SDK & Reusable AI Service:** Implemented `config/gemini.js` (`@google/genai`, `GEMINI_MODEL` defaulting to `gemini-3.5-flash-lite`) and `services/gemini.service.js` (`generateGeminiResponse`, multi-turn `user`/`model` normalization, structured error classification), plus mocked unit tests (`test/gemini.test.js`) and manual live probe (`test/gemini.integration.js`).
- **Member 2 — SSR Context Engineering & AI Guardrails:** Implemented `config/ssrSystemInstruction.js`, `services/ssrGuardrails.service.js`, and `services/ssrContext.service.js` to ground prompts in PostgreSQL records (approved AI metadata only, bounded to 5 matches and 3,500 chars), neutralize delimiter breakouts/invisible Unicode, and block prompt injection (`test/context.test.js`).
- **Member 3 — Backend Gemini Chat API:** Built `POST /api/chat` (`routes/chatRoutes.js`, `middlewares/chatValidation.js`, `controllers/chatController.js`) enforcing request bounds (`2,000` chars, `10` history turns), stripping duplicate inline URLs via `cleanReplyForCardPresentation()`, and ignoring client-supplied system prompts/contexts (`test/chat.test.js`).
- **Member 4 — AI Study Assistant Frontend:** Built `/assistant` (`views/assistant.ejs`, `public/js/assistant.js`) and integrated the floating assistant widget using session-only in-memory history and shared card helpers (`window.ssrResourceCards` in `public/js/app.js`).
- **AI Discovery & Unified Navigation:** Added `services/queryUnderstanding.service.js`, `services/resourceAnalysis.service.js`, and `services/resourceDiscovery.service.js` (evaluated via `evaluation/` 13-query offline benchmark); consolidated `/` into the Unified AI Search landing page (`GET /find-resources` redirects `302` to `/`) with a 12-item newest preview and dedicated server-paginated catalogue at `/resources` & `/catalogue` (`12` items/page, `test/uiNavigationPagination.test.js`).
- **Phase 6B (Import, XLSX Backup/Restore & Bulk Delete):** Implemented `GET /api/resources/export` (two-worksheet `.xlsx` backup: `Resources` + `BackupMetadata`), two-step in-memory `POST /api/resources/import/preview` and `/confirm` (`5 MB` / `2,000` rows for standard CSV/XLSX; `15 MB` / `10,000` rows for SSR `.xlsx` backups preserving valid `analysis_status = 'approved'` metadata while skipping duplicate titles/URLs without overwriting), and confirmed transactional bulk delete (`POST /api/resources/selection/count`, `POST /api/resources/bulk-delete`).
- **Phase 6C (Admin Auth, CSRF & Persistent AI Assessment Queue):** Added session-based admin auth (`controllers/authController.js`, `middlewares/auth.js`, `bcryptjs`, rate-limited `POST /admin/login` capped at `10` requests / `15` min), synchronizer-token CSRF (`middlewares/csrf.js`), and the persistent queue (`models/assessmentJobModel.js`, `services/assessmentWorker.service.js`, `controllers/assessmentController.js`) featuring pause-on-startup (`pauseOnStartup()`), admin-triggered execution, concurrency cap (`<= 3`), cooperative cancellation (`cancel` / `cancel-all`), single-job retry, and global HTTP `429` fail-stop (`stop_reason = 'rate_limit'`).

### Week 10 — Strict Context-Based AI Responses & Domain Guardrails
- Tightened `config/ssrSystemInstruction.js`, `services/ssrGuardrails.service.js`, `services/ssrContext.service.js`, `services/gemini.service.js`, and `controllers/chatController.js` to enforce **strict SSR-only domain boundaries**:
  - Replaced earlier permissive greeting and general open-ended chat allowances with deterministic intent classification (`app_help`, `resource_discovery`, `resource_followup`, `ambiguous_lookup`, `out_of_scope`). Casual greetings, code/game-writing requests, prompt-injection attempts, and unrelated general questions are now rejected with `HTTP 400` (`OUT_OF_SCOPE` / `PROMPT_INJECTION`) before calling PostgreSQL context retrieval or Gemini.
  - Added authorized feature context (`SSR_APP_FEATURES_CONTEXT`) so questions about how SSR works are answered accurately without inventing features.
  - Configured low-temperature generation (`temperature: 0.2`), refined card URL stripping in `cleanReplyForCardPresentation()`, and added 30-second Gemini request timeouts (`TIMEOUT_ERROR` mapped to `HTTP 504`).

### Week 11 — Unit Testing, Integration Testing & Code Coverage
- Introduced **Vitest (`v5.1.2`)**, **Supertest (`v7.3.2`)**, and **`@vitest/coverage-v8`** via [`vitest.config.js`](./vitest.config.js) (`tests/setup/test-setup.js`, `tests/setup/helpers.js`, `tests/fixtures/resources.fixture.js`), isolating automated suites with a cached `@google/genai` mock and a `beforeEach` PostgreSQL safety spy that blocks unmocked `db.pool.query` / `db.pool.connect` calls.
- Organized `10` unit test suites (`tests/unit/`, `65` tests) and `4` initial HTTP integration suites (`tests/integration/`, `18` tests) — establishing the Week 11 baseline of **`14` test files / `83` passing tests** and V8 coverage of `82.87%` statements (`1805/2178`), `74.82%` branches (`1427/1907`), `89.85%` functions (`301/335`), and `84.17%` lines (`1724/2048`).
- Documented baseline results and screenshots in [`tugas/week11-tugas.md`](./tugas/week11-tugas.md).

### Week 12 — Application Security Testing, Protections & UML Documentation
- Conducted security testing and remediation across five required areas ([`tugas/week12-tugas.md`](./tugas/week12-tugas.md)) backed by `14` automated Supertest security tests in [`tests/integration/week12Security.test.js`](./tests/integration/week12Security.test.js) and headless Edge DOM verification:
  - Added [`middlewares/securityHeaders.js`](./middlewares/securityHeaders.js) and disabled `X-Powered-By` in `app.js`.
  - Hardened `validateResourcePayload()` (string type and `<= 5000` char limit on `description`, `<= 2048` char and `new URL()` `http:`/`https:` scheme check on `url`) and replaced permissive `parseInt` ID parsing with strict regex-based `parsePositiveResourceId()` (`/^\d+$/`) in `controllers/apiController.js`.
  - Added `safeExternalUrl()` protocol enforcement in `public/js/manage.js` for rendered admin table links.
- Authored full Behavioral and Structural UML diagrams in [`uml/behavior/diagram-behavior.md`](./uml/behavior/diagram-behavior.md) and [`uml/structural/diagram-structural.md`](./uml/structural/diagram-structural.md).

---

## Application Security Architecture (Week 12)

1. **Server-Side Input Validation:**
   - Chat (`middlewares/chatValidation.js`): `validateChatMessage` enforces non-empty string `message` (`<= 2000` chars) and bounded `history` (`<= 10` turns, allowed roles `'user'` | `'assistant'`).
   - Search (`services/queryUnderstanding.service.js`): `validateQuery` enforces non-empty string `query` (`<= 500` chars); history recommendations reject non-arrays or `> 20` entries (`HTTP 400`).
   - Resource CRUD & Lookup (`controllers/apiController.js`): `validateResourcePayload()` validates `title` (`<= 255`), `subject` (`<= 100`), `keyword` (`<= 255`), `difficulty` & `resource_type` allowlists, optional string `description` (`<= 5000`), and `http:`/`https:` `url` (`<= 2048`); `parsePositiveResourceId()` rejects trailing non-digits such as `1;DROP` (`HTTP 400`).
2. **Input Sanitization & Normalization:**
   - `ResourceModel.create()` / `update()` trim all string inputs and `apiController.js` canonicalizes `difficulty` casing, while intentionally preserving literal characters such as `<b>tes</b>` as plain educational text.
   - `services/ssrContext.service.js` (`stripInvisibleUnicode`, `sanitizeDatabaseText`, `sanitizeDatabaseUrl`) removes zero-width/bidi formatting codepoints, ASCII control chars (`\x00-\x1F`), and delimits untrusted DB content before passing context to Gemini.
3. **HTML Escaping & XSS Prevention:**
   - Across all `11` EJS files (`6` views + `5` partials), dynamic values are output through `25` escaped `<%= ... %>` expressions (`<%- ... %>` appears solely in `19` static `include(...)` calls).
   - Client scripts use DOM `textContent` (not `innerHTML`) in `public/js/assistant.js`, or `escapeHtml()` + `safeExternalUrl()` (`http:`/`https:` only) in `public/js/app.js` (`window.ssrResourceCards`) and `public/js/manage.js`.
4. **SQL Injection Protection:**
   - All PostgreSQL queries in `models/resourceModel.js` and `models/assessmentJobModel.js` bind user-supplied values via positional placeholders (`$1, $2, ...`). Template interpolations inside `models/resourceModel.js` are restricted to server-generated `$N` parameter indices/conditions in `WHERE` clauses, the constant `'unassessed'` mode condition in `findAssessmentIds()`, and fixed server-side `ORDER BY` allowlists (`switch (filters.sort)` and `sortColumns`, defaulting to `id ASC`).
5. **Authentication, Session & CSRF Controls:**
   - Fail-closed admin config (`ADMIN_USERNAME` + `ADMIN_PASSWORD_HASH` via `bcryptjs`), rate-limited `POST /admin/login` (`10` attempts / `15` min), `express-session` (`httpOnly: true`, `sameSite: 'lax'`, `secure` in production, `session.regenerate()` on login), and `crypto.timingSafeEqual()` CSRF checks (`middlewares/csrf.js`).
6. **HTTP Security Headers & Known CSP Limitation:**
   - `app.disable('x-powered-by')` plus `middlewares/securityHeaders.js` emitting `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, and `Content-Security-Policy`:
     ```text
     default-src 'self'; script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; font-src 'self' https://cdn.jsdelivr.net data:; img-src 'self' data: https:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'
     ```
   - **CSP Trade-off Note:** This is a **baseline** CSP rather than a strict nonce/hash policy because `script-src` and `style-src` currently permit `'unsafe-inline'` for the inline `window.ssrFetch` CSRF helper in `views/partials/layoutEnd.ejs` and inline `style="..."` attributes in `views/manage.ejs`. Primary XSS protection therefore relies on input validation, EJS `<%= %>` escaping, `escapeHtml()`, `safeExternalUrl()`, and `message.textContent`.

---

## Database Schema

Database Name: `student_resource_recommender` — defined in [`database/schema.sql`](./database/schema.sql) (incremental migrations in `database/migrations/`):

### 1. `resources` Table
| Column | PostgreSQL Type | Constraint / Default | Description |
|---|---|---|---|
| `id` | `SERIAL` | `PRIMARY KEY` | Unique resource identifier |
| `title` | `VARCHAR(255)` | `NOT NULL` | Resource title |
| `subject` | `VARCHAR(100)` | `NOT NULL` | Subject category (indexed: `idx_resources_subject`) |
| `keyword` | `VARCHAR(255)` | `NOT NULL` | Comma-separated keywords |
| `difficulty` | `VARCHAR(30)` | `NOT NULL` | `Beginner`, `Intermediate`, `Advanced`, or `Unknown` (indexed: `idx_resources_difficulty`) |
| `resource_type` | `VARCHAR(50)` | `NOT NULL` | e.g., `Video Tutorial`, `Article / Guide`, `Interactive Lab`, `Course`, `Documentation`, `Book`, `Other` |
| `description` | `TEXT` | Nullable | Resource summary |
| `url` | `TEXT` | `NOT NULL` | HTTP/HTTPS resource URL |
| `topics` | `TEXT[]` | `NOT NULL DEFAULT ARRAY[]::TEXT[]` | Approved topic tags |
| `prerequisites` | `TEXT[]` | `NOT NULL DEFAULT ARRAY[]::TEXT[]` | Approved prerequisites |
| `difficulty_reason` | `TEXT` | Nullable | Justification for assigned difficulty |
| `analysis_confidence` | `NUMERIC(3,2)` | `CHECK (0..1)` | AI analysis confidence score |
| `analysis_status` | `VARCHAR(20)` | `NOT NULL DEFAULT 'none' CHECK ('none', 'approved')` | Controls whether AI metadata is active in discovery/chat |
| `analysis_timestamp` | `TIMESTAMP` | Nullable | Timestamp of approved analysis |
| `assessment_version` | `INTEGER` | `NOT NULL DEFAULT 0` | Optimistic lock version incremented on edits |
| `analysis_description`, `analysis_subject`, `analysis_keyword`, `analysis_difficulty`, `analysis_resource_type` | `TEXT` / `VARCHAR` | Nullable | Stored approved AI metadata fields |
| `created_at` | `TIMESTAMP` | `DEFAULT CURRENT_TIMESTAMP` | Creation timestamp |

### 2. `resource_assessment_jobs` & `assessment_queue_control`
- **`resource_assessment_jobs`:** Tracks persistent assessment jobs (`id`, `resource_id` FK `ON DELETE CASCADE`, `assessment_type`, `resource_version`, `status` `CHECK ('pending', 'processing', 'completed', 'failed', 'cancelled')`, `attempt_count`, `max_attempts`, `created_at`, `started_at`, `completed_at`, `next_attempt_at`, `last_error`, `locked_by`, `lock_expires_at`, `requested_by`, `cancellation_requested`), with partial unique index `idx_assessment_jobs_active_resource` preventing duplicate active jobs per resource.
- **`assessment_queue_control`:** Singleton row (`id = 1`) persisting `paused` (`BOOLEAN`), `stop_reason` (`NULL | 'manual' | 'rate_limit'`), and `updated_at`.
- **Migrations (`database/migrations/`):** `001_add_resource_analysis_metadata.sql` → `002_add_assessment_queue.sql` → `003_add_assessment_cancellation.sql` → `004_add_queue_stop_reason.sql`.

---

## Web & REST API Reference

### Web & Authentication Routes (`routes/webRoutes.js`, `routes/authRoutes.js`)

| Method | Path | Access | Description |
|---|---|---|---|
| `GET` | `/` | Public | Unified AI Search landing page (`home.ejs`) with 12-item newest preview |
| `GET` | `/find-resources` | Public | Redirects (`302`) to `/` preserving query parameters |
| `GET` | `/resources`, `/catalogue` | Public | Server-paginated **Browse All Resources** catalogue (`resources.ejs`) |
| `GET` | `/assistant` | Public | Dedicated **AI Assistant** page (`assistant.ejs`) |
| `GET` | `/history` | Public | Local `localStorage` search history page (`history.ejs`) |
| `GET` | `/manage`, `/manage-resources` | Admin | Protected resource & AI assessment management dashboard (`manage.ejs`) |
| `GET` | `/admin/login` | Public | Administrator login form (`adminLogin.ejs`) |
| `POST` | `/admin/login` | Rate-limited + CSRF | Authenticates admin credentials and regenerates session |
| `POST` | `/admin/logout` | Session + CSRF | Destroys admin session and redirects to `/admin/login` |

### REST API Endpoints (`routes/apiRoutes.js`, `routes/chatRoutes.js`)

| Method | Endpoint | Auth / Protection | Description | Status Codes |
|---|---|---|---|---|
| `GET` | `/api/status` | Public | Service health & PostgreSQL connectivity probe | `200` |
| `GET` | `/api/resources` | Public | List resources, or server-paginated result when `page` or `limit` is provided | `200` |
| `GET` | `/api/produk` | Public | Backward-compatible alias for `GET /api/resources` | `200` |
| `GET` | `/api/resources/:id` | Public | Retrieve single resource (`parsePositiveResourceId`) | `200`, `400`, `404` |
| `POST` | `/api/recommendations` | Public | AI Search (`{ query }`) via `discoverResources()`, or history scoring (`{ history }`) | `200`, `400` |
| `POST` | `/api/chat` | Public (`validateChatMessage`) | Restricted SSR assistant chat (`{ message, history }`) returning `{ success, reply, recommendedResources, resources }` | `200`, `400`, `500`, `502`, `504` |
| `GET` | `/api/resources/stats` | Admin | Aggregate PostgreSQL catalogue statistics | `200`, `401` |
| `GET` | `/api/resources/export` | Admin | Download two-sheet `.xlsx` backup workbook | `200`, `400`, `401` |
| `POST` | `/api/resources` | Admin + CSRF | Create resource (optionally persisting `analysis: { status: 'approved', metadata }`) | `201`, `400`, `401`, `403` |
| `PUT` | `/api/resources/:id` | Admin + CSRF | Update resource (and optional approved AI metadata) | `200`, `400`, `401`, `403`, `404` |
| `DELETE` | `/api/resources/:id` | Admin + CSRF | Delete a single resource | `200`, `400`, `401`, `403`, `404` |
| `POST` | `/api/resources/analyze` | Admin + CSRF | Analyze one resource with Gemini without saving | `200`, `400`, `401`, `403`, `502` |
| `POST` | `/api/resources/import/preview` | Admin + CSRF | Parse & validate uploaded CSV/XLSX (`file` multipart field) without DB writes | `200`, `400`, `401`, `403` |
| `POST` | `/api/resources/import/confirm` | Admin + CSRF | Transactional insert of non-duplicate CSV/XLSX or backup rows (`confirmed=true`) | `200`, `400`, `401`, `403` |
| `POST` | `/api/resources/selection/count` | Admin + CSRF | Count matching resources for filtered bulk selection | `200`, `400`, `401`, `403` |
| `POST` | `/api/resources/bulk-delete` | Admin + CSRF | Permanently delete selected resources (`confirmed: true`) | `200`, `400`, `401`, `403` |
| `GET` | `/api/assessments/dashboard` | Admin | Live queue stats, active workers, and recent jobs (`Cache-Control: no-store`) | `200`, `401` |
| `POST` | `/api/assessments/queue` | Admin + CSRF | Enqueue `'all'`, `'unassessed'`, or `'selected'` resources (`confirmed: true`) | `202`, `400`, `401`, `403` |
| `POST` | `/api/assessments/jobs/:jobId/retry` | Admin + CSRF | Re-queue a failed assessment job | `200`, `400`, `401`, `403`, `404` |
| `POST` | `/api/assessments/jobs/cancel` | Admin + CSRF | Cancel specific assessment job IDs | `200`, `400`, `401`, `403` |
| `POST` | `/api/assessments/jobs/cancel-all` | Admin + CSRF | Pause queue, cancel pending jobs, and flag active jobs (`confirmed: true`) | `200`, `400`, `401`, `403` |

---

## Setup and Running

### 1. Requirements
- **Node.js** `18+` and **npm**
- **PostgreSQL** `14+` running on port `5432`

### 2. Install Dependencies
```bash
npm install
```

### 3. Environment Variables
Create `.env` in the project root (starting from [`.env.example`](./.env.example)):

| Variable | Required | Default | Description |
|---|---|---|---|
| `PORT` | No | `3000` | HTTP server port |
| `NODE_ENV` | No | `development` | Enables `secure` session cookie flag when set to `production` |
| `DB_HOST` | Yes | `localhost` | PostgreSQL hostname |
| `DB_PORT` | No | `5432` | PostgreSQL port |
| `DB_USER` | Yes | `postgres` | PostgreSQL username |
| `DB_PASSWORD` | Yes | `postgres` | PostgreSQL password |
| `DB_NAME` | Yes | `student_resource_recommender` | PostgreSQL database name in [`.env.example`](./.env.example); `config/db.js` checks `DB_NAME \|\| DB_DATABASE \|\| DB_DATEBASE` (legacy typo fallback) |
| `GEMINI_API_KEY` | For AI features | — | Google Gemini API key from [Google AI Studio](https://aistudio.google.com/apikey) |
| `GEMINI_MODEL` | No | `gemini-3.5-flash-lite` | Gemini model identifier |
| `ADMIN_USERNAME` | For `/manage` | — | Administrator login username |
| `ADMIN_PASSWORD_HASH` | For `/manage` | — | `bcryptjs` password hash for administrator login |
| `SESSION_SECRET` | Recommended | Random 32-byte hex per process | Secret used by `express-session` |
| `ASSESSMENT_CONCURRENCY` | No | `3` | Concurrent assessment worker slots (hard cap `3`) |
| `ASSESSMENT_WORKER_POLL_MS` | No | `1000` | Worker poll interval in ms (minimum `250`) |
| `ASSESSMENT_LOCK_TIMEOUT_MS` | No | `300000` | Lease expiration window for abandoned processing jobs |

Generate a `bcryptjs` admin password hash locally without storing plaintext passwords:
```bash
node -e "console.log(require('bcryptjs').hashSync('YOUR_ADMIN_PASSWORD', 12))"
```

### 4. Initialize Database & Start Server
```bash
# Destructive local schema reset + 10-row seed (for existing DBs, apply database/migrations/ instead)
npm run db:init

# Development (nodemon) or Production
npm run dev
npm start
```
The local development server listens at `http://localhost:3000`.

---

## Testing, Code Coverage & Offline Evaluation

### Vitest Unit, Integration, Security & Coverage Suites (`tests/`)
All `tests/` suites run via [`vitest.config.js`](./vitest.config.js) with [`tests/setup/test-setup.js`](./tests/setup/test-setup.js), which mocks `@google/genai` in Node's `require.cache` and guards `db.pool.query` / `db.pool.connect` with Vitest spies so neither live PostgreSQL data nor Gemini quota is touched:

```bash
npm run test:unit          # Vitest unit tests (tests/unit/)
npm run test:integration   # Vitest + Supertest integration & security tests (tests/integration/)
npm run test:all           # Complete Vitest suite (unit + integration)
npm run test:coverage      # Full Vitest suite + V8 coverage report (npx vitest run --coverage)
```

- **Historical Baseline vs. Latest Audited Results:**
  - **Week 11 Baseline ([`tugas/week11-tugas.md`](./tugas/week11-tugas.md)):** `14 test files passed`, **`83 passed`** (`65` unit + `18` integration), V8 coverage `82.87%` statements / `74.82%` branches / `89.85%` functions / `84.17%` lines.
  - **Latest Week 12 Audited Run (`npx vitest run --coverage`):**
    - **Suites Passed:** `15 passed (15)` (`10` unit test files = `65` tests; `5` integration test files = `32` integration tests total, including `14` additional security tests in `tests/integration/week12Security.test.js`).
    - **Total Tests Passed:** **`97 passed (97)`** (`0 failed`).
    - **V8 Server-Side Code Coverage (`app.js`, `config/`, `controllers/`, `middlewares/`, `models/`, `routes/`, `services/`, `utils/`):**
      - **Statements:** `83.39%` (`1838 / 2204`)
      - **Branches:** `75.66%` (`1452 / 1919`)
      - **Functions:** `89.91%` (`303 / 337`)
      - **Lines:** `84.71%` (`1757 / 2074`)
    - *Note:* Week 12 security integration tests verify real Express routing, middleware headers, EJS rendering, payload validation, and SQL parameterization against mocked `db.pool` and mocked `@google/genai` responses—not live database penetration testing.

### Legacy Standalone Node Verification & Evaluation Scripts (`tests/legacy/`, `evaluation/`)
```bash
npm run evaluate:resource-discovery  # Offline 13-query discovery benchmark runner
npm test                             # PostgreSQL CRUD & route verification (tests/legacy/verify.js)
npm run test:resource-integration    # Resource CRUD, discovery & transaction checks against local PostgreSQL
npm run test:gemini:integration      # Live Google Gemini API connectivity check (consumes quota)
```
There are `23` standalone test files under `tests/legacy/`: `22` mapped to `npm run test*` scripts in `package.json` (`test:gemini`, `test:context`, `test:chat`, `test:resource-*`, `test:auth`, `test:assessment-*`), plus `tests/legacy/uiNavigationPagination.test.js` invoked directly via `node`.

---

## Documentation, Assignment Reports & UML Index

| Deliverable | Document Link | Evidence & Coverage |
|---|---|---|
| **Week 11 — Testing & Coverage Report** | [`tugas/week11-tugas.md`](./tugas/week11-tugas.md) | Unit tests (`65`), integration tests (`18`), and V8 coverage report screenshots ([`unit-testing.png`](./tugas/screenshots/unit-testing.png), [`integration-testing.png`](./tugas/screenshots/integration-testing.png), [`code-coverage.png`](./tugas/screenshots/code-coverage.png)) |
| **Week 12 — Application Security Report** | [`tugas/week12-tugas.md`](./tugas/week12-tugas.md) | Input validation, sanitization, HTML escaping, SQL injection & XSS/CSP testing with screenshots ([`week12-input-validation.png`](./tugas/screenshots/week12-input-validation.png), [`week12-input-sanitization.png`](./tugas/screenshots/week12-input-sanitization.png), [`week12-html-escaping.png`](./tugas/screenshots/week12-html-escaping.png), [`week12-sql-injection.png`](./tugas/screenshots/week12-sql-injection.png), [`week12-xss.png`](./tugas/screenshots/week12-xss.png)) |
| **Behavioral UML Diagrams** | [`uml/behavior/diagram-behavior.md`](./uml/behavior/diagram-behavior.md) | Use Case, 4 Activity, 3 Sequence, and 1 Assessment State Machine Mermaid diagram (`9` diagrams) |
| **Structural UML Diagrams** | [`uml/structural/diagram-structural.md`](./uml/structural/diagram-structural.md) | Class/Module, Component, Package, and Deployment Mermaid diagrams (`4` diagrams) |
| **Resource Discovery Benchmark** | [`evaluation/RESOURCE_DISCOVERY_EVALUATION.md`](./evaluation/RESOURCE_DISCOVERY_EVALUATION.md) | 13-query offline ranking evaluation methodology & metrics |

---

## Project Structure

```text
app.js                                     Express 5 entry point, security headers, sessions, routes & startup hook
package.json                               Dependencies and test/evaluation/run scripts
vitest.config.js                           Vitest runner and V8 coverage configuration
.env.example                               Environment variable template

config/
  db.js                                    PostgreSQL pg.Pool connection manager
  gemini.js                                Google Gemini SDK client config (GEMINI_MODEL)

controllers/
  apiController.js                         Resource CRUD, strict validation/ID parsing, export/import & recommendations
  assessmentController.js                  Admin assessment queue, dashboard, retry & cancellation endpoints
  authController.js                        Admin login/logout controller with bcrypt & session regeneration
  chatController.js                        POST /api/chat orchestration & cleanReplyForCardPresentation
  webController.js                         EJS page rendering controllers (home, resources, assistant, history, manage)

routes/
  apiRoutes.js                             /api/* resource, backup, recommendation & assessment endpoints
  authRoutes.js                            /admin/login & /admin/logout with loginLimiter & CSRF
  chatRoutes.js                            /api/chat endpoint with validateChatMessage
  webRoutes.js                             Public & admin web routes plus /find-resources -> / redirect

middlewares/
  auth.js                                  requireAdmin session guard & env configuration check
  chatValidation.js                        Message & bounded 10-turn history validation
  csrf.js                                  Session-bound timingSafeEqual CSRF verification
  errorHandler.js                          Centralized HTML/JSON error handler
  requestLogger.js                         Timestamped HTTP request logger
  securityHeaders.js                       Baseline CSP, X-Content-Type-Options, X-Frame-Options & Referrer-Policy

models/
  assessmentJobModel.js                    PostgreSQL job queue state machine, SKIP LOCKED claim & HTTP 429 fail-stop
  resourceModel.js                         Parameterized PostgreSQL queries ($1..$N), allowlisted sorting & duplicate checks

services/
  assessmentWorker.service.js              Bounded-concurrency background worker with pauseOnStartup
  gemini.service.js                        Reusable Gemini generator with timeout & error classification
  queryUnderstanding.service.js            Query intent parser with deterministic local fallback
  resourceAnalysis.service.js              Single-resource Gemini metadata analyzer & schema validator
  resourceDiscovery.service.js             PostgreSQL-grounded ranking engine using approved AI metadata
  resourceImport.service.js                CSV/XLSX importer, duplicate checker & two-sheet XLSX backup exporter
  ssrContext.service.js                    Context retrieval, Unicode sanitization & DB untrusted-data framing
  ssrGuardrails.service.js                 Prompt-injection detection & strict SSR-only intent classifier

database/
  schema.sql                               Complete PostgreSQL schema (resources, queue jobs, queue control)
  seed.sql                                 Initial 10 sample learning resources
  initDb.js                                Destructive local schema + seed script (npm run db:init)
  migrations/
    001_add_resource_analysis_metadata.sql AI metadata columns on resources
    002_add_assessment_queue.sql           Assessment job queue and control tables
    003_add_assessment_cancellation.sql    Cancellation status & cooperative stop flag
    004_add_queue_stop_reason.sql          Persisted queue pause stop_reason column

evaluation/
  RESOURCE_DISCOVERY_EVALUATION.md         Discovery benchmark documentation
  resourceDiscovery.dataset.json           13 labelled benchmark search queries
  resourceDiscovery.fixtures.json          10 controlled catalogue fixtures
  runResourceDiscoveryEvaluation.js        Offline evaluation metrics runner

scripts/
  importResourcesCsv.js                    CLI CSV batch importer utility

utils/
  queryUnderstandingSystemInstruction.js   System prompt for AI Search query intent parsing
  recommendationService.js                 Search-history overlap & recency fallback scorer
  resourceAnalysisSystemInstruction.js     System prompt & injection fence for metadata extraction
  ssrSystemInstruction.js                  Strict SSR-domain system prompt for conversational AI assistant

views/
  home.ejs                                 Unified AI Search landing page & 12-item preview
  resources.ejs                            Server-paginated Browse All Resources catalogue
  assistant.ejs                            Dedicated conversational AI Study Assistant view
  history.ejs                              Local search history page
  manage.ejs                               Protected admin CRUD, backup/import, bulk & AI assessment console
  adminLogin.ejs                           Administrator sign-in form
  partials/
    layoutStart.ejs                        HTML head, CSRF meta tag, Bootstrap & sidebar shell open
    sidebar.ejs                            Student nav links & bottom-left Administrator footer
    chatbot.ejs                            Floating AI assistant widget drawer
    footer.ejs                             Footer partial
    layoutEnd.ejs                          Bootstrap JS bundle, inline window.ssrFetch & page script slot

public/
  css/style.css                            Application styles & admin footer styling
  images/postman-api-response.png          Early API verification screenshot
  js/
    app.js                                 Shared window.ssrResourceCards, escapeHtml & floating chat toggle
    home.js                                Unified AI Search controller & 12-item preview loader
    resources.js                           Server-side paginated catalogue filters & URL state sync
    assistant.js                           Session-only AI assistant UI using textContent & isSafeResourceUrl
    history.js                             LocalStorage search history table controller
    manage.js                              Admin CRUD, XLSX export, import preview/confirm, safeExternalUrl & polling

tests/
  setup/
    test-setup.js                          Isolated env, cached @google/genai mock & pg.Pool safety spy
    helpers.js                             loginAsAdmin & CSRF helper
  fixtures/resources.fixture.js            Sample catalogue test fixtures
  unit/
    controllers/                           controllersUnit.test.js, middlewaresAndValidation.test.js
    services/                              assessmentWorkerAndModels, gemini.service, queryUnderstanding,
                                           resourceAnalysis, resourceDiscovery, resourceImport, ssrContextAndGuardrails
    utils/recommendationService.test.js    History recommendation fallback scorer tests
  legacy/                                  23 legacy standalone verification scripts (22 npm scripts + UI pagination test)
  integration/
    auth.test.js                           Admin session auth, rate limit & CSRF integration tests
    chat.test.js                           POST /api/chat validation, guardrails & error status tests
    resourceManagement.test.js             Admin CRUD, XLSX export/import, bulk delete & assessment queue tests
    resources.test.js                      Public status, paginated catalogue, recommendations & discovery tests
    week12Security.test.js                 Week 12 validation, sanitization, HTML escaping, SQLi, XSS & CSP tests

tugas/
  week11-tugas.md                          Week 11 Testing & Code Coverage report
  week12-tugas.md                          Week 12 Application Security Testing & Protections report
  screenshots/                             Week 11 (unit-testing, integration-testing, code-coverage.png)
                                           & Week 12 (week12-*.png) verification screenshots

uml/
  behavior/diagram-behavior.md             9 Behavioral UML Mermaid diagrams (Use Case, Activity, Sequence, State)
  structural/diagram-structural.md         4 Structural UML Mermaid diagrams (Class/Module, Component, Package, Deployment)
```
