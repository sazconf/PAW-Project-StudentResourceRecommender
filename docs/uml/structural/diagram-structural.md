# Structural UML Diagrams — Smart Student Resource Recommender (SSR)

This document describes the static module architecture, component boundaries, repository package organization, runtime/test deployment topology, and concrete runtime object snapshots of the **Smart Student Resource Recommender (SSR)** based strictly on the verified codebase.

> **Entry Point Note:** SSR boots directly from [`app.js`](../../../app.js) (`"main": "app.js"` in [`package.json`](../../../package.json)); there is no separate `server.js` file. CommonJS modules export function collections (controllers, middlewares, services, routes), two ES6 static model classes (`ResourceModel`, `AssessmentJobModel`), and two custom `Error` subclasses (`QueryUnderstandingError`, `ResourceAnalysisError`).

---

## 1.1 Class and Module Diagram

**Purpose:** Maps SSR's core CommonJS modules, classes, key exported functions/methods, security utilities, and PostgreSQL persistence entities using accurate JavaScript module stereotypes rather than invented OOP classes.

```mermaid
classDiagram
  direction TB

  class ExpressApp {
    <<ExpressApp>>
    +disable(xPoweredBy)
    +use(securityHeaders)
    +use(session)
    +use(ensureCsrfToken)
    +use(expressJson16kb)
    +use(expressUrlencoded)
    +use(expressStaticPublic)
    +use(requestLogger)
    +use(adminPath, authRoutes)
    +use(rootPath, webRoutes)
    +use(apiPath, apiRoutes)
    +use(apiPath, chatRoutes)
    +use(errorHandler)
  }

  class securityHeaders {
    <<MiddlewareModule>>
    +CONTENT_SECURITY_POLICY : string
    +securityHeaders(req, res, next) void
  }
  note for securityHeaders "CSP allows unsafe-inline for layoutEnd.ejs ssrFetch and manage.ejs styles"

  class authMiddleware {
    <<MiddlewareModule>>
    +requireAdmin(req, res, next) void
    +getAdminConfiguration() Object
  }

  class csrfMiddleware {
    <<MiddlewareModule>>
    +ensureCsrfToken(req, res, next) void
    +requireCsrf(req, res, next) void
  }

  class chatValidation {
    <<MiddlewareModule>>
    +MAX_MESSAGE_LENGTH : number = 2000
    +MAX_HISTORY_TURNS : number = 10
    +validateChatMessage(req, res, next) void
  }

  class errorHandler {
    <<MiddlewareModule>>
    +errorHandler(err, req, res, next) void
  }

  class requestLogger {
    <<MiddlewareModule>>
    +requestLogger(req, res, next) void
  }

  class apiController {
    <<ControllerModule>>
    +getStatus(req, res, next) Promise
    +getAllResources(req, res, next) Promise
    +getResourceStats(req, res, next) Promise
    +getResourceById(req, res, next) Promise
    +analyzeResource(req, res, next) Promise
    +createResource(req, res, next) Promise
    +updateResource(req, res, next) Promise
    +deleteResource(req, res, next) Promise
    +exportResourcesBackup(req, res, next) Promise
    +previewResourceImport(req, res, next) Promise
    +confirmResourceImport(req, res, next) Promise
    +getSelectionCount(req, res, next) Promise
    +bulkDeleteResources(req, res, next) Promise
    +getPersonalizedRecommendations(req, res, next) Promise
    -validateResourcePayload(body) Array
    -prepareResourcePayload(body) Object
    -parsePositiveResourceId(rawId) NumberOrNull
  }

  class chatController {
    <<ControllerModule>>
    +handleChat(req, res) Promise
    +cleanReplyForCardPresentation(reply, resources) string
  }

  class authController {
    <<ControllerModule>>
    +renderLogin(req, res) void
    +login(req, res) Promise
    +logout(req, res) void
  }

  class assessmentController {
    <<ControllerModule>>
    +queueAssessment(req, res, next) Promise
    +getAssessmentDashboard(req, res, next) Promise
    +retryAssessmentJob(req, res, next) Promise
    +cancelAssessmentJobs(req, res, next) Promise
    +cancelAllAssessmentJobs(req, res, next) Promise
  }

  class webController {
    <<ControllerModule>>
    +renderHomePage(req, res, next) void
    +renderResourcesPage(req, res, next) void
    +renderHistoryPage(req, res, next) void
    +renderManagePage(req, res, next) void
    +renderAssistantPage(req, res, next) void
  }

  class ResourceModel {
    <<ModelClass>>
    +findAll(filters) Promise
    +findPage(filters) Promise
    +getStats() Promise
    +findAssessmentIds(mode) Promise
    +findExistingIds(ids) Promise
    +findIdentityMatches(titles, urls) Promise
    +findIds(filters) Promise
    +findById(id) Promise
    +create(resourceData) Promise
    +insertImportRows(client, rows) Promise
    +updateAnalysisMetadata(client, id, version, meta) Promise
    +update(id, resourceData) Promise
    +delete(id) Promise
    +deleteMany(client, ids) Promise
  }

  class AssessmentJobModel {
    <<ModelClass>>
    +enqueue(resourceIds, type, by) Promise
    +getStats() Promise
    +getRecent(limit) Promise
    +getCurrentProcessing() Promise
    +recoverAbandoned() Promise
    +pauseOnStartup() Promise
    +claimNext(workerId) Promise
    +complete(job, metadata, workerId) Promise
    +fail(job, error, workerId, retryable, delayMs) Promise
    +failStopRateLimit(job, workerId) Promise
    +retry(jobId) Promise
    +cancel(jobIds) Promise
    +cancelAll() Promise
    +isCancellationRequested(jobId) Promise
    +runIfQueueActive(jobId, workerId, fn) Promise
  }

  class ssrGuardrailsService {
    <<ServiceModule>>
    +checkSSRQuestion(message, history) Promise
    +detectPromptInjection(message) boolean
    +classifyChatIntent(message, history) Object
    +isDisallowedOffTopicRequest(message) Object
    +buildOutOfScopeReply(message, opts) string
  }

  class ssrContextService {
    <<ServiceModule>>
    +getSSRContext(message, options) Promise
    +retrieveRelevantResources(query, opts) Promise
    +formatResourceContext(resources, opts) Object
    +stripInvisibleUnicode(value) string
    +sanitizeDatabaseText(value, maxLen) string
    +sanitizeDatabaseUrl(value) string
  }

  class queryUnderstandingService {
    <<ServiceModule>>
    +interpretLearningQuery(query, opts) Promise
    +validateQuery(query) string
    +validateIntent(intent) Object
    +fallbackIntent(query) Object
  }

  class QueryUnderstandingError {
    <<ErrorClass>>
    +type : string
    +message : string
  }

  class resourceDiscoveryService {
    <<ServiceModule>>
    +discoverResources(query, opts) Promise
    +scoreResource(resource, intent) Object
    +recommendationReason(res, rank, intent) string
    +approvedMetadata(resource) Object
  }

  class resourceAnalysisService {
    <<ServiceModule>>
    +analyzeResource(input, opts) Promise
    +validateResourceInput(input) Object
    +validateAnalysisOutput(output) Object
  }

  class ResourceAnalysisError {
    <<ErrorClass>>
    +type : string
    +message : string
  }

  class resourceImportService {
    <<ServiceModule>>
    +prepareImport(file, mapping, model) Promise
    +buildBackupWorkbookBuffer(resources) Promise
    +parseUpload(file) Promise
    +mapRows(parsed, mapping) Object
  }

  class assessmentWorkerService {
    <<ServiceModule>>
    +startAssessmentWorker() Promise
    +activateAssessmentWorker() void
    +stopAssessmentWorker() Promise
    +processOne(workerId) Promise
    +getWorkerState() Object
  }

  class geminiService {
    <<ServiceModule>>
    +DEFAULT_TIMEOUT_MS : number = 30000
    +generateGeminiResponse(options) Promise
  }

  class recommendationService {
    <<UtilModule>>
    +getRecommendations(history, resources) Array
    +getSampleResources() Array
  }

  class dbConfig {
    <<ConfigModule>>
    +pool : Pool
    +query(text, params) Promise
    +testConnection() Promise
  }

  class geminiConfig {
    <<ConfigModule>>
    +GEMINI_MODEL : string
    +validateConfig() void
    +createGeminiClient() Object
  }

  ExpressApp --> securityHeaders
  ExpressApp --> csrfMiddleware
  ExpressApp --> errorHandler
  ExpressApp --> requestLogger
  ExpressApp --> apiController
  ExpressApp --> chatController
  ExpressApp --> authController
  ExpressApp --> assessmentController
  ExpressApp --> webController

  apiController --> authMiddleware
  apiController --> csrfMiddleware
  apiController --> ResourceModel
  apiController --> resourceDiscoveryService
  apiController --> resourceAnalysisService
  apiController --> resourceImportService
  apiController --> recommendationService

  chatController --> chatValidation
  chatController --> ssrGuardrailsService
  chatController --> ssrContextService
  chatController --> geminiService

  authController --> authMiddleware
  assessmentController --> AssessmentJobModel
  assessmentController --> ResourceModel
  assessmentController --> assessmentWorkerService

  ssrGuardrailsService --> ssrContextService
  ssrContextService --> ResourceModel
  ssrContextService --> resourceDiscoveryService
  ssrContextService --> queryUnderstandingService

  resourceDiscoveryService --> queryUnderstandingService
  resourceDiscoveryService --> ResourceModel
  queryUnderstandingService --> geminiService
  queryUnderstandingService --> QueryUnderstandingError : throws
  resourceAnalysisService --> geminiService
  resourceAnalysisService --> ResourceAnalysisError : throws
  assessmentWorkerService --> AssessmentJobModel
  assessmentWorkerService --> ResourceModel
  assessmentWorkerService --> resourceAnalysisService

  geminiService --> geminiConfig
  ResourceModel --> dbConfig
  AssessmentJobModel --> dbConfig
```

