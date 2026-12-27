const express = require('express');
const { requireAdmin } = require('../middlewares/auth');
const { requireCsrf } = require('../middlewares/csrf');
const {
  queueAssessment,
  getAssessmentDashboard,
  retryAssessmentJob,
  cancelAssessmentJobs,
  cancelAllAssessmentJobs
} = require('../controllers/assessmentController');
const {
  getStatus,
  getMetrics,
  getAllResources,
  getResourceStats,
  exportResourcesBackup,
  getResourceById,
  analyzeResource,
  createResource,
  updateResource,
  deleteResource,
  receiveImportFile,
  previewResourceImport,
  confirmResourceImport,
  getSelectionCount,
  bulkDeleteResources,
  getPersonalizedRecommendations,
  getProducts
} = require('../controllers/apiController');

const router = express.Router();

// Health check & performance metrics
router.get('/status', getStatus);
router.get('/metrics', getMetrics);

// Resource REST API (CRUD operations)
router.get('/resources', getAllResources);
router.get('/resources/stats', requireAdmin, getResourceStats);
router.get('/resources/export', requireAdmin, exportResourcesBackup);
router.post('/resources/import/preview', requireAdmin, requireCsrf, receiveImportFile, previewResourceImport);
router.post('/resources/import/confirm', requireAdmin, requireCsrf, receiveImportFile, confirmResourceImport);
router.post('/resources/selection/count', requireAdmin, requireCsrf, getSelectionCount);
router.post('/resources/bulk-delete', requireAdmin, requireCsrf, bulkDeleteResources);
router.get('/resources/:id', getResourceById);
router.post('/resources/analyze', requireAdmin, requireCsrf, analyzeResource);
router.post('/resources', requireAdmin, requireCsrf, createResource);
router.put('/resources/:id', requireAdmin, requireCsrf, updateResource);
router.delete('/resources/:id', requireAdmin, requireCsrf, deleteResource);
router.get('/assessments/dashboard', requireAdmin, getAssessmentDashboard);
router.post('/assessments/queue', requireAdmin, requireCsrf, queueAssessment);
router.post('/assessments/jobs/:jobId/retry', requireAdmin, requireCsrf, retryAssessmentJob);
router.post('/assessments/jobs/cancel', requireAdmin, requireCsrf, cancelAssessmentJobs);
router.post('/assessments/jobs/cancel-all', requireAdmin, requireCsrf, cancelAllAssessmentJobs);

// Backward-compatible alias
router.get('/produk', getProducts);

// Recommendations endpoint
router.post('/recommendations', getPersonalizedRecommendations);

module.exports = router;
