const request = require('supertest');
const db = require('../../config/db');
const app = require('../../app');
const { extractCsrfFromHtml } = require('../setup/helpers');

describe('Integration: Authentication & Authorization (Supertest)', () => {
  it('blocks unauthenticated access to /manage and protected /api/resources & /api/assessments endpoints', async () => {
    const webRes = await request(app).get('/manage');
    expect(webRes.status).toBe(302);
    expect(webRes.headers.location).toBe('/admin/login');

    const protectedGets = ['/api/resources/stats', '/api/resources/export', '/api/assessments/dashboard'];
    for (const path of protectedGets) {
      const res = await request(app).get(path);
      expect(res.status).toBe(401);
      expect(res.body).toEqual({
        status: 'error',
        message: 'Administrator authentication is required.'
      });
    }

    const protectedPost = await request(app).post('/api/resources').send({ title: 'Unauthorized' });
    expect(protectedPost.status).toBe(401);
  });

  it('rejects login without CSRF token and rejects invalid administrator credentials', async () => {
    const agent = request.agent(app);

    const noCsrfRes = await agent
      .post('/admin/login')
      .type('form')
      .send({ username: 'admin', password: 'wrong' });
    expect(noCsrfRes.status).toBe(403);

    const loginPage = await agent.get('/admin/login');
    expect(loginPage.status).toBe(200);
    const csrfToken = extractCsrfFromHtml(loginPage.text);

    const badPassRes = await agent
      .post('/admin/login')
      .type('form')
      .send({ _csrf: csrfToken, username: 'admin', password: 'IncorrectPassword!' });
    expect(badPassRes.status).toBe(401);
    expect(badPassRes.text).toContain('Invalid administrator credentials.');

    // Unauthenticated session still cannot access /manage
    const manageAfterFail = await agent.get('/manage');
    expect(manageAfterFail.status).toBe(302);
    expect(manageAfterFail.headers.location).toBe('/admin/login');
  });

  it('fails closed with HTTP 503 when administrator env config is missing', async () => {
    const savedUser = process.env.ADMIN_USERNAME;
    const agent = request.agent(app);
    const loginPage = await agent.get('/admin/login');
    const csrfToken = extractCsrfFromHtml(loginPage.text);

    delete process.env.ADMIN_USERNAME;
    try {
      const res = await agent
        .post('/admin/login')
        .type('form')
        .send({ _csrf: csrfToken, username: 'admin', password: globalThis.__ssrTestAuth.password });
      expect(res.status).toBe(503);
      expect(res.text).toContain('Administrator authentication is not configured');
    } finally {
      process.env.ADMIN_USERNAME = savedUser;
    }
  });

  it('authenticates valid credentials, rotates session/CSRF, grants protected access, and invalidates session on logout', async () => {
    vi.spyOn(db.pool, 'query').mockResolvedValue({
      rows: [{ total: 5, assessed: 4, unassessed: 1 }]
    });

    const agent = request.agent(app);
    const loginPage = await agent.get('/admin/login');
    const preLoginCsrf = extractCsrfFromHtml(loginPage.text);

    const loginRes = await agent
      .post('/admin/login')
      .type('form')
      .send({
        _csrf: preLoginCsrf,
        username: globalThis.__ssrTestAuth.username,
        password: globalThis.__ssrTestAuth.password
      });
    expect(loginRes.status).toBe(302);
    expect(loginRes.headers.location).toBe('/manage');

    const manageRes = await agent.get('/manage');
    expect(manageRes.status).toBe(200);
    const postLoginCsrf = extractCsrfFromHtml(manageRes.text);
    expect(postLoginCsrf).not.toBe(preLoginCsrf);

    const statsRes = await agent.get('/api/resources/stats');
    expect(statsRes.status).toBe(200);
    expect(statsRes.body.total).toBe(5);

    const logoutRes = await agent
      .post('/admin/logout')
      .type('form')
      .send({ _csrf: postLoginCsrf });
    expect(logoutRes.status).toBe(302);
    expect(logoutRes.headers.location).toBe('/admin/login');

    const manageAfterLogout = await agent.get('/manage');
    expect(manageAfterLogout.status).toBe(302);
    expect(manageAfterLogout.headers.location).toBe('/admin/login');
  });
});
