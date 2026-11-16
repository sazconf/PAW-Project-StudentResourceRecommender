# Smart Student Resource Recommender (SSR)

A web application built with **Node.js, Express, EJS, PostgreSQL, and Google Gemini** designed to help university students discover, search, and explore learning resources through natural-language AI Search, server-paginated catalogue browsing, a conversational AI Study Assistant, and an administrator-controlled resource management and AI assessment system.

---

## Weekly Implementation Breakdown

This project was developed incrementally across **Week 7**, **Week 8**, **Week 9**, and subsequent resource management phases (**Phase 6B** and **Phase 6C**):

### Week 7 — Express MVC Foundation & Frontend Discovery

The goal of Week 7 was to establish the application architecture, server-rendered views, routing, and core user interface:

- **Express MVC Architecture:** Configured the Express server in `app.js` with organized separation of concerns (`controllers/`, `routes/`, `views/`, `middlewares/`, `public/`).
- **Server-Side Templating (EJS):** Structured modular view partials (`layoutStart`, `layoutEnd`, `sidebar`, `footer`, `chatbot`) with Bootstrap 5 and custom CSS (`public/css/style.css`).
- **Search History (`/history`):** Client-side search activity history stored in browser `localStorage` (`ssr-search-history`), supporting search re-execution and single-item or bulk deletion (`views/history.ejs`, `public/js/history.js`).
- **Recommendation Scoring Utility (`utils/recommendationService.js`):** Tokenization, query-overlap scoring, and recency-weighted fallback recommendation scoring.
- **Floating Study Assistant Widget (`views/partials/chatbot.ejs` & `public/js/app.js`):** Persistent widget drawer integrated with the SSR chat backend and shared recommendation card renderer (`window.SSRRecommendationCards`).
- **Custom Middleware:**
  - `middlewares/requestLogger.js`: Logs incoming HTTP requests with timestamp, method, path, status code, and latency.
  - `middlewares/errorHandler.js`: Centralized error handler returning HTML error views for web routes and JSON error payloads for `/api/*` routes.
- **Health Check API (`GET /api/status`):** Service and PostgreSQL health probe (`GET /api/produk` preserved as a backward-compatible resource list alias).

---

### Week 8 — PostgreSQL Database Integration & Full CRUD

The goal of Week 8 was to transition from static mock data to a persistent **PostgreSQL** relational database with REST API endpoints and CRUD management:

- **PostgreSQL Connection Management (`config/db.js`):**
  - Configured `pg.Pool` (max 20 connections) using `dotenv` environment variables (`DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`, with fallback support for `DB_DATABASE`).
  - Implemented `testConnection()` for database health verification.
- **Database Schema & Seeding (`database/`):**
  - `database/schema.sql`: Defines `resources`, `resource_assessment_jobs`, and `assessment_queue_control`, plus constraints and indexes.
  - `database/seed.sql`: Populates 10 initial learning resources across academic subjects and difficulty levels.
  - `database/initDb.js`: Initialization script run via `npm run db:init` (for destructive reset/seeding on local setup) alongside incremental SQL migrations in `database/migrations/`.
- **Resource Model Layer (`models/resourceModel.js`):**
  - Parameterized SQL queries (`$1, $2, ...`) preventing SQL injection across CRUD, server-side pagination (`findPage`), statistics (`getStats`), duplicate lookup (`findIdentityMatches`), and bulk deletion (`deleteMany`).
- **REST API Endpoints (`routes/apiRoutes.js` & `controllers/apiController.js`):**
  - Public read/discovery routes (`GET /api/status`, `GET /api/resources` with paginated and unpaginated modes, `GET /api/resources/:id`, `POST /api/recommendations`) and administrator-protected write/export/import routes.
- **Verification Test Suite (`test/verify.js`):**
  - Integration checks for database connectivity, CRUD operations, validation errors, and page rendering (`npm test`).

---

### Week 9 — Google Gemini AI, Conversational Assistant, Resource Discovery & UI Optimization

Week 9 expanded SSR into an AI-assisted discovery and study platform across four collaborative tracks plus follow-up enhancements:

#### Member 1 — Google Gemini SDK & Reusable AI Service
- **Gemini Configuration (`config/gemini.js`):**
  - Initializes the official `@google/genai` SDK client using `GEMINI_API_KEY`.
  - Validates configuration at call time with descriptive setup guidance and configures `GEMINI_MODEL` (defaulting to `gemini-3.5-flash-lite`).
