# Smart Student Resource Recommender (SSR)

A web application built with **Node.js, Express, EJS, and PostgreSQL** designed to help university students discover, organize, and receive personalized recommendations for learning materials across various subjects and skill levels.

---

## Weekly Implementation Breakdown

This project has been developed incrementally over three milestones:

### Week 7 — Express MVC Foundation & Frontend Discovery

The goal of Week 7 was to establish the application architecture, server-rendered views, routing, and user interface:

- **Express MVC Architecture:** Configured the core Express server with organized separation of concerns (`controllers/`, `routes/`, `views/`, `middlewares/`, `public/`).
- **Server-Side Templating (EJS):** Structured modular view partials (`layoutStart`, `layoutEnd`, `sidebar`, `footer`, `chatbot`) with a responsive CSS layout (Bootstrap 5 + custom green aesthetic).
- **Home Dashboard (`/`):** Designed an introductory hero section, study preferences search form, recommendation card grid, example topic shortcuts, and a "How it works" guide.
- **Find Resources Page (`/resources`):** Interactive resource library interface supporting filtering by Subject, Difficulty, and Keyword, along with sorting controls.
- **Search History (`/history`):** Client-side search activity logger stored in browser `localStorage` (`ssr-search-history`), enabling search re-execution and single-item/bulk deletion.
- **Recommendation Logic Foundation (`utils/recommendationService.js`):** Tokenization, query-overlap scoring, and recency-weighted recommendation algorithm.
- **Study Assistant Interface:** Floating interactive chat widget preview (`views/partials/chatbot.ejs` and `public/js/app.js`).
- **Custom Middleware:**
  - `middlewares/requestLogger.js`: Logs incoming HTTP requests with method, path, and response status.
  - `middlewares/errorHandler.js`: Centralized error handler returning HTML error views for web routes and JSON errors for API routes.
- **Health Check API (`GET /api/status`):** Initial service availability endpoint.

---

### Week 8 — PostgreSQL Database Integration & Full CRUD

The goal of Week 8 was to transition from temporary mock data to a persistent **PostgreSQL** relational database with full REST API and frontend CRUD capabilities:

- **PostgreSQL Connection Management (`config/db.js`):**
  - Configured `pg` (node-postgres) using `pg.Pool` for connection reuse.
  - Environment-based configuration loaded via `dotenv` (`DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`).
  - Implemented health check query `testConnection()` to verify database connectivity.
- **Database Schema & Seeding (`database/`):**
  - `database/schema.sql`: Defines the `resources` table with primary key, constraints, and indexes on `subject` and `difficulty`.
  - `database/seed.sql`: Pre-populates 10 comprehensive learning resources across Mathematics, Web Development, Programming, Computer Science, and Academic Skills.
  - `database/initDb.js`: Automated initialization script executable via `npm run db:init`.
- **Resource Model Layer (`models/resourceModel.js`):**
  - Implemented data-access methods: `findAll`, `findById`, `create`, `update`, `delete`, and `count`.
  - Strictly uses **parameterized SQL queries (`$1, $2, ...`)** to prevent SQL injection.
- **RESTful API CRUD Endpoints (`routes/apiRoutes.js` & `controllers/apiController.js`):**
  - `GET /api/status`: Service health and active PostgreSQL connection status.
  - `GET /api/resources`: Retrieves all resources from PostgreSQL (supports query filters: `?subject=`, `?keyword=`, `?difficulty=`, `?sort=`).
  - `GET /api/resources/:id`: Retrieves a single resource by its primary key ID (returns 404 if not found).
  - `POST /api/resources`: Validates inputs and inserts a new learning resource (returns HTTP 201).
  - `PUT /api/resources/:id`: Validates inputs and updates an existing resource (returns HTTP 200).
  - `DELETE /api/resources/:id`: Permanently deletes a resource from the database.
  - `POST /api/recommendations`: Ranks live PostgreSQL catalog against the user's recent search history.
- **Frontend Management Interface (`/manage`):**
  - Dedicated CRUD management page (`views/manage.ejs` and `public/js/manage.js`).
  - Interactive table displaying title, description, subject, keywords, difficulty, resource type, and external links.
  - **Add Resource Modal:** Interactive form with client-side and server-side validation.
  - **Edit Resource Modal:** Pre-fills existing database values and submits updates via `PUT`.
  - **Delete Confirmation Modal:** Safeguards against accidental deletion before issuing `DELETE`.
  - Dynamic UI updates via `fetch` without full page reloads.
- **Integration with Existing Pages:**
  - Find Resources (`/resources`) now queries live records from PostgreSQL.
  - Personalized Recommendations (`/`) dynamically scores live database records.
- **Automated Verification Suite (`test/verify.js`):**
  - 11 comprehensive automated tests checking DB connection, all CRUD API operations, query filtering, validation errors, and view rendering (`npm test`).

---

### Week 9 — Google Gemini API Integration (Member 1)

The goal of Week 9 (Member 1) was to integrate the **Google Gemini API** as a reusable AI service layer for the SSR chatbot:

