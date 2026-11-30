# Behavioral UML Diagrams — Smart Student Resource Recommender (SSR)

This document models the runtime workflows, actor interactions, asynchronous job lifecycles, and security defense controls of the **Smart Student Resource Recommender (SSR)** based directly on its Node.js/Express 5, EJS, PostgreSQL, Google Gemini (`@google/genai`), and Vitest/Supertest implementation.

> **Entry Point Note:** SSR runs from [`app.js`](../../app.js) (`"main": "app.js"` in [`package.json`](../../package.json)); there is no separate `server.js` entry file.

---

## 1. Use Case Diagram

**Purpose:** Identifies the two primary human actors (**Student / Anonymous User** and **Administrator**), their verified HTTP/UI interactions with SSR, and how cross-cutting Week 12 security controls and AI guardrails are enforced via `<<include>>` relationships.

```mermaid
flowchart LR
  Student(["Student / Anonymous User"])
  Admin(["Administrator"])

  subgraph SSR["Smart Student Resource Recommender (SSR)"]
    subgraph StudentUC["Discovery & Study Assistance Use Cases"]
      UC1["UC1: AI Natural-Language Search\n(GET /, POST /api/recommendations)"]
      UC2["UC2: Personalized History Recommendations\n(POST /api/recommendations with history)"]
      UC3["UC3: Browse, Filter & Paginate Catalogue\n(GET /resources, GET /catalogue, GET /api/resources)"]
      UC4["UC4: Conversational Study Assistant\n(GET /assistant, POST /api/chat)"]
      UC5["UC5: View & Manage Browser History\n(GET /history, public/js/history.js)"]
    end

    subgraph AdminUC["Protected Administration Use Cases"]
      UC6["UC6: Admin Login & Logout\n(GET/POST /admin/login, POST /admin/logout)"]
      UC7["UC7: Manage Resources CRUD & Bulk Delete\n(GET /manage, POST/PUT/DELETE /api/resources)"]
      UC8["UC8: AI Single-Resource Analysis & Approval\n(POST /api/resources/analyze)"]
      UC9["UC9: CSV/XLSX Import & XLSX Backup Export\n(POST /api/resources/import/*, GET /api/resources/export)"]
      UC10["UC10: Queue, Retry, Cancel & Stop Assessments\n(GET/POST /api/assessments/*)"]
    end

    subgraph SecurityUC["Cross-Cutting Security Controls"]
      SEC1["Server-Side Input Validation\n(validateChatMessage, validateQuery,\nvalidateResourcePayload, parsePositiveResourceId)"]
      SEC2["Input Sanitization & Normalization\n(.trim, difficulty canonicalization,\nstripInvisibleUnicode, sanitizeDatabaseText)"]
      SEC3["Parameterized SQL & Sort Allowlist\n(ResourceModel & AssessmentJobModel $1..$N)"]
      SEC4["Output Escaping & Baseline CSP\n(EJS &lt;%= %&gt;, escapeHtml, safeExternalUrl,\ntextContent, securityHeaders)"]
      SEC5["Session Auth, Rate Limit & CSRF\n(requireAdmin, loginLimiter, ensureCsrfToken, requireCsrf)"]
      SEC6["Domain Guardrails & Prompt Injection Check\n(checkSSRQuestion, detectPromptInjection)"]
    end
  end

  Student --> UC1
  Student --> UC2
  Student --> UC3
  Student --> UC4
  Student --> UC5

  Admin --> UC6
  Admin --> UC7
  Admin --> UC8
  Admin --> UC9
  Admin --> UC10

  UC1 -.->|"&lt;&lt;include&gt;&gt;"| SEC1
  UC1 -.->|"&lt;&lt;include&gt;&gt;"| SEC3
  UC3 -.->|"&lt;&lt;include&gt;&gt;"| SEC3
  UC3 -.->|"&lt;&lt;include&gt;&gt;"| SEC4

  UC4 -.->|"&lt;&lt;include&gt;&gt;"| SEC1
  UC4 -.->|"&lt;&lt;include&gt;&gt;"| SEC6
  UC4 -.->|"&lt;&lt;include&gt;&gt;"| SEC2
  UC4 -.->|"&lt;&lt;include&gt;&gt;"| SEC4

  UC6 -.->|"&lt;&lt;include&gt;&gt;"| SEC5
  UC7 -.->|"&lt;&lt;include&gt;&gt;"| SEC5
  UC7 -.->|"&lt;&lt;include&gt;&gt;"| SEC1
  UC7 -.->|"&lt;&lt;include&gt;&gt;"| SEC2
  UC7 -.->|"&lt;&lt;include&gt;&gt;"| SEC3
  UC7 -.->|"&lt;&lt;include&gt;&gt;"| SEC4
  UC8 -.->|"&lt;&lt;include&gt;&gt;"| SEC5
  UC8 -.->|"&lt;&lt;include&gt;&gt;"| SEC1
  UC9 -.->|"&lt;&lt;include&gt;&gt;"| SEC5
  UC10 -.->|"&lt;&lt;include&gt;&gt;"| SEC5
```

