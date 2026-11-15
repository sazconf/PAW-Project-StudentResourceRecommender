const express = require('express');
const {
  renderHomePage,
  renderResourcesPage,
  renderHistoryPage,
  renderManagePage,
  renderAssistantPage
} = require('../controllers/webController');
const { requireAdmin } = require('../middlewares/auth');

const router = express.Router();

router.get('/', renderHomePage);
router.get('/find-resources', (request, response) => {
  const queryIndex = request.originalUrl.indexOf('?');
  const suffix = queryIndex !== -1 ? request.originalUrl.slice(queryIndex) : '';
  return response.redirect(302, `/${suffix}`);
});
router.get('/resources', renderResourcesPage);
router.get('/catalogue', renderResourcesPage);
router.get('/history', renderHistoryPage);
router.get('/manage', requireAdmin, renderManagePage);
router.get('/manage-resources', requireAdmin, renderManagePage);
router.get('/assistant', renderAssistantPage);

module.exports = router;