---

## 1.2 Object Diagram

**Purpose:** Captures a concrete runtime snapshot of SSR domain objects, session state, PostgreSQL entity rows, and assessment queue instances during an active AI chat lookup and completed metadata assessment—complementing the abstract module structure in Section 1.1 above.

```mermaid
classDiagram
  direction TB

  class chatReq1["chatReq1 : ChatRequest"] {
    <<Object>>
    +message = Recommend beginner Python courses
    +historyTurns = 0
  }

  class guardResult1["guardResult1 : GuardrailDecision"] {
    <<Object>>
    +allowed = true
    +intent = resource_lookup
    +shouldFetchResources = true
  }

  class intent1["intent1 : LearningIntent"] {
    <<Object>>
    +source = gemini
    +subject = Programming
    +difficulty = Beginner
    +keywords = python, programming
  }

  class resource101["resource101 : Resource"] {
    <<Object>>
    +id = 101
    +title = Python for Everybody
    +subject = Programming
    +difficulty = Beginner
    +resource_type = Course
    +analysis_status = approved
    +analysis_confidence = 0.94
    +assessment_version = 1
  }

  class chatResp1["chatResp1 : ChatResponse"] {
    <<Object>>
    +success = true
    +recommendedCount = 5
    +promptTokenCount = 1388
    +totalTokenCount = 1618
  }

  class adminSession1["adminSession1 : ExpressSession"] {
    <<Object>>
    +adminUser = admin
    +csrfToken = 64-hex-token
    +cookieHttpOnly = true
    +cookieSameSite = lax
  }

  class job42["job42 : AssessmentJob"] {
    <<Object>>
    +id = 42
    +resource_id = 101
    +assessment_type = resource_metadata
    +status = completed
    +attempt_count = 1
    +max_attempts = 3
    +requested_by = admin
    +cancellation_requested = false
  }

  class queueCtrl1["queueCtrl1 : AssessmentQueueControl"] {
    <<Object>>
    +id = 1
    +paused = false
    +stop_reason = null
  }

  chatReq1 -- guardResult1 : validated by checkSSRQuestion
  guardResult1 -- intent1 : interpreted for search
  intent1 -- resource101 : matches PostgreSQL catalog row
  resource101 -- chatResp1 : included in recommendedResources
  adminSession1 -- job42 : enqueued by authenticated admin
  job42 -- resource101 : assesses resource id 101
  queueCtrl1 -- job42 : governs worker claiming
```

