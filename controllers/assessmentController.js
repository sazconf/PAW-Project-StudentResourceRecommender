const ResourceModel = require('../models/resourceModel');
const AssessmentJobModel = require('../models/assessmentJobModel');
const { activateAssessmentWorker } = require('../services/assessmentWorker.service');

function parseIds(value, label = 'Resource IDs') {
  if (!Array.isArray(value)) throw new Error(`${label} must be an array.`);
  const ids = [...new Set(value.map((id) => Number(id)))];
  if (ids.length === 0 || ids.some((id) => !Number.isInteger(id) || id <= 0)) {
    throw new Error(`At least one valid ${label.replace(/s$/, '')} is required.`);
  }
  return ids;
}

async function queueAssessment(request, response, next) {
  try {
    if (!request.body || request.body.confirmed !== true) {
      return response.status(400).json({
        status: 'error',
        message: 'Assessment queueing requires explicit confirmation.'
      });
    }
    const mode = request.body.mode;
    if (!['all', 'unassessed', 'selected'].includes(mode)) {
      return response.status(400).json({ status: 'error', message: 'Invalid assessment mode.' });
    }
    const ids = mode === 'all'
      ? await ResourceModel.findAssessmentIds('all')
      : mode === 'unassessed'
        ? await ResourceModel.findAssessmentIds('unassessed')
        : parseIds(request.body.ids);
    if (mode === 'selected') {
      const existing = await ResourceModel.findExistingIds(ids);
      if (existing.length !== ids.length) {
        return response.status(400).json({ status: 'error', message: 'One or more selected resources do not exist.' });
      }
    }
    const result = await AssessmentJobModel.enqueue(ids, 'resource_metadata', request.session.adminUser);
    activateAssessmentWorker();
    return response.status(202).json({
      status: 'success',
      message: 'Assessment jobs queued.',
      data: { requested: ids.length, ...result }
    });
  } catch (error) {
    if (error.message && error.message.toLowerCase().includes('id')) {
      return response.status(400).json({ status: 'error', message: error.message });
    }
    return next(error);
  }
}

async function getAssessmentDashboard(request, response, next) {
  try {
    const [stats, processing, recent] = await Promise.all([
      AssessmentJobModel.getStats(),
      AssessmentJobModel.getCurrentProcessing(),
      AssessmentJobModel.getRecent(20)
    ]);
    const current = processing[0] || null;
    response.set('Cache-Control', 'no-store');
    return response.json({
      status: 'success',
      data: { stats, current, processing, recent }
    });
  } catch (error) {
    return next(error);
  }
}

async function retryAssessmentJob(request, response, next) {
  try {
    const jobId = Number(request.params.jobId);
    if (!Number.isInteger(jobId) || jobId <= 0) {
      return response.status(400).json({ status: 'error', message: 'Invalid assessment job ID.' });
    }
    const retried = await AssessmentJobModel.retry(jobId);
    if (!retried) {
      return response.status(404).json({ status: 'error', message: 'Failed assessment job was not found.' });
    }
    return response.json({ status: 'success', message: 'Assessment job queued for retry.' });
  } catch (error) {
    return next(error);
  }
}

async function cancelAssessmentJobs(request, response, next) {
  try {
    const ids = parseIds(request.body && request.body.jobIds, 'Assessment job IDs');
    const cancelled = await AssessmentJobModel.cancel(ids);
    return response.json({
      status: 'success',
      message: `${cancelled.length} assessment job(s) cancelled.`,
      data: { cancelled: cancelled.length }
    });
  } catch (error) {
    if (error.message.includes('ID')) {
      return response.status(400).json({ status: 'error', message: error.message });
    }
    return next(error);
  }
}

async function cancelAllAssessmentJobs(request, response, next) {
  try {
    if (!request.body || request.body.confirmed !== true) {
      return response.status(400).json({
        status: 'error',
        message: 'Stopping assessments requires explicit confirmation.'
      });
    }
    const cancelled = await AssessmentJobModel.cancelAll();
    const pending = cancelled.filter((job) => job.status === 'cancelled').length;
    const processing = cancelled.filter((job) => job.status === 'processing').length;
    return response.json({
      status: 'success',
      message: 'Assessment queue stopped. Pending jobs were cancelled and processing jobs received cancellation requests.',
      data: { pendingCancelled: pending, processingRequested: processing }
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  queueAssessment,
  getAssessmentDashboard,
  retryAssessmentJob,
  cancelAssessmentJobs,
  cancelAllAssessmentJobs
};
