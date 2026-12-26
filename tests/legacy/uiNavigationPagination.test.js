/**
 * Unified Landing Page, AI Search, Sidebar Admin Placement & Catalogue Pagination Tests
 *
 * Run with: node tests/legacy/uiNavigationPagination.test.js
 */

require('dotenv').config();

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const http = require('http');
const bcrypt = require('bcryptjs');

const resourceModelPath = require.resolve('../../models/resourceModel');
const geminiServicePath = require.resolve('../../services/gemini.service');
const originalResourceModel = require.cache[resourceModelPath];
const originalGeminiService = require.cache[geminiServicePath];

const MOCK_CATALOG = Array.from({ length: 30 }, (_, index) => {
  const id = index + 1;
  const isPython = id <= 5;
  const isNetwork = id > 5 && id <= 10;
  const subject = isPython
    ? 'Programming'
    : isNetwork
      ? 'Networking'
      : id % 2 === 0
        ? 'Cloud Computing'
        : 'Databases';
  return {
    id,
    title: isPython
      ? `Python Practical Guide ${id}`
      : isNetwork
        ? `Networking & Subnetting Lab ${id}`
        : `SSR Study Resource ${id}`,
    subject,
    keyword: isPython ? 'python, scripting, basics' : isNetwork ? 'networking, subnetting' : 'cloud, sql',
    difficulty: id % 3 === 0 ? 'Advanced' : id % 2 === 0 ? 'Intermediate' : 'Beginner',
    resource_type: id % 2 === 0 ? 'Course' : 'Article / Guide',
    description: isPython
      ? `Hands-on Python fundamentals and scripting exercises (module ${id}).`
      : `Structured learning resource ${id} covering ${subject}.`,
    url: `https://example.edu/resources/${id}`,
    analysis_status: 'approved',
    topics: [subject, isPython ? 'Python' : 'Core Concepts'],
    prerequisites: ['Basic digital literacy'],
    created_at: new Date(Date.UTC(2026, 0, id)).toISOString()
  };
});

function filterCatalog(filters = {}) {
  let rows = [...MOCK_CATALOG];
  const search = typeof filters.search === 'string' ? filters.search.trim().toLowerCase() : '';
  if (search) {
    rows = rows.filter((row) =>
      `${row.title} ${row.subject} ${row.keyword}`.toLowerCase().includes(search)
    );
  }
  if (filters.keyword) {
    const kw = filters.keyword.trim().toLowerCase();
    rows = rows.filter((row) =>
      `${row.title} ${row.description} ${row.keyword} ${row.subject}`.toLowerCase().includes(kw)
    );
  }
  if (filters.subject) {
    const sub = filters.subject.trim().toLowerCase();
    rows = rows.filter((row) => row.subject.toLowerCase() === sub);
  }
  if (filters.difficulty) {
    const diff = filters.difficulty.trim().toLowerCase();
    rows = rows.filter((row) => row.difficulty.toLowerCase() === diff);
  }
  if (filters.resourceType) {
    rows = rows.filter((row) => row.resource_type === filters.resourceType);
  }
  if (filters.analysisStatus) {
    rows = rows.filter((row) => row.analysis_status === filters.analysisStatus);
  }

  if (filters.sort === 'title') {
    rows.sort((a, b) => a.title.localeCompare(b.title));
  } else if (filters.sort === 'newest') {
    rows.sort((a, b) => b.id - a.id);
  }
  return rows;
}

require.cache[resourceModelPath] = {
  id: resourceModelPath,
  filename: resourceModelPath,
  loaded: true,
  exports: {
    findAll: async (filters = {}) => filterCatalog(filters),
    findPage: async (filters = {}) => {
      const rows = filterCatalog(filters);
      const limit = Math.min(Math.max(Number.parseInt(filters.limit, 10) || 10, 1), 100);
      const page = Math.max(Number.parseInt(filters.page, 10) || 1, 1);
      const offset = (page - 1) * limit;
      return {
        rows: rows.slice(offset, offset + limit),
        total: rows.length
      };
    },
    findById: async (id) => MOCK_CATALOG.find((item) => item.id === Number(id)) || null
  }
};

