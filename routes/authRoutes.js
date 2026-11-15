const express = require('express');
const rateLimit = require('express-rate-limit');
const { renderLogin, login, logout } = require('../controllers/authController');
const { ensureCsrfToken, requireCsrf } = require('../middlewares/csrf');

const router = express.Router();
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { status: 'error', message: 'Too many login attempts. Try again later.' }
});

router.get('/login', renderLogin);
router.post('/login', loginLimiter, ensureCsrfToken, requireCsrf, login);
router.post('/logout', ensureCsrfToken, requireCsrf, logout);

module.exports = router;
