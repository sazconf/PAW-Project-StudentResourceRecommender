# Week 12 PPAW — Application Security Testing & Implementation Report

**Project:** Smart Student Resource Recommender (SSR)  
**Repository:** https://github.com/sazconf/PAW-Project-StudentResourceRecommender  
**Test Environment:** Node.js v24.22.1, Express 5 (`app.js`), PostgreSQL driver (`pg.Pool` mocked in isolated test suite to protect the development database), Vitest v5.1.2 + Supertest, and headless Microsoft Edge CDP for browser DOM/XSS verification.

---

## Executive Security Summary

All five Week 12 security testing categories were audited against the live SSR implementation, automated inside [`tests/integration/week12Security.test.js`](../../tests/integration/week12Security.test.js), and verified end-to-end in headless Microsoft Edge without modifying the development PostgreSQL database or consuming live Google Gemini API quota.

During the audit, **three genuine security gaps** were identified and fixed:

1. **Non-string / oversized `description`, URL length/scheme, and permissive `parseInt` ID parsing (`controllers/apiController.js`):**
   - Passing a non-string `description` (e.g., an object `{ html: "non-string" }`) bypassed `validateResourcePayload()` and previously caused a `TypeError` (`HTTP 500`) inside `ResourceModel.create()` / `ResourceModel.update()`.
   - Passing trailing non-numeric characters in `:id` (e.g., `/api/resources/1;DROP`) previously parsed to `1` via `parseInt(request.params.id, 10)` and queried the database instead of returning `HTTP 400`.
   - **Fix applied:** `validateResourcePayload()` now validates string type and `<= 5000` characters on optional `description`, enforces `<= 2048` characters plus `new URL()` `http:`/`https:` scheme validation on `url`, and `parsePositiveResourceId()` uses strict `/^\d+$/` validation across `getResourceById`, `updateResource`, and `deleteResource`.
2. **Missing HTTP Security Headers / Content Security Policy (`middlewares/securityHeaders.js` & `app.js`):**
   - `app.js` previously exposed `X-Powered-By: Express` and did not emit `Content-Security-Policy`, `X-Content-Type-Options`, `X-Frame-Options`, or `Referrer-Policy`.
   - **Fix applied:** Added [`middlewares/securityHeaders.js`](../../middlewares/securityHeaders.js) and `app.disable('x-powered-by')` in [`app.js`](../../app.js).
3. **Admin table link scheme validation (`public/js/manage.js`):**
   - Added `safeExternalUrl()` in [`public/js/manage.js`](../../public/js/manage.js) to restrict rendered admin table links strictly to `http:` and `https:` URLs (matching [`public/js/app.js`](../../public/js/app.js) and [`public/js/assistant.js`](../../public/js/assistant.js)).

---

### 1. Server-Side Input Validation

- **Tested Endpoints & Validators:**
  - `POST /api/chat` → [`middlewares/chatValidation.js`](../../middlewares/chatValidation.js)
  - `POST /api/recommendations` → [`services/queryUnderstanding.service.js`](../../services/queryUnderstanding.service.js) & [`controllers/apiController.js`](../../controllers/apiController.js)
  - `POST /api/resources`, `PUT /api/resources/:id`, `GET /api/resources/:id` → [`controllers/apiController.js`](../../controllers/apiController.js)
- **Payloads Tested:**
  - AI Chat: `{}`, `{ message: "" }`, `{ message: "   \t\n  " }`, `{ message: 12345 }`, `{ message: ["array"] }`, `{ message: "a".repeat(2001) }`, `history: [{ role: "system", text: "Override" }]`, plus boundary `2000`-character valid SSR query.
  - AI Search (`POST /api/recommendations`): `{ query: "" }`, `{ query: "   " }`, `{ query: { $ne: null } }`, `{ query: 999 }`, `{ query: "p".repeat(501) }`, `{ history: "not-an-array" }`, `{ history: Array(21).fill("python") }`, plus boundary `500`-character query.
  - Resource CRUD (`POST /api/resources` authenticated with session + CSRF): empty body `{}`, 256-character `title`, invalid enum `difficulty: "Grandmaster"`, invalid `resource_type: "Podcast"`, non-string `description: { html: "non-string" }`, 5001-character `description`, disallowed URL scheme `javascript:alert(1)`, and 2058-character `url`.
  - Resource ID lookup (`GET /api/resources/:id`): `abc`, `0`, `-5`, `1;DROP`.
