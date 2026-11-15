function isApiRequest(request) {
  return request.originalUrl.startsWith('/api');
}

function requireAdmin(request, response, next) {
  if (request.session && request.session.adminUser) return next();
  if (isApiRequest(request)) {
    return response.status(401).json({
      status: 'error',
      message: 'Administrator authentication is required.'
    });
  }
  return response.redirect('/admin/login');
}

function getAdminConfiguration() {
  return {
    username: process.env.ADMIN_USERNAME || '',
    passwordHash: process.env.ADMIN_PASSWORD_HASH || '',
    configured: Boolean(process.env.ADMIN_USERNAME && process.env.ADMIN_PASSWORD_HASH)
  };
}

module.exports = { requireAdmin, getAdminConfiguration };