- **Reusable Gemini Service (`services/gemini.service.js`):**
  - Exports `generateGeminiResponse({ message, systemInstruction, context, history })`.
  - Keeps `systemInstruction` separated from user prompts and supports normalized multi-turn conversation history (`user` / `model` turns, bounded to the last 10 turns).
  - Classifies upstream failures into structured error types: `CONFIGURATION_ERROR`, `AUTHENTICATION_ERROR`, `RATE_LIMIT_ERROR`, `NETWORK_ERROR`, `MODEL_ERROR`, `EMPTY_RESPONSE`, and `API_ERROR`.
- **Tests (`test/gemini.test.js`, `test/gemini.integration.js`):** 11 mocked unit tests (no network/API quota required) plus a manual live-API integration test script.

#### Member 2 — SSR Context Engineering & AI Guardrails
- **System Instruction (`config/ssrSystemInstruction.js`):** Defines assistant tone, general educational assistance rules, strict grounding against inventing catalogue titles/URLs, security boundaries, and instructions to leave clickable recommendation cards to the UI rather than printing raw URLs in prose.
- **Guardrails & Intent Classification (`services/ssrGuardrails.service.js`):**
  - Classifies casual greetings and conversational prompts directly (skipping unnecessary database queries and Gemini calls for simple greetings).
  - Allows general educational/technical questions and learning roadmaps even when the SSR catalogue has no exact matches.
  - Detects and rejects prompt-injection attempts across both the current message and conversation history.
- **Context Retrieval (`services/ssrContext.service.js`):**
  - Queries PostgreSQL via `ResourceModel` when topic lookup is appropriate (skipping DB lookup for term-less conversational turns).
  - Wraps database fields inside an untrusted-data boundary, neutralizing delimiter breakouts and invisible Unicode/override text.
  - Only includes approved AI metadata (`analysis_status = 'approved'`) in retrieval/context and returns structured `recommendedResources` bounded to at most 5 matches and 3,500 context characters.
- **Unit Tests (`test/context.test.js`):** 79 mocked tests covering intent classification, prompt-injection blocking, untrusted-data sanitization, DB error handling, and `recommendedResources` grounding.

#### Member 3 — Backend Gemini Chat API
- **Chat Route & Validation (`routes/chatRoutes.js`, `middlewares/chatValidation.js`):**
  - Exposes `POST /api/chat` protected by `validateChatMessage`.
  - Enforces non-empty string `message` (max `2,000` characters) and optional `history` array (max `10` turns, roles restricted to `'user'` or `'assistant'`, each turn non-empty and max `2,000` characters).
  - Ignores any client-supplied `systemInstruction` or `context`.
- **Chat Controller (`controllers/chatController.js`):**
  - Orchestrates guardrails, context retrieval, system instructions, and `generateGeminiResponse`.
  - Returns structured `recommendedResources` (alongside backward-compatible `resources`) driven by PostgreSQL retrieval, and applies `cleanReplyForCardPresentation()` to strip duplicate inline Markdown resource links/URL lines outside code blocks while keeping natural-language prose and fenced code intact.
- **Tests (`test/chat.test.js`):** 84 mocked HTTP tests verifying request validation, history bounds, card extraction, prose cleanup, error handling, and conversational paths.

#### Member 4 — AI Study Assistant Frontend
- **Dedicated Assistant View (`views/assistant.ejs`, `public/js/assistant.js`) & Widget (`views/partials/chatbot.ejs`, `public/js/app.js`):**
  - Interactive conversational UI at `GET /assistant` and floating drawer across pages.
  - Maintains session-only multi-turn conversation history in browser memory (resetting cleanly on page refresh, capped at 10 recent turns).
  - Renders structured backend `recommendedResources` as clickable resource cards separately from assistant prose via shared UI rendering helpers (`window.SSRRecommendationCards` in `public/js/app.js`).