### Runtime Object Snapshot Notes
- **How it complements the Class and Module Diagram:** While Section 1.1 models SSR's static modules, classes (`ResourceModel`, `AssessmentJobModel`), and method signatures, this Object Diagram illustrates concrete named instances (`objectName : Type`) and attribute values populated during runtime execution—grounded directly against [`database/schema.sql`](../../../database/schema.sql), [`controllers/chatController.js`](../../../controllers/chatController.js), and [`services/gemini.service.js`](../../../services/gemini.service.js).

---

## 1.3 Component Diagram

**Purpose:** Illustrates SSR's runtime components across the browser client, Express HTTP/middleware tier, business services, models, PostgreSQL, Google Gemini API, and the isolated Vitest/Supertest security testing layer.

```mermaid
flowchart TB
  subgraph Client["Browser / Client Component"]
    EJSViews["Rendered EJS Pages\n(home, resources, assistant, history, manage, adminLogin)"]
    ClientJS["Client Scripts\n(app.js ssrResourceCards, home.js, resources.js,\nassistant.js, history.js, manage.js, ssrFetch)"]
    LocalStore["Browser localStorage\n(Recent AI & catalogue searches)"]
    EJSViews --> ClientJS
    ClientJS --> LocalStore
  end

  subgraph ExpressApp["Node.js / Express 5 Application (app.js)"]
    subgraph MW["Global Middleware Pipeline (app.js Registration Order)"]
      Step1["1. securityHeaders.js\n(CSP with 'unsafe-inline', nosniff, DENY, Referrer-Policy)"]
      Step2["2. express-session\n(httpOnly, sameSite=lax, secure in production)"]
      Step3["3. csrf.js: ensureCsrfToken\n(Populates session.csrfToken & res.locals)"]
      Step4["4. express.json(16kb) -> express.urlencoded -> express.static(public)"]
      Step5["5. requestLogger.js\n(Logs method, url, statusCode on finish)"]
      Step1 --> Step2 --> Step3 --> Step4 --> Step5
    end

    subgraph Routers["Mounted Routers & Route-Specific Guards (app.js lines 41-44)"]
      RAuth["/admin -> authRoutes.js\n(loginLimiter, ensureCsrfToken, requireCsrf)"]
      RWeb["/ -> webRoutes.js\n(requireAdmin on /manage & /manage-resources)"]
      RApi["/api -> apiRoutes.js\n(requireAdmin, requireCsrf, receiveImportFile)"]
      RChat["/api -> chatRoutes.js\n(validateChatMessage on POST /api/chat)"]
    end

    ErrMW["errorHandler.js\n(Post-route JSON/HTML error boundary in app.js line 46)"]

    subgraph Controllers["Controllers"]
      CWeb["webController.js"]
      CAuth["authController.js"]
      CApi["apiController.js"]
      CAssess["assessmentController.js"]
      CChat["chatController.js"]
    end

    subgraph Services["Services & Ranking Utils"]
      SGuard["ssrGuardrails.service.js"]
      SCtx["ssrContext.service.js"]
      SDisc["resourceDiscovery.service.js"]
      SQU["queryUnderstanding.service.js"]
      SAnaly["resourceAnalysis.service.js"]
      SImp["resourceImport.service.js"]
      SGem["gemini.service.js"]
      SWork["assessmentWorker.service.js"]
      URec["utils/recommendationService.js"]
    end

    subgraph Models["Data Access Models"]
      MRes["ResourceModel\n(Parameterized $1..$N SQL)"]
      MJob["AssessmentJobModel\n(FOR UPDATE SKIP LOCKED)"]
    end

    Step5 --> RAuth
    Step5 --> RWeb
    Step5 --> RApi
    Step5 --> RChat
    RWeb --> CWeb
    RAuth --> CAuth
    RApi --> CApi
    RApi --> CAssess
    RChat --> CChat
    Controllers -->|"next(err)"| ErrMW

    CApi --> SDisc
    CApi --> SAnaly
    CApi --> SImp
    CApi --> URec
    CApi --> MRes

    CAssess --> MJob
    CAssess --> MRes
    CAssess --> SWork

    CChat --> SGuard
    CChat --> SCtx
    CChat --> SGem

    SGuard --> SCtx
    SCtx --> SDisc
    SCtx --> SQU
    SCtx --> MRes
    SDisc --> SQU
    SDisc --> MRes
    SQU --> SGem
    SAnaly --> SGem
    SWork --> SAnaly
    SWork --> MJob
    SWork --> MRes
  end

  subgraph External["External Persistence & Cloud AI (Real Runtime)"]
    PG[("PostgreSQL\nstudent_resource_recommender\n(config/db.js pg.Pool)")]
    Gemini["Google Gemini API\n(@google/genai via config/gemini.js)"]
  end

  subgraph TestSuite["Automated Testing & Security Verification (tests/)"]
    Vitest["Vitest + Supertest Runner\n(tests/unit/*, tests/integration/*,\nweek12Security.test.js)"]
    Setup["tests/setup/test-setup.js\n(Mocks @google/genai in require.cache;\nblocks unmocked db.pool.query/connect)"]
    Vitest --> Setup
  end

  ClientJS -->|"HTTP / JSON + X-CSRF-Token + Session Cookie"| MW
  MRes -->|"Parameterized SQL (pg.Pool)"| PG
  MJob -->|"Transactional SQL (pg.Pool)"| PG
  SGem -->|"HTTPS REST/SDK"| Gemini
  Vitest -.->|"In-process Supertest HTTP calls"| ExpressApp
```

