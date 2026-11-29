const request = require('supertest');
const db = require('../../config/db');
const app = require('../../app');
const { cloneResources } = require('../fixtures/resources.fixture');

function mockPoolQueryWithCatalog(catalog = cloneResources()) {
  return vi.spyOn(db.pool, 'query').mockImplementation(async (sql, params = []) => {
    const normalizedSql = String(sql).replace(/\s+/g, ' ').trim();

    if (normalizedSql.startsWith('SELECT NOW()')) {
      return {
        rows: [{ current_time: '2026-11-29T00:00:00.000Z', database: 'ssr_test_mock' }]
      };
    }

    if (normalizedSql.startsWith('SELECT COUNT(*) AS total FROM resources')) {
      let filtered = [...catalog];
      let idx = 0;
      if (normalizedSql.includes('ILIKE')) {
        const term = String(params[idx++] || '').replace(/%/g, '').toLowerCase();
        filtered = filtered.filter((r) =>
          [r.title, r.subject, r.keyword].some((v) => String(v || '').toLowerCase().includes(term))
        );
      }
      if (normalizedSql.includes('LOWER(subject) = LOWER')) {
        const subj = String(params[idx++] || '').toLowerCase();
        filtered = filtered.filter((r) => String(r.subject || '').toLowerCase() === subj);
      }
      if (normalizedSql.includes('LOWER(difficulty) = LOWER')) {
        const diff = String(params[idx++] || '').toLowerCase();
        filtered = filtered.filter((r) => String(r.difficulty || '').toLowerCase() === diff);
      }
      return { rows: [{ total: String(filtered.length) }] };
    }

    if (normalizedSql.includes('FROM resources WHERE id = $1')) {
      const targetId = Number(params[0]);
      const match = catalog.find((r) => r.id === targetId);
      return { rows: match ? [match] : [] };
    }

    if (normalizedSql.startsWith('SELECT * FROM resources')) {
      let filtered = [...catalog];
      let idx = 0;
      if (normalizedSql.includes('LOWER(subject) = LOWER')) {
        const subj = String(params[idx++] || '').toLowerCase();
        filtered = filtered.filter((r) => String(r.subject || '').toLowerCase() === subj);
      }
      if (normalizedSql.includes('LOWER(difficulty) = LOWER')) {
        const diff = String(params[idx++] || '').toLowerCase();
        filtered = filtered.filter((r) => String(r.difficulty || '').toLowerCase() === diff);
      }
      if (normalizedSql.includes('ILIKE')) {
        const term = String(params[idx++] || '').replace(/%/g, '').toLowerCase();
        filtered = filtered.filter((r) =>
          [r.title, r.description, r.keyword, r.subject].some((v) =>
            String(v || '').toLowerCase().includes(term)
          )
        );
      }
      if (normalizedSql.includes('LIMIT $')) {
        const limit = Number(params[params.length - 2]);
        const offset = Number(params[params.length - 1]);
        filtered = filtered.slice(offset, offset + limit);
      }
      return { rows: filtered };
    }

    return { rows: [] };
  });
}