#### AI-Powered Resource Analysis & Discovery Engine
- **Query Understanding (`services/queryUnderstanding.service.js`, `config/queryUnderstandingSystemInstruction.js`):** Interprets natural-language student search queries into structured topics, keywords, and target difficulty using Gemini, with deterministic local keyword/difficulty fallback if Gemini is unavailable.
- **Resource Analysis (`services/resourceAnalysis.service.js`, `config/resourceAnalysisSystemInstruction.js`):** Generates structured AI metadata (`description`, `subject`, `topics`, `keywords`, `difficulty`, `prerequisites`, `resource_type`, `difficulty_reason`, `confidence`) via `POST /api/resources/analyze` without auto-approving or mutating the database.
- **Resource Discovery (`services/resourceDiscovery.service.js`):** Ranks live PostgreSQL resources using subject, keyword, description, approved `topics`/`prerequisites` metadata, and target difficulty while excluding unapproved metadata and rejecting generic false-positive overlaps.
- **Evaluation Benchmark (`evaluation/`):** 13 labelled queries over 10 seed fixtures (`npm run evaluate:resource-discovery`, documented in `evaluation/RESOURCE_DISCOVERY_EVALUATION.md`), verified by `test/resourceEvaluation.test.js` and `test/resourceDiscovery.test.js`.

#### Unified AI Search Landing Page, Server-Paginated Catalogue & Sidebar Separation
- **Unified Student Landing Page (`GET /`, `views/home.ejs`, `public/js/home.js`):**
  - Replaces the old duplicate home dashboard with one unified resource discovery page centered on **AI Search** (`POST /api/recommendations`).
  - Displays a bounded **12-item preview** fetched via `GET /api/resources?page=1&limit=12&sort=newest` plus a **Browse All Resources** CTA linking to `/resources`.
  - Legacy `GET /find-resources` redirects (`302`) to `/` while preserving query parameters.
- **Browse All Resources (`GET /resources` and `/catalogue`, `views/resources.ejs`, `public/js/resources.js`):**
  - Dedicated catalogue browser powered by **server-side pagination** (`GET /api/resources?page=...&limit=12`, clamped gracefully to valid page bounds).
  - Supports search keyword, subject, difficulty, resource type, AI status, and sort filters, plus browser URL state preservation (`?page=...` via `history.pushState`/`popstate`).
- **Navigation Layout (`views/partials/sidebar.ejs`):**
  - Main student navigation links: **Find Resources** (`/`), **AI Assistant** (`/assistant`), and **Search History** (`/history`).
  - Bottom-left **Administration** footer pins **Manage Resources** (`/manage`, with `/manage-resources` alias) and, when signed in, displays the active admin user and CSRF-protected **Sign out** form (`POST /admin/logout`).
- **UI & Pagination Tests (`test/uiNavigationPagination.test.js`):** 30 tests covering route consolidation, admin auth guard, server-side pagination bounds/clamping, AI Search card rendering, and DOM pagination behavior.

---

## Phase 6B — CSV/XLSX Import, Full XLSX Backup/Restore & Bulk Actions

The `/manage` interface (`views/manage.ejs`, `public/js/manage.js`) supports administrator-only catalogue import, backup export, and bulk deletion (`services/resourceImport.service.js`, `controllers/apiController.js`):

- **XLSX Catalogue Export (`GET /api/resources/export`):**
  - Exports all PostgreSQL resources into a downloadable `.xlsx` backup workbook containing two worksheets: `Resources` and `BackupMetadata` (`format: ssr-resource-catalogue-backup`, `version: 1.0`).
  - Preserves both core resource columns and approved AI assessment metadata (`topics`, `prerequisites`, `analysis_status`, `analysis_description`, `analysis_subject`, `analysis_keyword`, `analysis_difficulty`, `analysis_resource_type`, `difficulty_reason`, `analysis_confidence`, `analysis_timestamp`).
- **Two-Step Import & Backup Restore (`POST /api/resources/import/preview` and `POST /api/resources/import/confirm`):**
  - Files are uploaded in memory (`multer.memoryStorage()`, never written to `public/`), previewed, validated, and checked against existing titles and normalized URLs.
  - **Ordinary CSV/XLSX uploads:** Limited to **5 MB** and **2,000 data rows**; imported rows always start with `analysis_status = 'none'`.
  - **SSR `.xlsx` backup files:** Automatically detected via the `BackupMetadata` sheet (or backup format metadata); supported up to **15 MB** and **10,000 data rows**. Rows with `analysis_status = 'approved'` that pass `validateAnalysisOutput()` restore their approved AI metadata directly; invalid or unapproved rows safely default to `analysis_status = 'none'`.
  - **Restore semantics:** Existing duplicate-skip behavior is preserved — rows whose normalized title or URL already exists in PostgreSQL are skipped without overwriting existing records. To restore an entire snapshot with all IDs/records cleanly, import into an empty destination database. Importing never calls Gemini.