require.cache[geminiServicePath] = {
  id: geminiServicePath,
  filename: geminiServicePath,
  loaded: true,
  exports: {
    generateGeminiResponse: async () =>
      JSON.stringify({
        subject: 'Programming',
        topics: ['Python'],
        keywords: ['python', 'basics'],
        difficulty: 'Beginner',
        learning_goal: 'Learn Python basics'
      })
  }
};

[
  '../../services/queryUnderstanding.service',
  '../../services/resourceDiscovery.service',
  '../../controllers/apiController',
  '../../controllers/webController',
  '../../controllers/authController',
  '../../routes/apiRoutes',
  '../../routes/webRoutes',
  '../../routes/authRoutes',
  '../../app'
].forEach((mod) => {
  delete require.cache[require.resolve(mod)];
});

const app = require('../../app');

function httpRequest(server, method, reqPath, options = {}) {
  return new Promise((resolve, reject) => {
    const body = options.body !== undefined ? options.body : null;
    const headers = { ...(options.headers || {}) };
    if (body !== null && !headers['Content-Length']) {
      headers['Content-Length'] = Buffer.byteLength(body);
    }

    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: server.address().port,
        path: reqPath,
        method,
        headers
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => (data += chunk));
        res.on('end', () => {
          let json = null;
          try {
            json = JSON.parse(data);
          } catch {
            json = null;
          }
          resolve({ status: res.statusCode, headers: res.headers, text: data, json });
        });
      }
    );
    req.on('error', reject);
    if (body !== null) req.write(body);
    req.end();
  });
}

let passCount = 0;
let failCount = 0;

function assertTest(condition, name) {
  if (condition) {
    console.log(`  ✓ PASS: ${name}`);
    passCount += 1;
  } else {
    console.error(`  ✗ FAIL: ${name}`);
    failCount += 1;
  }
}