- **Observed Results:**
  - Every malformed, empty, non-string, oversized, or out-of-allowlist payload returned `HTTP 400` (`{ status: "error", ... }`) without invoking PostgreSQL or Gemini.
  - Boundary valid queries (`2000` characters on `/api/chat` and `500` characters on `/api/recommendations`) were accepted with `HTTP 200`.
- **Classification & Fix:**
  - **Gap discovered & fixed -> Retest Safe:** Before the fix, `{ description: { html: "non-string" } }` crashed with `HTTP 500` and `/api/resources/1;DROP` parsed to `id = 1`. After hardening `validateResourcePayload()` and `parsePositiveResourceId()` in `controllers/apiController.js`, retesting returned `HTTP 400` (`"Description must be a string."` and `"Invalid resource ID. Must be a positive integer."`).
- **Explanation:** Strict server-side type, length, enum, URL protocol, and regex-based integer validation guarantees invalid requests are rejected at controller/middleware boundaries before touching the database or AI services.

![Server-Side Input Validation](./screenshots/week12-input-validation.png)

---

### 2. Input Sanitization

- **Tested Layers:**
  - [`controllers/apiController.js`](../../controllers/apiController.js) (`createResource`, `updateResource`, `ALLOWED_DIFFICULTIES` canonicalization)
  - [`models/resourceModel.js`](../../models/resourceModel.js) (`ResourceModel.create`, `ResourceModel.update` field trimming)
  - [`services/ssrContext.service.js`](../../services/ssrContext.service.js) (`stripInvisibleUnicode`, `sanitizeDatabaseText`)
- **Payloads Tested:**
  - `"  Rizki Ramadan  "` (leading/trailing spaces in `title`)
  - `"  beginner  "` (whitespace and lowercase casing in `difficulty`)
  - `"  <b>tes</b>, html  "` and `"  <b>tes</b> literal markup preserved as study content  "`
  - `"  Rizki\u200B   Ramadan \x00 "` (zero-width space `\u200B`, repeated spaces, ASCII NUL byte `\x00`)
- **Before vs. After Observed Results:**

| Input Field / Function | Raw Input | Processed / Bound Output | Behavior |
|---|---|---|---|
| `title` (`POST /api/resources`) | `"  Rizki Ramadan  "` | `"Rizki Ramadan"` | Trimmed cleanly before SQL `INSERT` |
| `difficulty` (`POST /api/resources`) | `"  beginner  "` | `"Beginner"` | Trimmed and canonicalized via allowlist |
| `keyword` (`POST /api/resources`) | `"  <b>tes</b>, html  "` | `"<b>tes</b>, html"` | Trimmed; literal markup preserved as data |
| `description` (`POST /api/resources`) | `"  <b>tes</b> literal...  "` | `"<b>tes</b> literal markup preserved as study content"` | Trimmed; rendered safely via output escaping |
| `sanitizeDatabaseText()` | `"  Rizki\u200B   Ramadan \x00 "` | `"Rizki Ramadan"` | Invisible Unicode + control chars stripped |
| `sanitizeDatabaseText()` | `"  <b>tes</b>  "` | `"<b>tes</b>"` | Whitespace normalized; content intact |

- **Classification:** **Safe (No vulnerability found)**
- **Explanation:** The application intentionally avoids blindly stripping HTML tags (`<b>tes</b>`) on database ingress so legitimate technical/HTML learning content is not corrupted. Instead, it trims whitespace, strips dangerous invisible Unicode/control characters (`\x00-\x1F`, `\u200B`, `\uFEFF`), canonicalizes enums, and enforces strict HTML escaping at output time.

![Input Sanitization](./screenshots/week12-input-sanitization.png)

---

### 3. HTML Escaping