- **Bulk Selection & Deletion (`POST /api/resources/selection/count`, `POST /api/resources/bulk-delete`):**
  - Supports filtered selection counts and explicitly confirmed (`confirmed: true`), parameterized SQL batch deletion in a transaction. There is no unconfirmed delete-all endpoint.

---

## Phase 6C — Admin Authentication, CSRF Protection & Persistent AI Assessment Queue

Administrator operations (`/manage`, writes, imports/exports, bulk deletion, and AI assessments) are protected by session authentication (`controllers/authController.js`, `middlewares/auth.js`), CSRF tokens (`middlewares/csrf.js`), and login rate limiting (`express-rate-limit`: 10 requests per 15 minutes on `POST /admin/login`).

- **Fail-Closed Admin Config:** Admin routes return HTTP `503` / fail closed until `ADMIN_USERNAME` and `ADMIN_PASSWORD_HASH` (generated with `bcryptjs`) are set. Never store plaintext passwords in source control.
- **Persistent Assessment Queue (`models/assessmentJobModel.js`, `services/assessmentWorker.service.js`, `controllers/assessmentController.js`):**
  - **Startup behavior:** When `app.js` starts directly (`require.main === module`), `startAssessmentWorker()` recovers abandoned processing locks and **pauses the queue on startup** (`pauseOnStartup()`). Neither startup nor CRUD/import/recommendation requests trigger Gemini assessment calls.
  - **Explicit admin execution:** Background polling (`activateAssessmentWorker()`) runs only after an administrator explicitly queues jobs via `POST /api/assessments/queue` (`mode`: `'all'`, `'unassessed'`, or `'selected'`, with `confirmed: true`). Concurrency is bounded by `ASSESSMENT_CONCURRENCY` (capped at a hard maximum of **3** active Gemini requests).
  - **Global HTTP 429 Fail-Stop:** If any queued job receives a Gemini HTTP `429` (`RATE_LIMIT_ERROR`), `failStopRateLimit()` immediately pauses the queue with `stop_reason = 'rate_limit'`, cancels pending and other active processing jobs, and stops polling until an administrator explicitly starts assessments again. Non-429 retryable errors use exponential backoff (`retryDelayMs`).
  - **Dashboard & Cancellation:** Administrators monitor live counts (`pending`, `processing`, `completed`, `failed`, `cancelled`, and `stop_reason`) via `GET /api/assessments/dashboard` (`Cache-Control: no-store`), retry individual failed jobs (`POST /api/assessments/jobs/:jobId/retry`), cancel specific jobs (`POST /api/assessments/jobs/cancel`), or stop the entire queue (`POST /api/assessments/jobs/cancel-all` with `confirmed: true`).

---

## Database Schema

Database Name: `student_resource_recommender`  
Defined in `database/schema.sql` (with incremental alter scripts in `database/migrations/`):

### 1. `resources` Table