### Key Actor & Boundary Notes
- **Students / Anonymous Users** access public discovery pages (`/`, `/resources`, `/catalogue`, `/assistant`, `/history`) and public APIs (`GET /api/status`, `GET /api/resources`, `GET /api/resources/:id`, `POST /api/recommendations`, `POST /api/chat`). Search history is stored client-side in `localStorage` rather than a database table.
- **Administrators** authenticate via `POST /admin/login` (session cookie + synchronizer-token CSRF + `express-rate-limit` `loginLimiter`) before accessing `/manage`, `/manage-resources`, CRUD mutations, import/export, and assessment queue controls.
- **Clarification on `<<include>>` Security Controls:** Nodes inside **Cross-Cutting Security Controls** (`SEC1`–`SEC6`) are *not* independent user-initiated use cases; they represent mandatory, system-enforced Express middleware and service guardrails automatically invoked along the corresponding use-case request paths.
- **Security Integration Note:** Real HTTP/EJS/DOM rendering (`securityHeaders`, EJS `<%= %>`, client `escapeHtml()`, `textContent`) runs identically in development and tests, whereas automated tests mock `db.pool` and `@google/genai` via `tests/setup/test-setup.js`.

---

## 2. Activity Diagrams

### 2.1 AI Search and Resource Recommendation Workflow