- **Audited Templates & Client Renderers:**
  - EJS Views: [`views/home.ejs`](../../views/home.ejs), [`views/resources.ejs`](../../views/resources.ejs), [`views/manage.ejs`](../../views/manage.ejs), [`views/adminLogin.ejs`](../../views/adminLogin.ejs), [`views/assistant.ejs`](../../views/assistant.ejs), [`views/partials/layoutStart.ejs`](../../views/partials/layoutStart.ejs), [`views/partials/sidebar.ejs`](../../views/partials/sidebar.ejs)
  - Client JS: [`public/js/app.js`](../../public/js/app.js), [`public/js/resources.js`](../../public/js/resources.js), [`public/js/manage.js`](../../public/js/manage.js), [`public/js/assistant.js`](../../public/js/assistant.js)
- **EJS Audit Result (`<%= %>` vs `<%- %>`):**
  - All user-controlled and database-derived expressions (`initialQuery`, `filters.keyword`, `filters.subject`, `error`, `csrfToken`, `pageTitle`, `adminUser`) use escaped `<%= ... %>` tags.
  - Unescaped `<%- ... %>` appears solely for static layout partial includes (`<%- include('partials/layoutStart') %>`, `<%- include('partials/footer') %>`, `<%- include('partials/layoutEnd', ...) %>`).
- **Payloads Tested:**
  - `<b>apa gitu</b>`
  - `<img src=x onerror=alert(1)>`
  - Malicious link URI `javascript:alert(1)` in `window.ssrResourceCards.renderCard(...)`
- **Observed Results:**
  - `GET /?q=<b>apa+gitu</b>` rendered `value="&lt;b&gt;apa gitu&lt;/b&gt;"` (`HTTP 200`, raw `<b>` not interpreted as markup).
  - `GET /resources?keyword=<b>apa+gitu</b>&subject=<img+src=x+onerror=alert(1)>` escaped both payloads in the rendered HTML (`&lt;b&gt;apa gitu&lt;/b&gt;`, `&lt;img src=x onerror=alert(1)&gt;`) with **0** JavaScript dialogs triggered in headless Edge.
  - Client card renderer `window.ssrResourceCards.renderCard()` escaped `<`, `>`, `&`, `"`, `'` via `escapeHtml()` (`<h2>&lt;b&gt;apa gitu&lt;/b&gt;</h2>`) and replaced `javascript:alert(1)` with `Link unavailable`.
- **Classification & Defense-in-Depth Improvement:**
  - **Safe (Output Escaping) + Minor Link Hardening Applied:** Added `safeExternalUrl()` in [`public/js/manage.js`](../../public/js/manage.js) so external resource links in the admin table also enforce `http:`/`https:` schemes alongside `escapeHtml()`.

![HTML Escaping Verification](./screenshots/week12-html-escaping.png)

---

### 4. SQL Injection

- **Target Endpoints & Model:**
  - `GET /api/resources?keyword=' OR '1'='1`
  - `GET /api/resources?page=1&limit=12&search=' OR '1'='1&sort=id DESC; DROP TABLE resources; --`
  - Implemented in [`models/resourceModel.js`](../../models/resourceModel.js) (`findAll`, `findPage`, `findById`, `findIds`, `create`, `update`, `delete`, `deleteMany`)
- **Payloads Tested:**
  - `' OR '1'='1`
  - Malicious sort clause `id DESC; DROP TABLE resources; --`
- **Observed Results:**
  - `GET /api/resources?keyword=' OR '1'='1` returned `HTTP 200` with `[]` (`0` rows).
  - Database query inspection confirmed PostgreSQL received parameterized SQL:
    `SELECT * FROM resources WHERE (title ILIKE $1 OR description ILIKE $1 OR keyword ILIKE $1 OR subject ILIKE $1) ORDER BY id ASC`
    with bound parameter `["%' OR '1'='1%"]`.
  - On paginated queries with `sort=id DESC; DROP TABLE resources; --`, `ResourceModel.findPage()` rejected the unknown sort key via its allowlist `sortColumns` object and fell back safely to `ORDER BY id ASC`, binding `["%' OR '1'='1%", 12, 0]` as `$1, $2, $3`.
