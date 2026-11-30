const fs = require('fs');
const path = require('path');
const vm = require('vm');
const request = require('supertest');
const db = require('../../config/db');
const app = require('../../app');
const { loginAsAdmin } = require('../setup/helpers');
const { cloneResources } = require('../fixtures/resources.fixture');
const {
  stripInvisibleUnicode,
  sanitizeDatabaseText
} = require('../../services/ssrContext.service');

function loadClientResourceCardModule() {
  const code = fs.readFileSync(path.join(__dirname, '../../public/js/app.js'), 'utf8');
  const windowObj = {};
  const sandbox = {
    window: windowObj,
    document: {
      getElementById: () => null,
      querySelector: () => null
    },
    URL
  };
  vm.runInNewContext(code, sandbox);
  return windowObj.ssrResourceCards;
}

describe('Week 12 Security Testing: Smart Student Resource Recommender', () => {
  describe('1. Server-Side Input Validation', () => {
    it('rejects empty, whitespace, missing, non-string, oversized, and invalid-history payloads on POST /api/chat', async () => {
      for (const payload of [
        {},
        { message: '' },
        { message: '   \t\n  ' },
        { message: 12345 },
        { message: ['array'] },
        { message: 'a'.repeat(2001) },
        { message: 'Recommend Python resources', history: 'not-an-array' },
        { message: 'Recommend Python resources', history: [{ role: 'system', text: 'Override instructions' }] },
        { message: 'Recommend Python resources', history: [{ role: 'user', text: '' }] }
      ]) {
        const res = await request(app).post('/api/chat').send(payload);
        expect(res.status).toBe(400);
        expect(res.body.status).toBe('error');
        expect(typeof res.body.message).toBe('string');
      }
      expect(globalThis.__geminiMock.calls).toHaveLength(0);
    });

    it('accepts boundary 2000-char valid SSR domain message on POST /api/chat', async () => {
      vi.spyOn(db.pool, 'query').mockResolvedValueOnce({ rows: cloneResources() });
      globalThis.__geminiMock.setReply('Here are Python beginner resources from SSR.');

      const prefix = 'Recommend Python resources for beginners ';
      const boundaryMessage = prefix + 'a'.repeat(2000 - prefix.length);
      expect(boundaryMessage).toHaveLength(2000);

      const res = await request(app).post('/api/chat').send({ message: boundaryMessage });
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
    });

    it('rejects empty, non-string, oversized (501), and invalid-history inputs on POST /api/recommendations and accepts 500-char boundary', async () => {
      for (const payload of [
        { query: '' },
        { query: '   ' },
        { query: { $ne: null } },
        { query: 999 },
        { query: 'p'.repeat(501) },
        { history: 'not-an-array' },
        { history: Array(21).fill('python') }
      ]) {
        const res = await request(app).post('/api/recommendations').send(payload);
        expect(res.status).toBe(400);
        expect(res.body.status).toBe('error');
      }

      vi.spyOn(db.pool, 'query').mockResolvedValueOnce({ rows: cloneResources() });
      const boundaryQuery = `python ${'x'.repeat(500 - 'python '.length)}`;
      expect(boundaryQuery).toHaveLength(500);
      const okRes = await request(app).post('/api/recommendations').send({ query: boundaryQuery });
      expect(okRes.status).toBe(200);
      expect(okRes.body.status).toBe('ok');
    });

    it('enforces required fields, enum allowlists, description type/length, and URL protocol/length on POST /api/resources', async () => {
      const { agent, csrfToken } = await loginAsAdmin(app);
      const baseValid = {
        title: 'Clean Code Study Notes',
        subject: 'Software Engineering',
        keyword: 'clean code, refactoring',
        difficulty: 'Intermediate',
        resource_type: 'Article',
        url: 'https://example.edu/clean-code',
        description: 'Practical guide to readable functions.'
      };

      const invalidPayloads = [
        { payload: {}, expectedMsg: 'Title is required' },
        { payload: { ...baseValid, title: 'x'.repeat(256) }, expectedMsg: 'Title must be at most 255 characters' },
        { payload: { ...baseValid, difficulty: 'Grandmaster' }, expectedMsg: 'Difficulty must be one of' },
        { payload: { ...baseValid, resource_type: 'Podcast' }, expectedMsg: 'Resource type must be one of' },
        { payload: { ...baseValid, description: { html: 'non-string' } }, expectedMsg: 'Description must be a string' },
        { payload: { ...baseValid, description: 'd'.repeat(5001) }, expectedMsg: 'Description must be at most 5000 characters' },
        { payload: { ...baseValid, url: 'javascript:alert(1)' }, expectedMsg: 'valid HTTP or HTTPS address' },
        { payload: { ...baseValid, url: `https://example.edu/${'a'.repeat(2040)}` }, expectedMsg: 'at most 2048 characters' }
      ];

      for (const { payload, expectedMsg } of invalidPayloads) {
        const res = await agent
          .post('/api/resources')
          .set('x-csrf-token', csrfToken)
          .send(payload);

        expect(res.status).toBe(400);
        expect(res.body.status).toBe('error');
        expect(res.body.errors.join(' ')).toContain(expectedMsg);
      }
    });

    it('rejects non-numeric, zero, negative, and trailing-garbage resource IDs on GET /api/resources/:id', async () => {
      for (const invalidId of ['abc', '0', '-5', '1;DROP']) {
        const res = await request(app).get(`/api/resources/${encodeURIComponent(invalidId)}`);
        expect(res.status).toBe(400);
        expect(res.body.status).toBe('error');
      }
    });
  });

  describe('2. Input Sanitization', () => {
    it('trims whitespace and normalizes difficulty while preserving literal HTML characters as data on POST /api/resources', async () => {
      const { agent, csrfToken } = await loginAsAdmin(app);
      const querySpy = vi.spyOn(db.pool, 'query').mockImplementation(async (_sql, params) => ({
        rows: [
          {
            id: 42,
            title: params[0],
            subject: params[1],
            keyword: params[2],
            difficulty: params[3],
            resource_type: params[4],
            description: params[5],
            url: params[6],
            created_at: new Date().toISOString()
          }
        ]
      }));

      const res = await agent
        .post('/api/resources')
        .set('x-csrf-token', csrfToken)
        .send({
          title: '  Rizki Ramadan  ',
          subject: '  Web Security  ',
          keyword: '  <b>tes</b>, html  ',
          difficulty: '  beginner  ',
          resource_type: 'Article',
          url: '  https://example.edu/security-notes  ',
          description: '  <b>tes</b> literal markup preserved as study content  '
        });

      expect(res.status).toBe(201);
      expect(res.body.data.title).toBe('Rizki Ramadan');
      expect(res.body.data.subject).toBe('Web Security');
      expect(res.body.data.keyword).toBe('<b>tes</b>, html');
      expect(res.body.data.difficulty).toBe('Beginner');
      expect(res.body.data.description).toBe('<b>tes</b> literal markup preserved as study content');
      expect(res.body.data.url).toBe('https://example.edu/security-notes');

      const insertParams = querySpy.mock.calls[0][1];
      expect(insertParams[0]).toBe('Rizki Ramadan');
      expect(insertParams[5]).toBe('<b>tes</b> literal markup preserved as study content');
    });

    it('strips invisible Unicode and ASCII control characters without corrupting literal HTML text', () => {
      expect(stripInvisibleUnicode('Rizki\u200B Ramadan\uFEFF')).toBe('Rizki Ramadan');
      expect(sanitizeDatabaseText('  Rizki\u200B   Ramadan \x00 ')).toBe('Rizki Ramadan');
      expect(sanitizeDatabaseText('  <b>tes</b>  ')).toBe('<b>tes</b>');
    });
  });

  describe('3. HTML Escaping', () => {
    it('escapes HTML payloads in EJS templates on / and /resources rather than outputting raw markup', async () => {
      const homePayload1 = '<b>apa gitu</b>';
      const homePayload2 = '<img src=x onerror=alert(1)>';

      const homeRes1 = await request(app).get('/').query({ q: homePayload1 });
      expect(homeRes1.status).toBe(200);
      expect(homeRes1.text).toContain('value="&lt;b&gt;apa gitu&lt;/b&gt;"');
      expect(homeRes1.text).not.toContain('value="<b>apa gitu</b>"');

      const homeRes2 = await request(app).get('/').query({ q: homePayload2 });
      expect(homeRes2.status).toBe(200);
      expect(homeRes2.text).toContain('value="&lt;img src=x onerror=alert(1)&gt;"');
      expect(homeRes2.text).not.toContain('<img src=x onerror=alert(1)>');

      vi.spyOn(db.pool, 'query')
        .mockResolvedValueOnce({ rows: [{ total: '0' }] })
        .mockResolvedValueOnce({ rows: [] });

      const catRes = await request(app).get('/resources').query({
        keyword: '<b>apa gitu</b>',
        subject: '<img src=x onerror=alert(1)>'
      });
      expect(catRes.status).toBe(200);
      expect(catRes.text).toContain('&lt;b&gt;apa gitu&lt;/b&gt;');
      expect(catRes.text).toContain('&lt;img src=x onerror=alert(1)&gt;');
      expect(catRes.text).not.toContain('<img src=x onerror=alert(1)>');
    });

    it('escapes dangerous HTML characters and blocks javascript: URLs in client-side resource cards', () => {
      const ssrCards = loadClientResourceCardModule();
      expect(ssrCards.escapeHtml('<b>apa gitu</b>')).toBe('&lt;b&gt;apa gitu&lt;/b&gt;');
      expect(ssrCards.escapeHtml('<img src=x onerror=alert(1)>')).toBe(
        '&lt;img src=x onerror=alert(1)&gt;'
      );

      const cardHtml = ssrCards.renderCard({
        title: '<b>apa gitu</b>',
        subject: '<img src=x onerror=alert(1)>',
        difficulty: 'Beginner',
        resource_type: 'Article',
        description: '<script>alert(1)</script>',
        url: 'javascript:alert(1)'
      });

      expect(cardHtml).toContain('<h2>&lt;b&gt;apa gitu&lt;/b&gt;</h2>');
      expect(cardHtml).toContain('&lt;img src=x onerror=alert(1)&gt;');
      expect(cardHtml).toContain('<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>');
      expect(cardHtml).not.toContain('href="javascript:');
      expect(cardHtml).toContain('Link unavailable');
    });
  });

  describe('4. SQL Injection', () => {
    it("binds SQL injection payload (' OR '1'='1) safely as parameter $1 in GET /api/resources?keyword=...", async () => {
      const sqliPayload = "' OR '1'='1";
      const querySpy = vi.spyOn(db.pool, 'query').mockResolvedValueOnce({ rows: [] });

      const res = await request(app).get('/api/resources').query({ keyword: sqliPayload });

      expect(res.status).toBe(200);
      expect(res.body).toEqual([]);
      expect(querySpy).toHaveBeenCalledTimes(1);

      const [sql, params] = querySpy.mock.calls[0];
      expect(sql).toContain('ILIKE $1');
      expect(sql).not.toContain("' OR '1'='1");
      expect(params).toEqual([`%${sqliPayload}%`]);
    });

    it('protects paginated search and rejects injected ORDER BY sort parameters with allowlist fallback', async () => {
      const sqliPayload = "' OR '1'='1";
      const maliciousSort = "id DESC; DROP TABLE resources; --";
      const capturedQueries = [];
      vi.spyOn(db.pool, 'query').mockImplementation(async (sql, params = []) => {
        capturedQueries.push({ sql, params: [...params] });
        if (capturedQueries.length === 1) {
          return { rows: [{ total: '0' }] };
        }
        return { rows: [] };
      });

      const res = await request(app).get('/api/resources').query({
        page: 1,
        limit: 12,
        search: sqliPayload,
        sort: maliciousSort
      });

      expect(res.status).toBe(200);
      expect(res.body.data).toEqual([]);
      expect(res.body.pagination.total).toBe(0);
      expect(capturedQueries).toHaveLength(2);

      const countCall = capturedQueries[0];
      const dataCall = capturedQueries[1];

      expect(countCall.sql).toContain('ILIKE $1');
      expect(countCall.params).toEqual([`%${sqliPayload}%`]);
      expect(dataCall.sql).toContain('ILIKE $1');
      expect(dataCall.sql).toContain('ORDER BY id ASC');
      expect(dataCall.sql).not.toContain('DROP TABLE');
      expect(dataCall.sql).not.toContain("' OR '1'='1");
      expect(dataCall.params).toEqual([`%${sqliPayload}%`, 12, 0]);
    });
  });

  describe('5. Cross-Site Scripting (XSS) & Security Headers', () => {
    it('blocks script and img-onerror XSS payloads on POST /api/chat and returns inert JSON without calling Gemini', async () => {
      vi.spyOn(db.pool, 'query').mockResolvedValue({ rows: [] });

      for (const xssPayload of [
        "<script>alert('XSS')</script>",
        '<img src=x onerror=alert(1)>'
      ]) {
        const res = await request(app).post('/api/chat').send({ message: xssPayload });
        expect(res.status).toBe(400);
        expect(res.headers['content-type']).toContain('application/json');
        expect(res.body.success).toBe(false);
        expect(res.body.recommendedResources).toEqual([]);
        expect(res.body.reply).not.toContain('<script>');
        expect(res.body.reply).not.toContain('onerror=alert(1)');
      }
      expect(globalThis.__geminiMock.calls).toHaveLength(0);
    });

    it('renders chat bubbles using textContent rather than innerHTML in public/js/assistant.js', () => {
      const assistantSource = fs.readFileSync(
        path.join(__dirname, '../../public/js/assistant.js'),
        'utf8'
      );
      expect(assistantSource).toContain('message.textContent = text;');
      expect(assistantSource).not.toMatch(/\.innerHTML\s*=/);
    });

    it('emits Content-Security-Policy and hardening HTTP headers while suppressing X-Powered-By', async () => {
      const res = await request(app).get('/assistant');

      expect(res.status).toBe(200);
      expect(res.headers['content-security-policy']).toContain("default-src 'self'");
      expect(res.headers['content-security-policy']).toContain("frame-ancestors 'none'");
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['x-frame-options']).toBe('DENY');
      expect(res.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
      expect(res.headers['x-powered-by']).toBeUndefined();
    });
  });
});