**Purpose:** Shows the dual-mode decision flow inside [`apiController.getPersonalizedRecommendations`](../../controllers/apiController.js#L680-L748) (`POST /api/recommendations`), handling either a natural-language `query` via [`resourceDiscovery.service.js`](../../services/resourceDiscovery.service.js) or browser search `history` via [`recommendationService.js`](../../utils/recommendationService.js).

```mermaid
flowchart TD
  Start(["POST /api/recommendations received"]) --> CheckMode{"request.body.query !== undefined?"}

  %% Branch A: Natural-Language AI Search
  CheckMode -->|"Yes (AI Search)"| ValidateQ["validateQuery(query) in\nqueryUnderstanding.service.js\n(string, non-empty, <= 500 chars)"]
  ValidateQ -->|"Invalid"| Err400A["Return HTTP 400\nQueryUnderstandingError VALIDATION_ERROR"]
  ValidateQ -->|"Valid"| CallGemini["generateGeminiResponse()\nwith queryUnderstandingSystemInstruction\n(Real: @google/genai | Test: MockGoogleGenAI)"]
  CallGemini --> ParseIntent{"Valid JSON intent\nreturned?"}
  ParseIntent -->|"Yes"| IntentReady["Use Gemini structured intent\n(source: gemini)"]
  ParseIntent -->|"Error / Malformed"| FallbackIntent["Compute deterministic fallbackIntent(query)\n(source: fallback)"]
  IntentReady --> FetchDB1["ResourceModel.findAll()\nSELECT * FROM resources ORDER BY id ASC\n(Real: pg.Pool | Test: mocked pool.query)"]
  FallbackIntent --> FetchDB1
  FetchDB1 --> ScoreAll["scoreResource(resource, intent)\nWeighted subject/topics/keywords/description\n+ difficulty + approved prerequisites"]
  ScoreAll --> FilterSort["Filter relevant && score > 0.08\nSort & slice top 10 (MAX_RESULTS)"]
  FilterSort --> ReturnOK1["Return HTTP 200 JSON\n{ status: 'ok', intent, resources }"]

  %% Branch B: History-Based Recommendations
  CheckMode -->|"No (History Mode)"| CheckHist{"history === undefined\nor Array with <= 20 items?"}
  CheckHist -->|"No"| Err400B["Return HTTP 400\n{ status: 'error', message }"]
  CheckHist -->|"Yes"| FetchDB2["Try ResourceModel.findAll()\n(Real: pg.Pool | Test: mocked pool.query)"]
  FetchDB2 -->|"Success"| RankHist["getRecommendations(history, resources)\nin utils/recommendationService.js"]
  FetchDB2 -->|"DB Error"| FallbackSample["Fallback to getSampleResources()\n(source: 'temporary-sample-data')"]
  FallbackSample --> RankHist
  RankHist --> ReturnOK2["Return HTTP 200 JSON\n{ status: 'ok', personalized, recommendations }"]

  Err400A --> End(["End"])
  Err400B --> End
  ReturnOK1 --> End
  ReturnOK2 --> End
```

---

### 2.2 User (Administrator) Authentication Workflow

**Purpose:** Models administrator authentication in [`routes/authRoutes.js`](../../routes/authRoutes.js), [`middlewares/auth.js`](../../middlewares/auth.js), [`middlewares/csrf.js`](../../middlewares/csrf.js), and [`controllers/authController.js`](../../controllers/authController.js), including rate limiting, CSRF verification, `bcryptjs` password checking, and session regeneration.

```mermaid
flowchart TD
  Start(["Admin requests GET /admin/login"]) --> SessionMiddleware["express-session + ensureCsrfToken()\nEnsure 32-byte random session.csrfToken"]
  SessionMiddleware --> RenderForm["authController.renderLogin()\nRender views/adminLogin.ejs with <%= csrfToken %>"]
  RenderForm --> SubmitLogin(["POST /admin/login submitted"])
  SubmitLogin --> RateLimit{"loginLimiter:\n<= 10 requests / 15 min?"}
  RateLimit -->|"Exceeded"| Reject429["Return HTTP 429\nToo many login attempts"]
  RateLimit -->|"Allowed"| VerifyCsrf["requireCsrf()\ntimingSafeEqual(supplied, session.csrfToken)"]
  VerifyCsrf -->|"Mismatch / Missing"| Reject403["Return HTTP 403\nCSRF validation failed"]
  VerifyCsrf -->|"Valid"| CheckConfig{"getAdminConfiguration()\nADMIN_USERNAME &\nADMIN_PASSWORD_HASH set?"}
  CheckConfig -->|"No"| Reject503["Render HTTP 503 adminLogin\nAuthentication not configured"]
  CheckConfig -->|"Yes"| VerifyCreds["Check username === config.username\nand await bcrypt.compare(password, hash)"]
  VerifyCreds -->|"Invalid"| Reject401["Render HTTP 401 adminLogin\nInvalid administrator credentials"]
  VerifyCreds -->|"Valid"| RegenSession["request.session.regenerate()"]
  RegenSession -->|"Regen Error"| Reject500["Render HTTP 500 adminLogin"]
  RegenSession -->|"Success"| SetSession["Set session.adminUser = username\nRotate session.csrfToken (32 random bytes)"]
  SetSession --> RedirectManage["Redirect HTTP 302 to /manage"]
```

---

### 2.3 Admin Resource Management & Optional AI Approval Workflow

**Purpose:** Models creating or updating a catalogue resource from `/manage` (`public/js/manage.js`) through [`apiController.createResource`](../../controllers/apiController.js#L353-L386) / `updateResource`, showing optional single-resource AI analysis (`POST /api/resources/analyze`) and strict server-side payload validation before PostgreSQL persistence.

```mermaid
flowchart TD
  Start(["Admin opens /manage\n(requireAdmin passes)"]) --> OptionalAI{"Click Analyze with AI?"}
  OptionalAI -->|"Yes"| PostAnalyze["POST /api/resources/analyze\n(requireAdmin + requireCsrf)"]
  PostAnalyze --> RunAnalysis["resourceAnalysis.service.analyzeResource()\nValidate title/description/url ->\ncall Gemini -> validate JSON schema"]
  RunAnalysis --> AdminReview["Admin reviews & checks\nApprove AI metadata box in modal"]
  OptionalAI -->|"No"| FillForm["Admin fills Resource Form fields"]
  AdminReview --> SubmitSave["Submit POST /api/resources\nor PUT /api/resources/:id\nvia window.ssrFetch (attaches X-CSRF-Token)"]
  FillForm --> SubmitSave

  SubmitSave --> AuthCsrf{"requireAdmin &&\nrequireCsrf pass?"}
  AuthCsrf -->|"No"| Reject401403["Return HTTP 401 or HTTP 403"]
  AuthCsrf -->|"Yes"| CheckId{"PUT request?"}
  CheckId -->|"Yes"| ParseId["parsePositiveResourceId(id)\nRegex /^\\d+$/ + safe integer"]
  ParseId -->|"Invalid"| Err400Id["Return HTTP 400 Invalid resource ID"]
  ParseId -->|"Valid"| FindExisting["ResourceModel.findById(id)"]
  FindExisting -->|"Not Found"| Err404["Return HTTP 404"]
  FindExisting -->|"Found"| PrepValidate
  CheckId -->|"No (POST)"| PrepValidate["prepareResourcePayload(req.body)\n+ validateResourcePayload(payload)\n(title<=255, subject<=100, keyword<=255,\ndifficulty/type enums, description<=5000,\nurl http/https <=2048)"]
  PrepValidate -->|"Errors"| Return400["Return HTTP 400 { status: 'error', errors }"]
  PrepValidate -->|"Valid"| CanonDiff["Canonicalize difficulty case\n(e.g. 'beginner' -> 'Beginner')"]
  CanonDiff --> TrimAndPersist["ResourceModel.create / update\nTrim all string fields, preserve literal data,\nexecute parameterized INSERT/UPDATE $1..$N"]
  TrimAndPersist --> Return201["Return HTTP 201 / 200 JSON\nReload paginated table in manage.js"]
```

---

### 2.4 Security Defense & Validation Workflow (Week 12 Security Architecture)

**Purpose:** Models how every incoming HTTP request passes through SSR's layered Week 12 security defenses: HTTP response headers, input validation, sanitization, domain guardrails, parameterized SQL, and output escaping—while noting the current CSP `'unsafe-inline'` limitation.

```mermaid
flowchart TD
  Req(["Incoming HTTP Request"]) --> Headers["securityHeaders middleware\nDisable X-Powered-By; set CSP, X-Content-Type-Options: nosniff,\nX-Frame-Options: DENY, Referrer-Policy\n(Note: CSP allows 'unsafe-inline' for layoutEnd.ejs ssrFetch & manage styles)"]
  Headers --> ParseBody["express-session + ensureCsrfToken\nexpress.json({ limit: '16kb' })"]
  ParseBody --> ProtectedRoute{"Protected mutation\nroute?"}
  ProtectedRoute -->|"Yes"| AuthCheck["requireAdmin (401/302)\n+ requireCsrf timingSafeEqual (403)"]
  ProtectedRoute -->|"No"| ValidateInput
  AuthCheck --> ValidateInput["Server-Side Input Validation\n- Chat: validateChatMessage (string, trimmed, <=2000)\n- Search: validateQuery (<=500)\n- Resource: validateResourcePayload (types/lengths/URL)\n- ID: parsePositiveResourceId (/^\\d+$/)"]
  ValidateInput -->|"Invalid"| Reject400["Return HTTP 400 JSON error\n(Zero DB / Gemini calls)"]
  ValidateInput -->|"Valid"| ChatCheck{"Chat route?"}
  ChatCheck -->|"Yes"| Guardrails["checkSSRQuestion() in ssrGuardrails.service.js\nStrip invisible Unicode -> detectPromptInjection\n-> classifyChatIntent"]
  Guardrails -->|"Blocked"| RejectChat400["Return HTTP 400 OUT_OF_SCOPE / PROMPT_INJECTION\nPlain-text refusal (no Gemini call)"]
  Guardrails -->|"Allowed"| SanitizeCtx["sanitizeDatabaseText() / stripInvisibleUnicode()\nTrim & strip NUL/zero-width chars;\npreserve literal characters such as &lt;b&gt;tes&lt;/b&gt;"]
  ChatCheck -->|"No"| SanitizeDB["Model .trim() & difficulty canonicalization\nPreserve literal characters safely as data"]
  SanitizeCtx --> ParamSQL
  SanitizeDB --> ParamSQL["Parameterized PostgreSQL Queries ($1..$N)\n+ strict ORDER BY sortColumns allowlist\n(Neutralizes ' OR '1'='1 and injected sort clauses)"]
  ParamSQL --> RenderOut{"Response Type?"}
  RenderOut -->|"EJS HTML View"| EscapeEJS["EJS &lt;%= ... %&gt; HTML entity escaping\n(e.g. &lt;b&gt;apa gitu&lt;/b&gt; -> escaped entities)"]
  RenderOut -->|"Client Card / Chat DOM"| EscapeDOM["escapeHtml() + safeExternalUrl()\nOR message.textContent (no innerHTML in assistant.js)\nBlocks javascript: URIs & alert(1)"]
```

---

## 3. Sequence Diagrams

### 3.1 AI Chat & Grounded Resource Discovery Interaction (`POST /api/chat`)

**Purpose:** Traces an end-to-end conversational request from `public/js/assistant.js` through `chatRoutes.js`, `chatValidation.js`, `chatController.js`, `ssrGuardrails.service.js`, `ssrContext.service.js`, PostgreSQL, and Gemini, highlighting client-side `textContent` XSS defense and test vs. runtime boundaries.

```mermaid
sequenceDiagram
  autonumber
  actor User as Student Browser
  participant FE as public/js/assistant.js
  participant Route as routes/chatRoutes.js
  participant Val as middlewares/chatValidation.js
  participant Ctrl as controllers/chatController.js
  participant Guard as services/ssrGuardrails.service.js
  participant Ctx as services/ssrContext.service.js
  participant Model as models/resourceModel.js
  participant DB as PostgreSQL / (Test: Mocked pg.Pool)
  participant AI as gemini.service / (@google/genai)

  User->>FE: Enter question and submit #assistantForm
  FE->>FE: addMessage(text, "user") using message.textContent = text
  FE->>Route: POST /api/chat { message, history } via window.ssrFetch
  Route->>Val: validateChatMessage(req, res, next)
  alt Empty, non-string, > 2000 chars, or invalid history
    Val-->>FE: HTTP 400 { status: "error", message }
  else Structurally valid
    Val->>Ctrl: handleChat(req, res)
    Ctrl->>Guard: checkSSRQuestion(message, history)
    Guard->>Guard: detectPromptInjection() & classifyChatIntent()
    alt Prompt injection or out-of-scope (e.g. XSS script tag)
      Guard-->>Ctrl: { allowed: false, reason, reply }
      Ctrl-->>FE: HTTP 400 { success: false, reply, recommendedResources: [] }
    else Domain-allowed intent
      Guard-->>Ctrl: { allowed: true, intent, shouldFetchResources }
      Ctrl->>Ctx: getSSRContext(message, { history, intent, shouldFetchResources })
      opt shouldFetchResources === true
        Ctx->>Model: findAll(filters)
        Model->>DB: Parameterized SELECT * FROM resources ... ($1)
        DB-->>Model: Matching resource rows
        Model-->>Ctx: resources[]
        Ctx->>Ctx: sanitizeDatabaseText() & formatResourceContext()
      end
      Ctx-->>Ctrl: { success: true, context, recommendedResources }
      Ctrl->>AI: generateGeminiResponse({ message, history, systemInstruction, context })
      Note right of AI: Runtime: Google Gemini HTTPS API\nVitest: globalThis.__geminiMock
      AI-->>Ctrl: Generated reply text
      Ctrl->>Ctrl: cleanReplyForCardPresentation(reply, recommendedResources)
      Ctrl-->>FE: HTTP 200 { success: true, reply, recommendedResources }
    end
  end
  FE->>FE: Render reply via textContent & links via isSafeResourceUrl()
  FE-->>User: Display safe chat bubble & clickable resource cards
```

---

### 3.2 Administrator Authentication and Protected Resource Creation

**Purpose:** Traces administrator login, CSRF token issuance/rotation, session cookie handling, and authenticated `POST /api/resources` persistence with parameterized PostgreSQL queries.

```mermaid
sequenceDiagram
  autonumber
  actor Admin as Administrator Browser
  participant AuthR as routes/authRoutes.js
  participant AuthC as controllers/authController.js
  participant CSRF as middlewares/csrf.js
  participant AuthMW as middlewares/auth.js
  participant WebC as webRoutes.js / webController.js
  participant ApiC as controllers/apiController.js
  participant Model as models/resourceModel.js
  participant DB as PostgreSQL (pg.Pool)

  Admin->>AuthR: GET /admin/login
  AuthR->>CSRF: ensureCsrfToken() generates session.csrfToken
  AuthR->>AuthC: renderLogin()
  AuthC-->>Admin: HTML form with hidden _csrf token

  Admin->>AuthR: POST /admin/login { _csrf, username, password }
  AuthR->>AuthR: loginLimiter checks IP window (10 / 15 min)
  AuthR->>CSRF: requireCsrf() timingSafeEqual check
  AuthR->>AuthC: login()
  AuthC->>AuthMW: getAdminConfiguration()
  AuthC->>AuthC: bcrypt.compare(password, ADMIN_PASSWORD_HASH)
  AuthC->>AuthC: session.regenerate() -> set adminUser & rotate csrfToken
  AuthC-->>Admin: HTTP 302 Location: /manage (Set-Cookie httpOnly, sameSite=lax)

  Admin->>WebC: GET /manage
  WebC->>AuthMW: requireAdmin() checks session.adminUser
  WebC-->>Admin: webController.renderManagePage() renders views/manage.ejs (CSRF meta tag + manage.js)
  Admin->>ApiC: POST /api/resources (Cookie + X-CSRF-Token + JSON payload)
  ApiC->>AuthMW: requireAdmin() (checks session.adminUser)
  ApiC->>CSRF: requireCsrf() (timingSafeEqual X-CSRF-Token)
  ApiC->>ApiC: prepareResourcePayload() + validateResourcePayload()
  ApiC->>ApiC: Canonicalize difficulty (e.g. "  beginner  " -> "Beginner")
  ApiC->>Model: ResourceModel.create({ title, ..., description, url, analysisMetadata })
  Model->>Model: Trim string fields (preserving literal text like &lt;b&gt;tes&lt;/b&gt;)
  Model->>DB: INSERT INTO resources (...) VALUES ($1..$12::varchar, ...) RETURNING *
  DB-->>Model: Created row
  Model-->>ApiC: Created resource object
  ApiC-->>Admin: HTTP 201 { status: "success", data }
```

---

### 3.3 Security Testing Interaction (`tests/integration/week12Security.test.js`)

**Purpose:** Demonstrates how SSR's Week 12 Vitest + Supertest suite injects malicious payloads into real Express routes and verifies HTTP rejections, parameterized SQL bindings, EJS escaping, and security headers using mocked `db.pool` and `@google/genai` isolation guards.

```mermaid
sequenceDiagram
  autonumber
  participant Vitest as Vitest Runner
  participant Setup as tests/setup/test-setup.js
  participant Spec as tests/integration/week12Security.test.js
  participant Agent as Supertest Agent
  participant App as Express App (app.js)
  participant Sec as middlewares/securityHeaders.js
  participant ApiC as controllers/apiController.js
  participant WebC as controllers/webController.js
  participant Model as models/resourceModel.js
  participant MockDB as Mocked db.pool.query (Spy)

  Vitest->>Setup: Load test environment before suites
  Setup->>Setup: Replace @google/genai in require.cache with MockGoogleGenAI
  Setup->>MockDB: Spy on db.pool.query / pool.connect to block real DB calls

  %% SQL Injection Verification (Non-Paginated)
  Spec->>Agent: GET /api/resources?keyword=' OR '1'='1
  Agent->>App: Route to apiController.getAllResources()
  App->>Sec: Apply CSP, X-Content-Type-Options, X-Frame-Options, Referrer-Policy
  App->>ApiC: No page/limit query -> call ResourceModel.findAll({ keyword })
  ApiC->>Model: ResourceModel.findAll({ keyword: "' OR '1'='1" })
  Model->>MockDB: query("SELECT * FROM resources WHERE ... ILIKE $1 ORDER BY id ASC", ["%' OR '1'='1%"])
  MockDB-->>Model: mockResolvedValueOnce({ rows: [] })
  Model-->>ApiC: []
  ApiC-->>Spec: HTTP 200 [] (asserts 1 DB call, ILIKE $1, params == ["%' OR '1'='1%"])

  %% SQL Injection Verification (Paginated & Sort Injection)
  Spec->>Agent: GET /api/resources?page=1&limit=12&search=' OR '1'='1&sort=id DESC; DROP TABLE resources; --
  Agent->>ApiC: page/limit present -> call ResourceModel.findPage(pageFilters)
  ApiC->>Model: ResourceModel.findPage(pageFilters)
  Model->>MockDB: Call 1: SELECT COUNT(*) AS total ... ILIKE $1 (["%' OR '1'='1%"])
  MockDB-->>Model: { rows: [{ total: "0" }] }
  Model->>MockDB: Call 2: SELECT * FROM resources ... ILIKE $1 ORDER BY id ASC LIMIT $2 OFFSET $3 (["%' OR '1'='1%", 12, 0])
  MockDB-->>Model: { rows: [] }
  Model-->>ApiC: { rows: [], total: 0 }
  ApiC-->>Spec: HTTP 200 { data: [], pagination: { total: 0 } } (allowlist fallback to id ASC)

  %% Validation & ID Bypass Verification
  Spec->>Agent: GET /api/resources/1%3BDROP
  Agent->>ApiC: parsePositiveResourceId("1;DROP") fails /^\d+$/ check
  ApiC-->>Spec: HTTP 400 { status: "error", message } (MockDB not called)

  %% HTML Escaping & XSS Verification
  Spec->>Agent: GET /resources?keyword=&lt;b&gt;apa+gitu&lt;/b&gt;&subject=&lt;img src=x onerror=alert(1)&gt;
  Agent->>WebC: renderResourcesPage() escapes query params in views/resources.ejs
  WebC-->>Spec: HTTP 200 HTML with &lt;b&gt;apa gitu&lt;/b&gt; & &lt;img src=x onerror=alert(1)&gt; (no DB query in SSR view)
  Spec->>Agent: GET /assistant
  WebC-->>Spec: HTTP 200 with Content-Security-Policy, nosniff, DENY, no X-Powered-By
```

---

## 4. State Diagram

### 4.1 AI Resource Assessment Job & Queue Control Lifecycle

**Purpose:** Models the persistent state machine stored in PostgreSQL tables `resource_assessment_jobs` (`status` check constraint: `'pending'`, `'processing'`, `'completed'`, `'failed'`, `'cancelled'`) and `assessment_queue_control` (`paused`, `stop_reason`), driven by [`models/assessmentJobModel.js`](../../models/assessmentJobModel.js) and [`services/assessmentWorker.service.js`](../../services/assessmentWorker.service.js).

```mermaid
stateDiagram-v2
  [*] --> pending: enqueue(resourceIds) / resets queue paused = FALSE

  pending --> processing: claimNext(workerId) [queue unpaused & attempt_count < max_attempts]\nincrements attempt_count, sets locked_by & lock_expires_at
  pending --> cancelled: cancel(jobIds) or cancelAll()\n[status = 'pending' transitions immediately]
  pending --> failed: failStopRateLimit()\n[Gemini HTTP 429 pauses queue & fails all pending jobs]

  processing --> completed: analyzeResource() succeeds &\ncomplete() updates resources (analysis_status = 'approved')
  processing --> pending: fail() [retryable & attempt_count < max_attempts & queue active]\nOR recoverAbandoned() / claimNext() [lock expired & attempts remain]
  processing --> cancelled: complete() or fail() detects cancellation_requested = TRUE\nOR resource deleted / assessment_version changed
  processing --> failed: fail() [VALIDATION_ERROR or attempt_count >= max_attempts or queue paused]\nOR failStopRateLimit() [HTTP 429 rate_limit]

  failed --> pending: retry(jobId) by Admin [POST /api/assessments/jobs/:jobId/retry]\nresets attempt_count = 0 (when cancellation_requested = FALSE)

  completed --> [*]
  cancelled --> [*]
```

### State & Concurrency Guard Notes
- **Atomic Claiming:** `claimNext()` uses `FOR UPDATE SKIP LOCKED` inside a PostgreSQL transaction so up to `MAX_CONCURRENCY = 3` concurrent worker slots never double-claim the same `pending` job.
- **Cooperative Cancellation:** Calling `POST /api/assessments/jobs/cancel` or `cancel-all` transitions `pending` jobs to `cancelled` immediately, while setting `cancellation_requested = TRUE` on in-flight `processing` jobs so `complete()`/`fail()` discards Gemini output instead of overwriting `resources`.
- **Fail-Stop Rate Limit Protection:** When Gemini returns HTTP `429` (`RATE_LIMIT_ERROR`), `failStopRateLimit()` marks `assessment_queue_control.paused = TRUE` (`stop_reason = 'rate_limit'`) and transitions queued `pending` jobs to `failed` until an administrator retries or queues new jobs.