| Column | PostgreSQL Type | Constraint / Default | Description |
|---|---|---|---|
| `id` | `SERIAL` | `PRIMARY KEY` | Unique resource identifier |
| `title` | `VARCHAR(255)` | `NOT NULL` | Resource title |
| `subject` | `VARCHAR(100)` | `NOT NULL` | Academic subject category (indexed: `idx_resources_subject`) |
| `keyword` | `VARCHAR(255)` | `NOT NULL` | Comma-separated search keywords |
| `difficulty` | `VARCHAR(30)` | `NOT NULL` | `Beginner`, `Intermediate`, `Advanced`, or `Unknown` (indexed: `idx_resources_difficulty`) |
| `resource_type` | `VARCHAR(50)` | `NOT NULL` | e.g., `Video Tutorial`, `Article / Guide`, `Interactive Lab`, `Course`, `Documentation` |
| `description` | `TEXT` | Nullable | Summary of the learning resource |
| `url` | `TEXT` | `NOT NULL` | Valid HTTP/HTTPS resource URL |
| `topics` | `TEXT[]` | `NOT NULL DEFAULT ARRAY[]::TEXT[]` | Approved structured topic tags |
| `prerequisites` | `TEXT[]` | `NOT NULL DEFAULT ARRAY[]::TEXT[]` | Approved structured prerequisites |
| `difficulty_reason` | `TEXT` | Nullable | Justification for assigned difficulty |
| `analysis_confidence` | `NUMERIC(3,2)` | `CHECK (0..1)` | Confidence score for AI analysis |
| `analysis_status` | `VARCHAR(20)` | `NOT NULL DEFAULT 'none' CHECK ('none', 'approved')` | Approval state controlling AI metadata use |
| `analysis_timestamp` | `TIMESTAMP` | Nullable | Timestamp of approved analysis |
| `assessment_version` | `INTEGER` | `NOT NULL DEFAULT 0` | Optimistic version incremented on resource edits |
| `analysis_description` | `TEXT` | Nullable | Approved AI-generated description |
| `analysis_subject` | `VARCHAR(100)` | Nullable | Approved AI-generated subject |
| `analysis_keyword` | `VARCHAR(255)` | Nullable | Approved AI-generated keywords |
| `analysis_difficulty` | `VARCHAR(30)` | Nullable | Approved AI-generated difficulty |
| `analysis_resource_type` | `VARCHAR(50)` | Nullable | Approved AI-generated resource type |
| `created_at` | `TIMESTAMP` | `DEFAULT CURRENT_TIMESTAMP` | Creation timestamp |

### 2. `resource_assessment_jobs` Table
Tracks queued, active, completed, failed, and cancelled assessment jobs (`id`, `resource_id` FK `ON DELETE CASCADE`, `assessment_type`, `resource_version`, `status` in `pending | processing | completed | failed | cancelled`, `attempt_count`, `max_attempts`, `created_at`, `started_at`, `completed_at`, `next_attempt_at`, `last_error`, `locked_by`, `lock_expires_at`, `requested_by`, `cancellation_requested`), with a partial unique index `idx_assessment_jobs_active_resource` preventing duplicate active jobs per resource.

### 3. `assessment_queue_control` Table
Singleton control row (`id = 1`) persisting `paused` (`BOOLEAN`), `stop_reason` (`NULL | 'manual' | 'rate_limit'`), and `updated_at`.

### Migrations (`database/migrations/`)
For existing databases created prior to Week 9 / Phase 6C, apply in order:
1. `001_add_resource_analysis_metadata.sql`
2. `002_add_assessment_queue.sql`
3. `003_add_assessment_cancellation.sql`
4. `004_add_queue_stop_reason.sql`

---

## Web & REST API Reference

### Web & Authentication Routes (`routes/webRoutes.js`, `routes/authRoutes.js`)

| Method | Path | Access | Description |
|---|---|---|---|
| `GET` | `/` | Public | Unified AI Search landing page (`home.ejs`) with 12-item catalogue preview |
| `GET` | `/find-resources` | Public | Redirects (`302`) to `/` preserving query parameters |
| `GET` | `/resources`, `/catalogue` | Public | Server-paginated **Browse All Resources** page (`resources.ejs`) |
| `GET` | `/assistant` | Public | Dedicated **AI Assistant** page (`assistant.ejs`) |
| `GET` | `/history` | Public | Local search history page (`history.ejs`) |
| `GET` | `/manage`, `/manage-resources` | Admin | Protected resource & AI assessment management dashboard (`manage.ejs`) |
| `GET` | `/admin/login` | Public | Administrator login page (`adminLogin.ejs`) |
| `POST` | `/admin/login` | Public (Rate-limited + CSRF) | Authenticates admin credentials and regenerates session |
| `POST` | `/admin/logout` | Session + CSRF | Destroys admin session and redirects to `/admin/login` |

### REST API Endpoints (`routes/apiRoutes.js`, `routes/chatRoutes.js`)

