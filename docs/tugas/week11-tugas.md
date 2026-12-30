# Week 11 PPAW — Unit Testing, Integration Testing & Code Coverage Report

**Project:** Smart Student Resource Recommender (SSR)  
**Test Stack:** Vitest (`v5.1.2`), Supertest (`v7.3.2`), `@vitest/coverage-v8` (`v5.1.2`)  
**Configuration:** [`vitest.config.js`](../../vitest.config.js)

---

## Overview & Test Architecture

Automated tests for Week 11 are organized under `tests/` while preserving all pre-existing standalone test scripts in `test/`:

- **`tests/setup/test-setup.js` & `tests/setup/helpers.js`:** Configures isolated `NODE_ENV=test` defaults, intercepts `@google/genai` so zero real Gemini API quota is consumed, installs a `beforeEach` PostgreSQL safety guard (`db.pool.query` / `db.pool.connect`) preventing accidental dev database access, and provides authenticated Supertest + CSRF helpers (`loginAsAdmin`).
- **`tests/fixtures/resources.fixture.js`:** Provides reusable sample SSR learning resources (including `approved` AI metadata and unassessed records).
- **`tests/unit/` (10 files, 65 tests):**
  - `controllers/`: `middlewaresAndValidation.test.js`, `controllersUnit.test.js`
  - `services/`: `gemini.service.test.js`, `queryUnderstanding.test.js`, `resourceAnalysis.test.js`, `resourceDiscovery.test.js`, `ssrContextAndGuardrails.test.js`, `resourceImport.test.js`, `assessmentWorkerAndModels.test.js`
  - `utils/`: `recommendationService.test.js`
- **`tests/integration/` (4 files, 18 tests):**
  - `resources.test.js`: Resource listing, filtering, pagination & clamping, single-resource retrieval, AI Search recommendations, and web discovery routes.
  - `auth.test.js`: Protected route guards (`302`/`401`), CSRF enforcement (`403`), fail-closed `503` config handling, invalid credentials (`401`), session regeneration, and logout invalidation.
  - `chat.test.js`: `POST /api/chat` payload validation, strict SSR domain guardrails, prompt-injection defense, grounded Gemini mocking, DB (`500`), Gemini (`502`), and timeout (`504`) error handling.
  - `resourceManagement.test.js`: Authenticated CRUD (`POST`, `PUT`, `DELETE /api/resources`), `/api/resources/analyze`, XLSX backup export, CSV import preview & transactional confirm, bulk deletion, and assessment queue dashboard/control endpoints.

---

## Reproduction Commands

```bash
# 1. Run unit tests only
npm run test:unit

# 2. Run HTTP integration tests only
npm run test:integration

# 3. Run the complete Vitest suite (unit + integration)
npm run test:all

# 4. Run full suite with V8 code coverage report
npx vitest run --coverage
```

---

### Screenshot 1 — Unit Testing

<img width="592" height="348" alt="image" src="https://github.com/user-attachments/assets/122b84bc-0e4a-4c98-aaf6-bb4bccaaf964" />


**Command used:**

```bash
npm run test:unit
```

**Explanation:**  
This screenshot shows the real Vitest execution across all 10 unit test suites under `tests/unit/` (`controllers/`, `services/`, and `utils/`), verifying **65 passed tests (0 failed)** in isolation with mocked database clients and mocked Google Gemini SDK calls. Tested areas include chat validation boundaries, auth and CSRF middleware, Gemini service error/timeout classification, query understanding, AI resource analysis, discovery ranking, strict SSR guardrails & context boundaries, CSV/XLSX import and backup round-tripping, recommendation scoring, and PostgreSQL model/worker queue logic.

---

### Screenshot 2 — Integration Testing

<img width="637" height="162" alt="image" src="https://github.com/user-attachments/assets/b17da7b6-5c0d-47d8-b263-5f015bab43c4" />


**Command used:**

```bash
npm run test:integration
```

*(Captured cleanly with `npx vitest run tests/integration --silent=passed-only` to suppress passing HTTP request logs for readability.)*

**Explanation:**  
This screenshot shows Supertest HTTP integration testing against the live Express application (`app.js`) across all 4 integration suites under `tests/integration/`, achieving **18 passed tests (0 failed)** across **4 test files**: `chat.test.js` (5 tests), `resources.test.js` (6 tests), `auth.test.js` (4 tests), and `resourceManagement.test.js` (3 tests). All tests exercise real routing, Express middleware, session cookies, CSRF tokens, validation, and error handling without mutating the development database or calling external Gemini endpoints.

---

### Screenshot 3 — Code Coverage

<img width="772" height="925" alt="image" src="https://github.com/user-attachments/assets/997a8267-376f-413b-967a-b18b7a3c7adc" />


**Command used:**

```bash
npx vitest run --coverage
```

**Coverage Summary (V8 Provider across server-side MVC modules):**

| Metric | Percentage | Covered / Total |
|---|---|---|
| **Statements** | **82.87%** | `1805 / 2178` |
| **Branches** | **74.82%** | `1427 / 1907` |
| **Functions** | **89.85%** | `301 / 335` |
| **Lines** | **84.17%** | `1724 / 2048` |

**Scope & Explanation:**  
This screenshot captures the `@vitest/coverage-v8` report generated in `coverage/index.html`. Coverage measures all server-side application layers configured in `vitest.config.js` (`app.js`, `config/`, `controllers/`, `middlewares/`, `models/`, `routes/`, `services/`, and `utils/`), while excluding third-party packages (`node_modules/`), generated reports (`coverage/`), test files (`test/`, `tests/`), offline evaluation scripts, database SQL/seed scripts, and browser-side DOM/view templates (`public/`, `views/`).