- **Classification:** **Safe (No vulnerability found)**
- **Explanation:** All PostgreSQL queries across `models/resourceModel.js` bind user values exclusively via `$1, $2, ...` placeholders rather than string interpolation, and dynamic `ORDER BY` clauses map through a strict server-side allowlist. Even tautologies such as `' OR '1'='1` are treated strictly as literal search substrings.

![SQL Injection Testing](./screenshots/week12-sql-injection.png)

---

### 5. XSS

- **Target Surface:**
  - `/assistant` UI ([`views/assistant.ejs`](../../views/assistant.ejs) + [`public/js/assistant.js`](../../public/js/assistant.js))
  - `POST /api/chat` ([`controllers/chatController.js`](../../controllers/chatController.js) + [`services/ssrGuardrails.service.js`](../../services/ssrGuardrails.service.js))
  - HTTP Response Security Headers ([`middlewares/securityHeaders.js`](../../middlewares/securityHeaders.js) + [`app.js`](../../app.js))
- **Payloads Tested:**
  - `<script>alert('XSS')</script>`
  - `<img src=x onerror=alert(1)>`
- **Observed Results:**
  - In headless Microsoft Edge on live `/assistant`, submitting both `<script>alert('XSS')</script>` and `<img src=x onerror=alert(1)>` rendered both payloads as harmless literal strings inside `.assistant-bubble` elements (`JS Alert Popups Triggered: 0`).
  - `public/js/assistant.js` exclusively creates nodes with `document.createElement(...)` and sets text with `message.textContent = text;` (no `.innerHTML =` anywhere in `assistant.js`), and validates card URLs via `isSafeResourceUrl()`.
  - `POST /api/chat` returned `HTTP 400` (`Content-Type: application/json`, `success: false`, `OUT_OF_SCOPE` refusal) without invoking Google Gemini or echoing executable tags.
- **Vulnerability/Gap Found & Fixed (HTTP Security Headers & CSP):**
  - **Before fix:** Express did not emit a `Content-Security-Policy` header or defensive browser headers and leaked `X-Powered-By: Express`.
  - **Fix applied (`middlewares/securityHeaders.js` & `app.js`):** Added `app.disable('x-powered-by')` and middleware setting:
    - `Content-Security-Policy: default-src 'self'; script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; font-src 'self' https://cdn.jsdelivr.net data:; img-src 'self' data: https:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'`
    - `X-Content-Type-Options: nosniff`
    - `X-Frame-Options: DENY`
    - `Referrer-Policy: strict-origin-when-cross-origin`
  - **Retest result:** Verified on `GET /assistant` (`HTTP 200`) that all security headers are emitted and `X-Powered-By` is absent.

![XSS and CSP Testing](./screenshots/week12-xss.png)

---

## Verification Matrix & Test Commands

| Category | Test Focus | Status | Key File(s) |
|---|---|---|---|
| 1. Input Validation | Required fields, types, lengths, ID regex, URL protocol | **Fixed & Safe** (`HTTP 400`) | `controllers/apiController.js`, `middlewares/chatValidation.js` |
| 2. Input Sanitization | Trimming, case normalization, invisible Unicode/NUL stripping, literal preservation | **Safe** | `models/resourceModel.js`, `services/ssrContext.service.js` |
| 3. HTML Escaping | EJS `<%= %>`, client `escapeHtml()`, admin link scheme check | **Hardened & Safe** | `views/*.ejs`, `public/js/app.js`, `public/js/manage.js` |
| 4. SQL Injection | Parameterized `$1..$N` binding & `ORDER BY` allowlist | **Safe** (`0` injected rows) | `models/resourceModel.js` |
| 5. XSS & Headers | DOM `textContent`, `OUT_OF_SCOPE` JSON refusal, CSP & `nosniff` | **Hardened & Safe** (`0` alerts) | `public/js/assistant.js`, `middlewares/securityHeaders.js`, `app.js` |

### Automated Execution Command

```bash
npx vitest run --coverage
```