| Method | Endpoint | Auth / Protection | Description | Status Codes |
|---|---|---|---|---|
| `GET` | `/api/status` | Public | Service health & PostgreSQL connectivity probe | `200` |
| `GET` | `/api/resources` | Public | List resources, or paginated catalogue when `page` or `limit` is provided (`page`, `limit` up to `100`, `search`/`keyword`, `subject`, `difficulty`, `resource_type`, `analysis_status`, `sort`) | `200` |
| `GET` | `/api/produk` | Public | Backward-compatible alias for `GET /api/resources` | `200` |
| `GET` | `/api/resources/:id` | Public | Retrieve single resource by positive integer ID | `200`, `400`, `404` |
| `POST` | `/api/recommendations` | Public | Natural-language AI Search (`{ query }`) via `discoverResources()`, or history-based scoring (`{ history }`) | `200`, `400` |
| `POST` | `/api/chat` | Public (`validateChatMessage`) | Multi-turn Gemini chat endpoint (`{ message, history }`) returning `{ success, reply, recommendedResources, resources }` | `200`, `400`, `500`, `502` |
| `GET` | `/api/resources/stats` | Admin | Aggregate PostgreSQL catalogue statistics | `200`, `401` |
| `GET` | `/api/resources/export` | Admin | Download full `.xlsx` backup (`Resources` + `BackupMetadata` sheets) | `200`, `400`, `401` |
| `POST` | `/api/resources` | Admin + CSRF | Create resource (optionally persisting `analysis: { status: 'approved', metadata }`) | `201`, `400`, `401`, `403` |
| `PUT` | `/api/resources/:id` | Admin + CSRF | Update resource (and optional approved AI metadata) | `200`, `400`, `401`, `403`, `404` |
| `DELETE` | `/api/resources/:id` | Admin + CSRF | Delete a single resource | `200`, `400`, `401`, `403`, `404` |
| `POST` | `/api/resources/analyze` | Admin + CSRF | Generate Gemini metadata suggestion for one resource without saving | `200`, `400`, `401`, `403`, `502` |
| `POST` | `/api/resources/import/preview` | Admin + CSRF | Parse & validate uploaded CSV/XLSX (`file` multipart field, optional `mapping` JSON) without DB writes | `200`, `400`, `401`, `403` |
| `POST` | `/api/resources/import/confirm` | Admin + CSRF | Revalidate and insert non-duplicate CSV/XLSX or SSR backup rows in a transaction (`confirmed=true`) | `200`, `400`, `401`, `403` |
| `POST` | `/api/resources/selection/count` | Admin + CSRF | Count matching resources for filtered selection | `200`, `400`, `401`, `403` |
| `POST` | `/api/resources/bulk-delete` | Admin + CSRF | Permanently delete selected resources (`confirmed: true`) | `200`, `400`, `401`, `403` |
| `GET` | `/api/assessments/dashboard` | Admin | Live queue counts, currently processing jobs, and recent job statuses (`Cache-Control: no-store`) | `200`, `401` |
| `POST` | `/api/assessments/queue` | Admin + CSRF | Queue `'all'`, `'unassessed'`, or `'selected'` resources (`confirmed: true`) and activate worker | `202`, `400`, `401`, `403` |
| `POST` | `/api/assessments/jobs/:jobId/retry` | Admin + CSRF | Re-queue a failed assessment job | `200`, `400`, `401`, `403`, `404` |
| `POST` | `/api/assessments/jobs/cancel` | Admin + CSRF | Cancel specific assessment job IDs | `200`, `400`, `401`, `403` |
| `POST` | `/api/assessments/jobs/cancel-all` | Admin + CSRF | Pause queue, cancel pending jobs, and flag active jobs for cancellation (`confirmed: true`) | `200`, `400`, `401`, `403` |

---

## Setup and Running

### 1. Requirements
- **Node.js** 18 or newer
- **npm**
- **PostgreSQL** 14+ (running locally on port `5432`)

### 2. Install Dependencies
```bash
npm install
```

### 3. Environment Variables

Create a `.env` file in the project root (start from `.env.example`):

