const request = require('supertest');

function extractCsrfFromHtml(html) {
  const match = String(html || '').match(/name="_csrf"\s+value="([a-f0-9]+)"/i);
  if (!match) {
    throw new Error('Unable to extract CSRF token from HTML response.');
  }
  return match[1];
}

/**
 * Authenticate a Supertest agent as the test administrator and return
 * the rotated post-login CSRF token required for state-changing requests.
 */
async function loginAsAdmin(app, credentials = globalThis.__ssrTestAuth) {
  const agent = request.agent(app);

  const loginPageRes = await agent.get('/admin/login');
  if (loginPageRes.status !== 200) {
    throw new Error(`Expected 200 from GET /admin/login, got ${loginPageRes.status}`);
  }
  const preLoginCsrf = extractCsrfFromHtml(loginPageRes.text);

  const loginRes = await agent
    .post('/admin/login')
    .type('form')
    .send({
      _csrf: preLoginCsrf,
      username: credentials.username,
      password: credentials.password
    });

  if (loginRes.status !== 302 || loginRes.headers.location !== '/manage') {
    throw new Error(
      `Admin login failed: status=${loginRes.status}, location=${loginRes.headers.location}`
    );
  }

  const manageRes = await agent.get('/manage');
  if (manageRes.status !== 200) {
    throw new Error(`Expected 200 from GET /manage after login, got ${manageRes.status}`);
  }
  const csrfToken = extractCsrfFromHtml(manageRes.text);

  return { agent, csrfToken };
}

function createMockPgClient(queryImpl) {
  return {
    query: vi.fn(queryImpl),
    release: vi.fn()
  };
}

module.exports = {
  extractCsrfFromHtml,
  loginAsAdmin,
  createMockPgClient
};