---

## 1.4 Deployment Diagram

**Purpose:** Depicts the runtime deployment topology and explicitly separates live external runtime dependencies (PostgreSQL and Google Gemini API) from the isolated local testing environment used by Vitest/Supertest and headless browser verification.

```mermaid
flowchart LR
  subgraph UserNode["Client Node (Student / Admin Browser)"]
    Browser["Web Browser\n- Renders EJS HTML\n- Executes public/js/*.js + ssrFetch\n- Persists history in localStorage"]
  end

  subgraph CDNNode["Public CDN"]
    JsDelivr["cdn.jsdelivr.net\nBootstrap 5.3.3 JS/CSS & Bootstrap Icons\n(Allowed by CSP script-src, style-src, font-src)"]
  end

  subgraph AppNode["Application Server Node (Node.js Runtime)"]
    ExpressSrv["Node.js Process (node app.js)\nExpress 5 HTTP Server (PORT=3000)\n- securityHeaders + session + CSRF\n- SSR EJS Engine & Static Assets\n- REST & Chat Controllers"]
    Worker["In-Process Worker\nassessmentWorker.service.js\n(Polls assessment queue, concurrency <= 3)"]
    ExpressSrv --- Worker
  end

  subgraph DBNode["PostgreSQL Server Node"]
    Postgres[("PostgreSQL (Port 5432)\nDatabase: student_resource_recommender\nTables:\n- resources\n- resource_assessment_jobs\n- assessment_queue_control")]
  end

  subgraph CloudAI["External Cloud Service"]
    GeminiCloud["Google Gemini API (HTTPS)\nModel: process.env.GEMINI_MODEL\n(default fallback: gemini-3.5-flash-lite in config/gemini.js)\nSDK: @google/genai"]
  end

  subgraph TestNode["Isolated Test & Verification Environment (NODE_ENV=test)"]
    TestRunner["Vitest v5.1.2 + Supertest + Edge CDP\n(npx vitest run --coverage)"]
    Mocks["tests/setup/test-setup.js\n- MockGoogleGenAI replaces @google/genai\n- vi.spyOn(db.pool) blocks live DB writes"]
    TestRunner --- Mocks
  end

  Browser <-->|"HTTP / HTTPS\nCookies (httpOnly, sameSite=lax) + X-CSRF-Token"| ExpressSrv
  Browser <-->|"HTTPS (CDN Assets)"| CDNNode
  ExpressSrv <-->|"TCP 5432 / pg.Pool (max 20)\nParameterized SQL $1..$N"| Postgres
  Worker <-->|"TCP 5432 / FOR UPDATE SKIP LOCKED"| Postgres
  ExpressSrv <-->|"HTTPS / API Key Auth\n(Chat & Query Understanding)"| GeminiCloud
  Worker <-->|"HTTPS / API Key Auth\n(Batch Resource Analysis)"| GeminiCloud
  TestRunner -.->|"In-process Express app requests\n(Zero live DB / Gemini calls)"| ExpressSrv
```