| Variable | Required | Default | Description |
|---|---|---|---|
| `PORT` | No | `3000` | HTTP server port |
| `NODE_ENV` | No | `development` | Enables `secure` session cookie flag when set to `production` |
| `DB_HOST` | Yes | `localhost` | PostgreSQL hostname |
| `DB_PORT` | No | `5432` | PostgreSQL port |
| `DB_USER` | Yes | `postgres` | PostgreSQL username |
| `DB_PASSWORD` | Yes | `postgres` | PostgreSQL password |
| `DB_NAME` | Yes | `student_resource_recommender` | PostgreSQL database name (`DB_DATABASE` fallback also checked) |
| `GEMINI_API_KEY` | For AI features | — | Google Gemini API key from [Google AI Studio](https://aistudio.google.com/apikey) |
| `GEMINI_MODEL` | No | `gemini-3.5-flash-lite` | Gemini model ID |
| `ADMIN_USERNAME` | For `/manage` | — | Administrator login username |
| `ADMIN_PASSWORD_HASH` | For `/manage` | — | `bcryptjs` password hash for administrator login |
| `SESSION_SECRET` | Recommended | Random 32-byte hex per process | Secret used by `express-session` |
| `ASSESSMENT_CONCURRENCY` | No | `3` | Concurrent assessment worker slots (capped at `3`) |
| `ASSESSMENT_WORKER_POLL_MS` | No | `1000` | Worker poll interval in ms (minimum `250`) |
| `ASSESSMENT_LOCK_TIMEOUT_MS` | No | `300000` | Lease expiration window for abandoned processing jobs |

To generate an administrator password hash cleanly without storing plaintext credentials:
```bash
node -e "console.log(require('bcryptjs').hashSync('YOUR_ADMIN_PASSWORD', 12))"
```

> **Security:** `.env` is excluded from Git via `.gitignore`. Never commit real API keys, database credentials, session secrets, or password hashes.

### 4. Initialize Database & Seed Records
```bash
npm run db:init
```
*(Note: `database/initDb.js` runs `database/schema.sql`, which drops and recreates `resources`, then runs `database/seed.sql`. On an existing database containing data you want to keep, apply only the needed SQL scripts in `database/migrations/` instead of `npm run db:init`.)*

### 5. Start the Server
```bash
# Development mode (nodemon)
npm run dev

# Production mode
npm start
```
Open `http://localhost:3000`.

---

## Testing & Evaluation

### Mocked Unit, Guardrail, Import & UI Test Suites (No Live Gemini Quota Required)
```bash
npm run test:gemini                  # Gemini SDK config & service unit tests (mocked)
npm run test:context                 # SSR context engineering, intent & guardrails
npm run test:chat                    # POST /api/chat validation, history & card presentation
npm run test:resource-discovery      # Query understanding & grounded discovery ranking
npm run test:resource-analysis       # Single-resource AI analysis validation & injection defense
npm run test:resource-evaluation     # Discovery evaluation dataset & metrics bounds
npm run evaluate:resource-discovery  # Offline 13-query discovery benchmark runner
npm run test:resource-catalog        # Paginated catalogue & stats controller tests
npm run test:resource-csv-importer   # CLI CSV importer validation & transaction tests
npm run test:resource-import-6b      # CSV/XLSX import & XLSX backup/restore tests
npm run test:resource-bulk-6b        # Bulk selection count & confirmed deletion tests
npm run test:auth                    # Admin session auth & CSRF tests
npm run test:assessment-queue        # Assessment job enqueue & deduplication tests
npm run test:assessment-actions      # Queue, dashboard, retry & cancel API tests
npm run test:assessment-worker       # Worker claim, concurrency & cancellation tests
npm run test:assessment-cancellation # Stop-all & cooperative job cancellation tests
npm run test:assessment-concurrency  # Multi-slot concurrency cap verification
npm run test:assessment-investigation # Queue pause-on-startup & counter isolation tests
npm run test:assessment-fail-stop    # Global HTTP 429 fail-stop & persistence tests
npm run test:assessment-dashboard    # Latest-job-per-resource dashboard & polling tests
node test/uiNavigationPagination.test.js # Unified landing page, sidebar admin nav & pagination
```

### Database / Live Integration Suites
```bash
npm test                             # Integration test suite against local PostgreSQL (test/verify.js)
npm run test:resource-integration    # Resource CRUD, discovery & transaction checks against PostgreSQL
npm run test:gemini:integration      # Live Google Gemini API connectivity check (consumes API quota)
```

---

## Project Structure

```text
app.js                                     Express entry point, sessions, routes & startup worker hook
package.json                               Dependencies & npm test/evaluation scripts
.env.example                               Environment variable template

config/
  db.js                                    PostgreSQL pg.Pool connection manager
  gemini.js                                Google Gemini SDK client configuration
  queryUnderstandingSystemInstruction.js   System prompt for natural-language search intent parsing
  resourceAnalysisSystemInstruction.js     System prompt & injection fence for metadata extraction
  ssrSystemInstruction.js                  System prompt for conversational SSR AI assistant

controllers/
  apiController.js                         Resource CRUD, pagination, export/import, bulk delete & recommendations
  assessmentController.js                  Admin assessment queue, dashboard, retry & cancellation endpoints
  authController.js                        Admin login/logout session & bcrypt verification controller
  chatController.js                        POST /api/chat orchestration & prose cleanup for resource cards
  webController.js                         EJS page rendering controllers (home, resources, assistant, history, manage)

routes/
  apiRoutes.js                             /api/* resource, backup, recommendation & assessment routes
  authRoutes.js                            /admin/login & /admin/logout routes with rate limiting
  chatRoutes.js                            /api/chat endpoint with request validation
  webRoutes.js                             Web page routes & legacy /find-resources -> / redirect

middlewares/
  auth.js                                  requireAdmin guard & admin configuration helper
  chatValidation.js                        Message & bounded 10-turn conversation history validation
  csrf.js                                  Session-bound CSRF token verification
  errorHandler.js                          Centralized HTML/JSON error handler
  requestLogger.js                         Timestamped HTTP request logger

models/
  assessmentJobModel.js                    PostgreSQL job queue state machine, locks & HTTP 429 fail-stop
  resourceModel.js                         Parameterized PostgreSQL queries, pagination & duplicate checks

services/
  assessmentWorker.service.js              Bounded-concurrency background worker with pause-on-startup
  gemini.service.js                        Reusable Gemini response generator with history & error classification
  queryUnderstanding.service.js            Natural-language query parser with deterministic fallback
  resourceAnalysis.service.js              Gemini single-resource analyzer & strict output validator
  resourceDiscovery.service.js             PostgreSQL-grounded ranking engine using approved AI metadata
  resourceImport.service.js                CSV/XLSX parser, validator, duplicate checker & XLSX backup exporter
  ssrContext.service.js                    Intent-aware PostgreSQL context retrieval & card structuring
  ssrGuardrails.service.js                 Conversational guardrails & prompt-injection detection

database/
  schema.sql                               Complete PostgreSQL schema (resources, queue jobs, queue control)
  seed.sql                                 Initial 10 sample learning resources
  initDb.js                                Schema + seed initialization script (npm run db:init)
  migrations/
    001_add_resource_analysis_metadata.sql AI metadata columns on resources
    002_add_assessment_queue.sql           Assessment job queue and control tables
    003_add_assessment_cancellation.sql    Cancellation status & cooperative stop flag
    004_add_queue_stop_reason.sql          Persisted queue pause stop_reason column

evaluation/
  RESOURCE_DISCOVERY_EVALUATION.md         Discovery precision/recall/no-result evaluation notes
  resourceDiscovery.dataset.json           13 labelled benchmark search queries
  resourceDiscovery.fixtures.json          10 controlled catalogue fixtures
  runResourceDiscoveryEvaluation.js        Offline evaluation metrics runner

scripts/
  importResourcesCsv.js                    CLI CSV batch importer for seeding catalogue files

utils/
  recommendationService.js                 Search-history overlap & recency fallback scorer

views/
  home.ejs                                 Unified AI Search landing page & 12-item preview
  resources.ejs                            Server-paginated Browse All Resources catalogue
  assistant.ejs                            Dedicated conversational AI Study Assistant view
  history.ejs                              Local search history view
  manage.ejs                               Protected admin CRUD, backup/import, bulk & AI assessment console
  adminLogin.ejs                           Administrator sign-in page
  partials/
    layoutStart.ejs                        Shared head, Bootstrap & sidebar shell open
    sidebar.ejs                            Student nav + bottom-left Administrator footer
    chatbot.ejs                            Floating AI assistant widget drawer
    footer.ejs                             Footer partial
    layoutEnd.ejs                          Shared layout closing & Bootstrap JS

public/
  css/style.css                            Application styling, cards, pagination & admin footer
  images/postman-api-response.png          API verification screenshot asset
  js/app.js                                Shared recommendation cards, mobile nav & floating chat widget
  js/home.js                               Unified AI Search controller & bounded 12-item preview loader
  js/resources.js                          Server-side paginated catalogue filters & URL state sync
  js/assistant.js                          Session-only multi-turn AI assistant UI controller
  js/history.js                            Search history table controller
  js/manage.js                             Admin CRUD, XLSX backup export, import preview/confirm & queue polling

test/                                      Automated mocked unit, HTTP, evaluation & PostgreSQL integration tests
```
