const assert = require('assert');
const bcrypt = require('bcryptjs');
const { ensureCsrfToken, requireCsrf } = require('../../middlewares/csrf');
const { requireAdmin } = require('../../middlewares/auth');
const { login } = require('../../controllers/authController');

async function runTests() {
  const hash = await bcrypt.hash('correct-password', 4);
  process.env.ADMIN_USERNAME = 'admin-test';
  process.env.ADMIN_PASSWORD_HASH = hash;

  const session = {};
  const response = {
    locals: {},
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    redirect(path) { this.redirected = path; return this; }
  };
  let called = false;
  ensureCsrfToken({ session }, response, () => { called = true; });
  assert(called && response.locals.csrfToken);

  let nextCalled = false;
  requireCsrf({
    session,
    get: (name) => name === 'x-csrf-token' ? response.locals.csrfToken : undefined,
    body: {}
  }, response, () => { nextCalled = true; });
  assert(nextCalled);

  const denied = {};
  requireAdmin({ session: {}, originalUrl: '/api/resources' }, {
    status(code) { denied.statusCode = code; return this; },
    json(body) { denied.body = body; }
  }, () => {});
  assert.strictEqual(denied.statusCode, 401);

  let regenerated = false;
  const loginResponse = {
    redirected: null,
    redirect(path) { this.redirected = path; },
    status() { return this; },
    render() { throw new Error('Expected valid credentials to redirect.'); }
  };
  await login({
    body: { username: 'admin-test', password: 'correct-password' },
    session: {
      regenerate(callback) {
        regenerated = true;
        callback(null);
      }
    }
  }, loginResponse);
  assert(regenerated);
  assert.strictEqual(loginResponse.redirected, '/manage');

  delete process.env.ADMIN_USERNAME;
  delete process.env.ADMIN_PASSWORD_HASH;
  console.log('Authentication and CSRF tests: passed');
}

runTests().catch((error) => {
  console.error('Authentication and CSRF tests: failed', error);
  process.exitCode = 1;
});
