const bcrypt = require('bcryptjs');
const { getAdminConfiguration } = require('../middlewares/auth');

function renderLogin(request, response) {
  response.render('adminLogin', {
    pageTitle: 'Administrator Login',
    activePage: '',
    csrfToken: request.session.csrfToken,
    error: null
  });
}

async function login(request, response) {
  const { username, password } = request.body || {};
  const configuration = getAdminConfiguration();
  if (!configuration.configured) {
    return response.status(503).render('adminLogin', {
      pageTitle: 'Administrator Login',
      activePage: '',
      csrfToken: request.session.csrfToken,
      error: 'Administrator authentication is not configured. Set ADMIN_USERNAME and ADMIN_PASSWORD_HASH.'
    });
  }
  const valid = typeof username === 'string' &&
    typeof password === 'string' &&
    username === configuration.username &&
    await bcrypt.compare(password, configuration.passwordHash);
  if (!valid) {
    return response.status(401).render('adminLogin', {
      pageTitle: 'Administrator Login',
      activePage: '',
      csrfToken: request.session.csrfToken,
      error: 'Invalid administrator credentials.'
    });
  }
  request.session.regenerate((error) => {
    if (error) return response.status(500).render('adminLogin', {
      pageTitle: 'Administrator Login',
      activePage: '',
      csrfToken: '',
      error: 'Unable to start a secure session.'
    });
    request.session.adminUser = configuration.username;
    request.session.csrfToken = require('crypto').randomBytes(32).toString('hex');
    return response.redirect('/manage');
  });
}

function logout(request, response) {
  request.session.destroy(() => response.redirect('/admin/login'));
}

module.exports = { renderLogin, login, logout };