- **Gemini SDK Configuration (`config/gemini.js`):**
  - Initialized the official `@google/genai` SDK with environment-based API key.
  - Validates the `GEMINI_API_KEY` on startup with descriptive error messages.
  - Exports a reusable `createGeminiClient()` function.
  - Keeps the model name configurable via `GEMINI_MODEL` environment variable.
- **Reusable Gemini Service (`services/gemini.service.js`):**
  - Provides `generateGeminiResponse({ message, systemInstruction, context })`.
  - Accepts a user message, system instruction, and application context as parameters.
  - Handles API errors with classified error types: `CONFIGURATION_ERROR`, `AUTHENTICATION_ERROR`, `RATE_LIMIT_ERROR`, `NETWORK_ERROR`, `MODEL_ERROR`, `EMPTY_RESPONSE`, and `API_ERROR`.
  - Independent of Express controllers and frontend code — designed for Member 2 and Member 3 to integrate.
- **Automated Unit Tests (`test/gemini.test.js`):**
  - 11 mocked tests validating configuration, input validation, exports, and security. No real API calls required.
- **Manual Integration Test (`test/gemini.integration.js`):**
  - Sends real requests to the Gemini API for end-to-end verification (requires a valid API key).

---

## Google Gemini API Setup

### Obtaining a Gemini API Key