### Runtime & CSP Security Notes
- **Content Security Policy Scope & Limitations:** [`middlewares/securityHeaders.js`](../../../middlewares/securityHeaders.js) currently configures:
  - `script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net`
  - `style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net`
  - Plus `default-src 'self'`, `font-src 'self' https://cdn.jsdelivr.net data:`, `img-src 'self' data: https:`, `connect-src 'self'`, `frame-ancestors 'none'`, `base-uri 'self'`, and `form-action 'self'`.
  - Because `'unsafe-inline'` is present in both `script-src` and `style-src` (required for the inline `window.ssrFetch` CSRF helper in [`views/partials/layoutEnd.ejs`](../../../views/partials/layoutEnd.ejs#L5-L15) and inline `style="..."` attributes in [`views/manage.ejs`](../../../views/manage.ejs)), this policy acts as a **baseline defense** rather than a strict nonce/hash CSP. Strict XSS defense therefore depends on server-side validation, EJS `<%= %>` escaping, `escapeHtml()`, `safeExternalUrl()`, and `message.textContent`.
- **Database & AI Isolation in Automated Tests:** During `npm run test:all` / `npx vitest run --coverage`, [`tests/setup/test-setup.js`](../../../tests/setup/test-setup.js) intercepts `@google/genai` in Node's `require.cache` and stubs `db.pool.query` / `db.pool.connect` to throw if any test forgets to provide a mock, protecting both the PostgreSQL development database and Gemini API quota.

---

## Appendix: Package Diagram

**Purpose:** Shows the actual directory structure and `require()` dependency flow between packages in the repository without adding hypothetical layers.

```mermaid
flowchart LR
  PkgRoot["Root (app.js, package.json, vitest.config.js)"]
  PkgRoutes["routes/\n(webRoutes, authRoutes, apiRoutes, chatRoutes)"]
  PkgMW["middlewares/\n(securityHeaders, auth, csrf,\nchatValidation, errorHandler, requestLogger)"]
  PkgCtrl["controllers/\n(webController, authController, apiController,\nassessmentController, chatController)"]
  PkgSvc["services/\n(ssrGuardrails, ssrContext, queryUnderstanding,\nresourceDiscovery, resourceAnalysis, resourceImport,\ngemini, assessmentWorker)"]
  PkgModel["models/\n(resourceModel, assessmentJobModel)"]
  PkgUtil["utils/\n(recommendationService, *SystemInstruction)"]
  PkgCfg["config/\n(db, gemini, telegram)"]
  PkgDB["database/\n(initDb.js, schema.sql, seed.sql, migrations/)"]
  PkgUI["views/ & public/\n(EJS templates, public/css, public/js)"]
  PkgTests["tests/\n(unit, integration, legacy, setup, fixtures)"]
  PkgDocs["tugas/ & uml/\n(week11-tugas.md, week12-tugas.md,\nbehavior/, structural/)"]

  PkgRoot --> PkgRoutes
  PkgRoot --> PkgMW
  PkgRoot --> PkgSvc
  PkgRoot --> PkgUI

  PkgRoutes --> PkgMW
  PkgRoutes --> PkgCtrl

  PkgCtrl --> PkgMW
  PkgCtrl --> PkgSvc
  PkgCtrl --> PkgModel
  PkgCtrl --> PkgUtil

  PkgSvc --> PkgModel
  PkgSvc --> PkgCfg
  PkgSvc --> PkgUtil

  PkgModel --> PkgCfg
  PkgDB -.->|"Defines schema & seed"| PkgModel

  PkgTests -.->|"Imports & tests with mocked config"| PkgRoot
  PkgTests -.-> PkgCtrl
  PkgTests -.-> PkgSvc
  PkgTests -.-> PkgModel
  PkgTests -.-> PkgMW
```
