const crypto = require('crypto');

function ensureCsrfToken(request, response, next) {
  if (!request.session.csrfToken) {
    request.session.csrfToken = crypto.randomBytes(32).toString('hex');
  }
  response.locals.csrfToken = request.session.csrfToken;
  response.locals.adminUser = request.session.adminUser || null;
  return next();
}

function requireCsrf(request, response, next) {
  const supplied = request.get('x-csrf-token') || request.body && request.body._csrf;
  const expected = request.session && request.session.csrfToken;
  if (!supplied || !expected ||
      supplied.length !== expected.length ||
      !crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))) {
    return response.status(403).json({
      status: 'error',
      message: 'CSRF validation failed.'
    });
  }
  return next();
}

module.exports = { ensureCsrfToken, requireCsrf };