1. Visit [Google AI Studio](https://aistudio.google.com/apikey).
2. Sign in with your Google account.
3. Click **"Create API Key"** and copy the generated key.

### Configuring Gemini

Add the following variables to your `.env` file:

```env
GEMINI_API_KEY=your_gemini_api_key_here
GEMINI_MODEL=gemini-3.5-flash-lite
```

| Variable | Required | Description |
|---|---|---|
| `GEMINI_API_KEY` | Yes | Your Google Gemini API key from AI Studio |
| `GEMINI_MODEL` | No | The Gemini model to use (defaults to `gemini-3.5-flash-lite`) |

> **Security:** The API key is loaded from environment variables only. It is never hardcoded, logged, or exposed in frontend code. The `.env` file is excluded from Git via `.gitignore`.

## Phase 6B — Resource Import and Bulk Catalogue Actions

The `/manage` catalogue supports administrator-triggered CSV/XLSX imports and
selection-based permanent deletion. Imports are parsed in memory, limited to
5 MB and 2,000 data rows, previewed, validated, checked for duplicate titles
and normalized URLs, and require explicit confirmation before insertion.
Imported resources always start with `analysis_status = 'none'`; importing never
calls Gemini. Uploaded files are not stored in the public directory.

The import API is:

- `POST /api/resources/import/preview` — multipart field `file`, optional JSON
  field `mapping`; validates and returns a preview without database writes.
- `POST /api/resources/import/confirm` — same fields plus `confirmed=true`;
  revalidates and inserts valid nonduplicates in one transaction.

Catalogue selection uses `POST /api/resources/selection/count` for filtered
counts and `POST /api/resources/bulk-delete` for explicitly confirmed,
parameterized deletion. There is no delete-all endpoint. Phase 6B mocked tests
can be run with:

```bash
npm run test:resource-import-6b
npm run test:resource-bulk-6b
```

## Phase 6C — Admin-Controlled AI Assessment

AI resource assessment is asynchronous and administrator-triggered only. Apply
`database/migrations/002_add_assessment_queue.sql` after the existing schema,
then configure these variables outside source control:

```env
ADMIN_USERNAME=admin
ADMIN_PASSWORD_HASH=<bcrypt hash>
SESSION_SECRET=<long random secret>
ASSESSMENT_CONCURRENCY=3
ASSESSMENT_WORKER_POLL_MS=1000
ASSESSMENT_LOCK_TIMEOUT_MS=300000
```

Generate a password hash with the installed `bcryptjs` package; never place a
plaintext password in the repository. Management and assessment endpoints fail
closed until the administrator variables are configured. The worker starts
only when `app.js` is launched directly, recovers expired processing jobs, and
does not call Gemini during CRUD, import, startup, or recommendation requests.
At most three Gemini requests are active in one application process; 429
responses use `Retry-After` when supplied or bounded jittered backoff.

The three assessment actions are:

- `POST /api/assessments/queue` with `{ "mode": "all", "confirmed": true }`
- `POST /api/assessments/queue` with `{ "mode": "unassessed", "confirmed": true }`
- `POST /api/assessments/queue` with `{ "mode": "selected", "ids": [1], "confirmed": true }`

Monitoring is available at `GET /api/assessments/dashboard`. Failed jobs can
be retried with `POST /api/assessments/jobs/:jobId/retry`; pending or
processing jobs can be cancelled with `POST /api/assessments/jobs/cancel`.
`POST /api/assessments/jobs/cancel-all` pauses the queue, cancels pending jobs,
and marks processing jobs for cancellation. The pause is persisted until an
administrator explicitly starts one of the assessment actions again. A Gemini
request already in progress cannot be interrupted, but its result is discarded
when cancellation is requested.
All state-changing requests require the session CSRF token.

### Running Gemini Tests

**Unit tests** (no API key required, no network needed):

```bash
npm run test:gemini
```

**Manual integration test** (requires valid API key and network access):

```bash
npm run test:gemini:integration
```

---

## Database Schema

Database Name: `student_resource_recommender`  
Table Name: `resources`

| Column | PostgreSQL Type | Constraint | Description |
|---|---|---|---|
| `id` | `SERIAL` | `PRIMARY KEY` | Unique resource identifier |
| `title` | `VARCHAR(255)` | `NOT NULL` | Resource title |
| `subject` | `VARCHAR(100)` | `NOT NULL` | Academic subject category |
| `keyword` | `VARCHAR(255)` | `NOT NULL` | Comma-separated search keywords |
| `difficulty` | `VARCHAR(30)` | `NOT NULL` | `Beginner`, `Intermediate`, or `Advanced` |
| `resource_type` | `VARCHAR(50)` | `NOT NULL` | `Video Tutorial`, `Article / Guide`, `Interactive Lab`, etc. |
| `description` | `TEXT` | Default `''` | Summary of the learning resource |
| `url` | `TEXT` | `NOT NULL` | Valid HTTP/HTTPS resource URL |
| `created_at` | `TIMESTAMP` | `DEFAULT CURRENT_TIMESTAMP` | Timestamp of record creation |

---

## REST API Reference

| HTTP Method | Endpoint | Description | Status Codes |
|---|---|---|---|
| `GET` | `/api/status` | Health check & database connection probe | `200` |
| `GET` | `/api/resources` | Retrieve resources with optional filters (`subject`, `keyword`, `difficulty`, `sort`) | `200` |
| `GET` | `/api/resources/:id` | Retrieve single resource by ID | `200`, `400`, `404` |
| `POST` | `/api/resources` | Create a new learning resource | `201`, `400` |
| `PUT` | `/api/resources/:id` | Update an existing learning resource | `200`, `400`, `404` |
| `DELETE` | `/api/resources/:id` | Delete a learning resource | `200`, `400`, `404` |
| `POST` | `/api/recommendations` | Generate personalized recommendations using PostgreSQL catalog | `200`, `400` |

---

## Setup and Running

### 1. Requirements

- **Node.js** 18 or newer
- **npm**
- **PostgreSQL** 14+ (running locally on port 5432)

### 2. Install Dependencies

```bash
npm install
```

### 3. Environment Variables

Create a `.env` file in the project root (see `.env.example`):

```env
PORT=3000
DB_HOST=localhost
DB_PORT=5432
DB_USER=postgres
DB_PASSWORD=your_postgres_password
DB_NAME=student_resource_recommender
```

### 4. Initialize Database & Seed Records

Run the automated script to create the schema and populate initial records:

```bash
npm run db:init
```

### 5. Start the Server

Development mode (with nodemon):

```bash
npm run dev
```

Production mode:

```bash
npm start
```

Visit the application at: [http://localhost:3000](http://localhost:3000)

### 6. Run Automated Tests

To run the automated integration test suite:

```bash
npm test
```

---

## Project Structure

```text
config/
  db.js                 PostgreSQL pg.Pool connection manager (Week 8)
  gemini.js             Google Gemini SDK configuration and client (Week 9)
database/
  schema.sql            PostgreSQL table definitions and indexes (Week 8)
  seed.sql              Initial dataset for testing (Week 8)
  initDb.js             Automated schema & seed runner (Week 8)
services/
  gemini.service.js     Reusable Gemini API service function (Week 9)
models/
  resourceModel.js      PostgreSQL parameterized query methods (Week 8)
controllers/
  apiController.js      REST API controllers and validation (Week 7 + Week 8)
  webController.js      Page-rendering controllers for EJS views (Week 7 + Week 8)
routes/
  apiRoutes.js          REST API routes (Week 7 + Week 8)
  webRoutes.js          Web page routes (Week 7 + Week 8)
views/
  home.ejs              Dashboard with recommendations (Week 7)
  resources.ejs         Resource discovery library (Week 7)
  manage.ejs            Resource management CRUD interface (Week 8)
  history.ejs           Search history page (Week 7)
  partials/             Modular EJS partials (sidebar, chatbot, layout, footer) (Week 7)
public/
  css/style.css         Stylesheets and responsive layout (Week 7 + Week 8)
  js/manage.js          Client-side CRUD AJAX controller (Week 8)
  js/resources.js       Client-side filtering and search history saving (Week 7 + Week 8)
  js/home.js            Client-side recommendation loader (Week 7 + Week 8)
  js/history.js         Client-side search history table manager (Week 7)
  js/app.js             Mobile navigation and chat assistant widget (Week 7)
middlewares/
  requestLogger.js      Timestamped HTTP request logger (Week 7)
  errorHandler.js       Centralized error handler (Week 7)
test/
  verify.js             Automated integration test suite (Week 8)
  gemini.test.js        Gemini service unit tests — mocked (Week 9)
  gemini.integration.js Gemini service manual integration test (Week 9)
app.js                  Express application entry point (Week 7)
.env.example            Template for environment variables (Week 8 + Week 9)
```