async function runTests() {
  const savedAdminUser = process.env.ADMIN_USERNAME;
  const savedAdminHash = process.env.ADMIN_PASSWORD_HASH;
  process.env.ADMIN_USERNAME = 'ui-admin-test';
  process.env.ADMIN_PASSWORD_HASH = await bcrypt.hash('secret-pass', 4);

  const server = app.listen(0);
  try {
    console.log('=== UI Optimization, Unified Home, Sidebar & Pagination Tests ===\n');

    console.log('[1] Unified Student Landing Page & Redundant Route Consolidation');
    const homeRes = await httpRequest(server, 'GET', '/');
    assertTest(homeRes.status === 200, 'GET / returns HTTP 200');
    assertTest(homeRes.text.includes('id="naturalSearchForm"'), 'Landing page renders primary AI Search form');
    assertTest(
      homeRes.text.includes('id="browseAllResourcesBtn"') && homeRes.text.includes('href="/resources"'),
      'Landing page displays Browse All Resources CTA linking to /resources'
    );
    assertTest(homeRes.text.includes('/js/home.js'), 'Landing page loads unified /js/home.js preview script');
    assertTest(
      !homeRes.text.includes('id="homeSubject"') && !homeRes.text.includes('id="resourceFilterForm"'),
      'Manual resource search form is removed from unified landing page'
    );
    assertTest(
      !homeRes.text.includes('id="homeRecommendations"') && !homeRes.text.includes('Recommended for You'),
      'Recommended Courses / Recommended for You section is removed from unified landing page'
    );

    const legacyFindRes = await httpRequest(server, 'GET', '/find-resources?keyword=subnetting');
    assertTest(
      legacyFindRes.status === 302 && legacyFindRes.headers.location === '/?keyword=subnetting',
      'Legacy /find-resources redirects to unified landing page preserving query string'
    );

    console.log('\n[2] Sidebar Separation & Bottom-Left Admin Entry');
    const navMatch = homeRes.text.match(/<nav class="sidebar-nav"[\s\S]*?<\/nav>/);
    const adminFooterMatch = homeRes.text.match(/<div class="sidebar-admin-footer"[\s\S]*?<\/aside>/);
    assertTest(Boolean(navMatch) && Boolean(adminFooterMatch), 'Sidebar has separate student nav and bottom-left admin footer');
    assertTest(
      !navMatch[0].includes('Manage Resources') && !navMatch[0].includes('>Home<'),
      'Student nav excludes duplicate Home link and Manage Resources'
    );
    assertTest(
      adminFooterMatch[0].includes('Manage Resources') && adminFooterMatch[0].includes('href="/manage"'),
      'Manage Resources sits inside .sidebar-admin-footer at bottom-left'
    );

    const manageDeniedRes = await httpRequest(server, 'GET', '/manage');
    assertTest(
      manageDeniedRes.status === 302 && manageDeniedRes.headers.location === '/admin/login',
      'Unauthenticated GET /manage redirects to /admin/login'
    );

    const loginPageRes = await httpRequest(server, 'GET', '/admin/login');
    const csrfMatch = loginPageRes.text.match(/name="_csrf"\s+value="([^"]+)"/);
    const setCookieHeader = loginPageRes.headers['set-cookie'];
    const cookieValue = Array.isArray(setCookieHeader) ? setCookieHeader[0].split(';')[0] : '';
    assertTest(Boolean(csrfMatch && cookieValue), 'Admin login page issues CSRF token and session cookie');

    const loginBody = new URLSearchParams({
      _csrf: csrfMatch[1],
      username: 'ui-admin-test',
      password: 'secret-pass'
    }).toString();
    const loginPostRes = await httpRequest(server, 'POST', '/admin/login', {
      body: loginBody,
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Cookie: cookieValue
      }
    });
    const adminCookie = Array.isArray(loginPostRes.headers['set-cookie'])
      ? loginPostRes.headers['set-cookie'][0].split(';')[0]
      : cookieValue;
    const manageAuthedRes = await httpRequest(server, 'GET', '/manage', {
      headers: { Cookie: adminCookie }
    });
    assertTest(
      manageAuthedRes.status === 200 && manageAuthedRes.text.includes('<h1>Manage Resources</h1>'),
      'Authenticated administrator can access /manage'
    );
    assertTest(
      manageAuthedRes.text.includes('/admin/logout') && manageAuthedRes.text.includes('ui-admin-test'),
      'Bottom-left admin panel displays signed-in admin controls when authenticated'
    );

    console.log('\n[3] Paginated Browse All Resources Page & State Preservation');
    const page1View = await httpRequest(server, 'GET', '/resources');
    assertTest(
      page1View.status === 200 &&
        page1View.text.includes('Browse All Resources') &&
        page1View.text.includes('id="cataloguePagination"'),
      'GET /resources renders dedicated Browse All Resources page with pagination bar'
    );
    const catalogueAliasView = await httpRequest(server, 'GET', '/catalogue?page=2');
    assertTest(
      catalogueAliasView.status === 200 && catalogueAliasView.text.includes('data-initial-page="2"'),
      'GET /catalogue?page=2 renders Browse All Resources preserving page=2'
    );
    const page3RefreshView = await httpRequest(server, 'GET', '/resources?page=3');
    assertTest(
      page3RefreshView.status === 200 && page3RefreshView.text.includes('data-initial-page="3"'),
      'Refreshing /resources?page=3 preserves current page 3'
    );
    const invalidPageView = await httpRequest(server, 'GET', '/resources?page=invalid');
    assertTest(
      invalidPageView.status === 200 && invalidPageView.text.includes('data-initial-page="1"'),
      'Invalid page query parameter falls back safely to page 1'
    );

    console.log('\n[4] Server-Side Pagination API & Empty/Clamped Handling');
    const apiPage1 = await httpRequest(server, 'GET', '/api/resources?page=1&limit=12&sort=newest');
    const apiPage2 = await httpRequest(server, 'GET', '/api/resources?page=2&limit=12&sort=newest');
    const apiPage3 = await httpRequest(server, 'GET', '/api/resources?page=3&limit=12&sort=newest');
    const apiClamped = await httpRequest(server, 'GET', '/api/resources?page=999&limit=12&sort=newest');
    const apiEmpty = await httpRequest(server, 'GET', '/api/resources?page=4&limit=12&search=nonexistent_xyz_999');

    assertTest(
      apiPage1.status === 200 &&
        apiPage1.json.data.length === 12 &&
        apiPage1.json.pagination.page === 1 &&
        apiPage1.json.pagination.total === 30 &&
        apiPage1.json.pagination.totalPages === 3,
      'Page 1 returns 12 resources with accurate total=30 and totalPages=3'
    );
    assertTest(
      apiPage2.json.data.length === 12 &&
        apiPage1.json.data[0].id !== apiPage2.json.data[0].id &&
        apiPage3.json.data.length === 6,
      'Pagination retrieves distinct resource sets across pages 1, 2, and 3'
    );
    assertTest(
      apiClamped.status === 200 &&
        apiClamped.json.pagination.page === 3 &&
        apiClamped.json.data.length === 6,
      'Out-of-range page=999 clamps gracefully to last valid page (page 3)'
    );
    assertTest(
      apiEmpty.status === 200 &&
        Array.isArray(apiEmpty.json.data) &&
        apiEmpty.json.data.length === 0 &&
        apiEmpty.json.pagination.total === 0 &&
        apiEmpty.json.pagination.totalPages === 0,
      'Empty search results return data=[], page=1, total=0, totalPages=0'
    );

    const apiKeywordPaged = await httpRequest(server, 'GET', '/api/resources?page=1&limit=12&keyword=python');
    assertTest(
      apiKeywordPaged.status === 200 && apiKeywordPaged.json.data.length === 5,
      'Paginated API supports keyword filter mapped to server-side search'
    );

    console.log('\n[5] AI Search Recommendation API & Preview-Limit Frontend Scripts');
    const aiSearchRes = await httpRequest(server, 'POST', '/api/recommendations', {
      body: JSON.stringify({ query: 'Learn Python basics' }),
      headers: { 'Content-Type': 'application/json' }
    });
    assertTest(
      aiSearchRes.status === 200 &&
        aiSearchRes.json.status === 'ok' &&
        Array.isArray(aiSearchRes.json.recommendedResources) &&
        aiSearchRes.json.recommendedResources.length > 0 &&
        aiSearchRes.json.recommendedResources.every((r) => /python/i.test(r.title)),
      'AI Search POST /api/recommendations returns grounded recommendedResources cards'
    );

    const homeJs = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'js', 'home.js'), 'utf8');
    const resourcesJs = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'js', 'resources.js'), 'utf8');
    assertTest(
      homeJs.includes('PREVIEW_LIMIT = 12') &&
        homeJs.includes('/api/resources?page=1&limit=${PREVIEW_LIMIT}') &&
        !homeJs.includes("fetch('/api/resources')"),
      'public/js/home.js loads bounded 12-item preview without loading entire catalogue'
    );
    assertTest(
      resourcesJs.includes('PAGE_SIZE = 12') &&
        resourcesJs.includes('/api/resources?${apiParams.toString()}') &&
        !resourcesJs.includes("fetch('/api/resources')"),
      'public/js/resources.js uses server-side paginated requests rather than unpaginated fetch'
    );

    console.log('\n[6] Frontend Script Execution (app.js, home.js, resources.js DOM logic)');
    const vm = require('vm');
    const makeEl = (id, tag = 'div') => {
      const attrs = {};
      const listeners = {};
      const el = {
        id,
        tagName: tag.toUpperCase(),
        value: '',
        textContent: '',
        innerHTML: '',
        hidden: false,
        disabled: false,
        dataset: {},
        options: [],
        add(opt) {
          this.options.push(opt);
        },
        classList: {
          add() {},
          remove() {},
          toggle() { return false; }
        },
        setAttribute(k, v) { attrs[k] = String(v); },
        getAttribute(k) { return attrs[k] || null; },
        hasAttribute(k) { return Object.prototype.hasOwnProperty.call(attrs, k); },
        removeAttribute(k) { delete attrs[k]; },
        addEventListener(type, fn) {
          listeners[type] = listeners[type] || [];
          listeners[type].push(fn);
        },
        scrollIntoView() {},
        focus() {},
        async trigger(type, eventObj = {}) {
          for (const fn of listeners[type] || []) {
            await fn({ preventDefault() {}, ...eventObj });
          }
        }
      };
      return el;
    };

    // Execute app.js + home.js
    const homeIds = {};
    [
      'mainSidebar', 'chatbotPanel', 'naturalSearchForm', 'naturalSearchQuery',
      'naturalSearchButton', 'naturalSearchSpinner', 'naturalSearchButtonText',
      'naturalSearchStatus', 'naturalSearchError', 'previewSectionEyebrow',
      'previewSectionHeading', 'resultCount', 'resetAiSearchBtn', 'resourceLoading',
      'resourceError', 'resourceResults', 'previewTotalNote'
    ].forEach((id) => { homeIds[id] = makeEl(id); });
    const topicChip = makeEl('', 'button');
    topicChip.setAttribute('data-ai-topic', 'Subnetting');
    const fetchedUrls = [];
    const appJs = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'js', 'app.js'), 'utf8');
    const homeSandbox = {
      console,
      URL,
      URLSearchParams,
      Option: function (text, value) { return { text, value }; },
      window: { location: { search: '', pathname: '/' } },
      localStorage: { getItem: () => '[]', setItem() {}, removeItem() {} },
      document: {
        getElementById: (id) => homeIds[id] || null,
        querySelector: () => null,
        querySelectorAll: (sel) => (sel.includes('topic-chip') ? [topicChip] : [])
      },
      fetch: async (url, opts) => {
        fetchedUrls.push({ url, method: (opts && opts.method) || 'GET' });
        if (String(url).startsWith('/api/resources?')) {
          return {
            ok: true,
            json: async () => ({
              data: MOCK_CATALOG.slice(0, 12),
              pagination: { page: 1, limit: 12, total: 30, totalPages: 3 }
            })
          };
        }
        return {
          ok: true,
          json: async () => ({
            status: 'ok',
            intent: { source: 'gemini' },
            recommendedResources: MOCK_CATALOG.slice(5, 8)
          })
        };
      }
    };
    vm.runInNewContext(appJs, homeSandbox);
    vm.runInNewContext(homeJs, homeSandbox);
    await new Promise((r) => setTimeout(r, 20));
    assertTest(
      fetchedUrls.some((f) => f.url === '/api/resources?page=1&limit=12&sort=newest') &&
        homeIds.resultCount.textContent.includes('Showing 12 of 30') &&
        (homeIds.resourceResults.innerHTML.match(/class="resource-card"/g) || []).length === 12,
      'home.js fetches page=1&limit=12 preview and renders 12 resource cards via shared card renderer'
    );
    homeIds.naturalSearchQuery.value = 'Networking basics';
    await homeIds.naturalSearchForm.trigger('submit');
    await new Promise((r) => setTimeout(r, 20));
    assertTest(
      homeIds.previewSectionHeading.textContent === 'Matched Learning Resources' &&
        (homeIds.resourceResults.innerHTML.match(/class="resource-card"/g) || []).length === 3 &&
        homeIds.resetAiSearchBtn.hidden === false,
      'home.js AI Search renders matched clickable resource cards and enables reset preview button'
    );

    // Execute app.js + resources.js
    const resIds = {};
    [
      'mainSidebar', 'chatbotPanel', 'cataloguePageRoot', 'resourceFilterForm',
      'resourceSubject', 'resourceKeyword', 'resourceDifficulty', 'sortResources',
      'resourceResults', 'resultCount', 'pageIndicator', 'resourceLoading',
      'resourceError', 'cataloguePagination', 'cataloguePaginationList', 'paginationSummary'
    ].forEach((id) => { resIds[id] = makeEl(id); });
    resIds.cataloguePageRoot.dataset.initialPage = '2';
    const historyCalls = [];
    const resFetchUrls = [];
    const resSandbox = {
      console,
      URL,
      URLSearchParams,
      Option: function (text, value) { return { text, value }; },
      localStorage: { getItem: () => '[]', setItem() {}, removeItem() {} },
      window: {
        location: { search: '?page=2', pathname: '/resources' },
        history: {
          pushState: (_s, _t, u) => historyCalls.push(['push', u]),
          replaceState: (_s, _t, u) => historyCalls.push(['replace', u])
        },
        addEventListener() {}
      },
      document: {
        getElementById: (id) => resIds[id] || null,
        querySelector: () => null,
        querySelectorAll: () => []
      },
      fetch: async (url) => {
        resFetchUrls.push(String(url));
        const parsed = new URL(`http://localhost${url}`);
        const page = Number(parsed.searchParams.get('page') || 1);
        const search = parsed.searchParams.get('search') || '';
        const rows = search ? [] : MOCK_CATALOG.slice((page - 1) * 12, page * 12);
        const total = search ? 0 : 30;
        return {
          ok: true,
          json: async () => ({
            data: rows,
            pagination: { page, limit: 12, total, totalPages: Math.ceil(total / 12) }
          })
        };
      }
    };
    vm.runInNewContext(appJs, resSandbox);
    vm.runInNewContext(resourcesJs, resSandbox);
    await new Promise((r) => setTimeout(r, 20));
    assertTest(
      resFetchUrls.some((u) => u.includes('page=2&limit=12')) &&
        resIds.resultCount.textContent.includes('13\u201324 of 30') &&
        resIds.paginationSummary.textContent === 'Page 2 of 3 (30 total resources)' &&
        resIds.cataloguePaginationList.innerHTML.includes('aria-current="page">2</button>'),
      'resources.js preserves page=2 from URL and renders page range, summary, and active page button'
    );
    await resIds.cataloguePaginationList.trigger('click', {
      target: {
        closest: () => ({
          disabled: false,
          getAttribute: () => '3'
        })
      }
    });
    await new Promise((r) => setTimeout(r, 20));
    assertTest(
      resIds.paginationSummary.textContent === 'Page 3 of 3 (30 total resources)' &&
        historyCalls.some((c) => c[0] === 'push' && c[1] === '/resources?page=3'),
      'Clicking page 3 updates URL state via pushState and renders page 3 items'
    );

    console.log('\n========================================');
    console.log(` UI Navigation & Pagination Tests: ${passCount} passed, ${failCount} failed`);
    console.log('========================================');
    if (failCount > 0) process.exitCode = 1;
  } finally {
    server.close();
    if (savedAdminUser === undefined) delete process.env.ADMIN_USERNAME;
    else process.env.ADMIN_USERNAME = savedAdminUser;
    if (savedAdminHash === undefined) delete process.env.ADMIN_PASSWORD_HASH;
    else process.env.ADMIN_PASSWORD_HASH = savedAdminHash;
    if (originalResourceModel) require.cache[resourceModelPath] = originalResourceModel;
    else delete require.cache[resourceModelPath];
    if (originalGeminiService) require.cache[geminiServicePath] = originalGeminiService;
    else delete require.cache[geminiServicePath];
  }
}

runTests().catch((error) => {
  console.error('Test runner error:', error);
  process.exitCode = 1;
});