describe('Integration: Resource API & Discovery (Supertest)', () => {
  it('GET /api/status returns health status and database check result', async () => {
    mockPoolQueryWithCatalog();
    const res = await request(app).get('/api/status');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.database).toMatchObject({
      connected: true,
      database: 'ssr_test_mock'
    });
  });

  it('GET /api/resources supports filtering, sorting, and DB fallback resilience', async () => {
    mockPoolQueryWithCatalog();
    const res = await request(app)
      .get('/api/resources')
      .query({ difficulty: 'Beginner', sort: 'title' });

    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body.length).toBe(3);
    expect(res.body.every((r) => r.difficulty === 'Beginner')).toBe(true);

    // Simulate temporary DB error -> graceful sample data fallback
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(db.pool, 'query').mockRejectedValueOnce(new Error('DB connection lost'));
    const fallbackRes = await request(app).get('/api/resources');
    expect(fallbackRes.status).toBe(200);
    expect(Array.isArray(fallbackRes.body)).toBe(true);
    expect(fallbackRes.body.length).toBeGreaterThan(0);
  });

  it('GET /api/resources handles pagination structure, out-of-range page clamping, invalid bounds, and empty search', async () => {
    mockPoolQueryWithCatalog();

    const page1 = await request(app).get('/api/resources').query({ page: 1, limit: 2 });
    expect(page1.status).toBe(200);
    expect(page1.body.data).toHaveLength(2);
    expect(page1.body.pagination).toEqual({
      page: 1,
      limit: 2,
      total: 5,
      totalPages: 3
    });

    const pageOutOfRange = await request(app).get('/api/resources').query({ page: 99, limit: 2 });
    expect(pageOutOfRange.status).toBe(200);
    expect(pageOutOfRange.body.pagination.page).toBe(3);
    expect(pageOutOfRange.body.data).toHaveLength(1);

    const invalidBounds = await request(app).get('/api/resources').query({ page: -4, limit: 500 });
    expect(invalidBounds.status).toBe(200);
    expect(invalidBounds.body.pagination.page).toBe(1);
    expect(invalidBounds.body.pagination.limit).toBe(100);

    const emptySearch = await request(app)
      .get('/api/resources')
      .query({ page: 1, limit: 12, keyword: 'nonexistent_topic_xyz' });
    expect(emptySearch.status).toBe(200);
    expect(emptySearch.body).toEqual({
      data: [],
      pagination: { page: 1, limit: 12, total: 0, totalPages: 0 }
    });
  });

  it('GET /api/resources/:id validates IDs and returns 200 or 404 accurately', async () => {
    mockPoolQueryWithCatalog();

    const found = await request(app).get('/api/resources/2');
    expect(found.status).toBe(200);
    expect(found.body.title).toBe('Python for Absolute Beginners');

    const missing = await request(app).get('/api/resources/999');
    expect(missing.status).toBe(404);
    expect(missing.body.status).toBe('error');

    for (const badId of ['abc', '0', '-5']) {
      const bad = await request(app).get(`/api/resources/${badId}`);
      expect(bad.status).toBe(400);
      expect(bad.body.status).toBe('error');
    }
  });

  it('POST /api/recommendations handles AI Search queries (with mocked Gemini) and history payloads', async () => {
    mockPoolQueryWithCatalog();
    globalThis.__geminiMock.setReply(
      JSON.stringify({
        subject: 'Programming',
        topics: ['Python Basics'],
        keywords: ['python', 'loops'],
        difficulty: 'Beginner',
        learning_goal: 'Learn Python from beginner level'
      })
    );

    const aiSearchRes = await request(app)
      .post('/api/recommendations')
      .send({ query: 'Learn Python from beginner level' });
    expect(aiSearchRes.status).toBe(200);
    expect(aiSearchRes.body.status).toBe('ok');
    expect(aiSearchRes.body.recommendedResources.length).toBeGreaterThan(0);
    expect(aiSearchRes.body.recommendedResources[0].title).toBe('Python for Absolute Beginners');

    const badQueryRes = await request(app).post('/api/recommendations').send({ query: '   ' });
    expect(badQueryRes.status).toBe(400);

    const badHistoryRes = await request(app)
      .post('/api/recommendations')
      .send({ history: 'not-an-array' });
    expect(badHistoryRes.status).toBe(400);
  });

  it('renders unified web discovery pages and consolidates /find-resources', async () => {
    const homeRes = await request(app).get('/');
    expect(homeRes.status).toBe(200);
    expect(homeRes.text).toContain('AI Search');

    const redirectRes = await request(app).get('/find-resources?q=sql');
    expect(redirectRes.status).toBe(302);
    expect(redirectRes.headers.location).toBe('/?q=sql');

    const plainRedirectRes = await request(app).get('/find-resources');
    expect(plainRedirectRes.status).toBe(302);
    expect(plainRedirectRes.headers.location).toBe('/');

    const resourcesPage = await request(app).get('/resources?page=2');
    expect(resourcesPage.status).toBe(200);
    expect(resourcesPage.text).toContain('Browse All Resources');

    const assistantPage = await request(app).get('/assistant');
    expect(assistantPage.status).toBe(200);
    expect(assistantPage.text).toContain('AI Assistant');

    const historyPage = await request(app).get('/history');
    expect(historyPage.status).toBe(200);
    expect(historyPage.text).toContain('Search History');
  });
});
