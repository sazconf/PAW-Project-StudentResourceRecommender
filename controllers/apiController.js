const ResourceModel = require('../models/resourceModel');
const { testConnection, pool } = require('../config/db');
const multer = require('multer');
const {
  getRecommendations,
  getSampleResources
} = require('../utils/recommendationService');
const {
  analyzeResource: analyzeResourceInput,
  validateAnalysisOutput,
  ResourceAnalysisError,
  ALLOWED_RESOURCE_TYPES: ANALYSIS_RESOURCE_TYPES
} = require('../services/resourceAnalysis.service');
const {
  discoverResources
} = require('../services/resourceDiscovery.service');
const {
  QueryUnderstandingError
} = require('../services/queryUnderstanding.service');
const {
  MAX_BACKUP_FILE_BYTES,
  exportResourcesToXlsx,
  prepareImport,
  normalizeTitle,
  normalizeUrl
} = require('../services/resourceImport.service');
const { notifyResourceCreated, sanitizeTelegramError } = require('../services/telegram.service');
const { getMetricsSummary } = require('../services/metrics.service');

const ALLOWED_DIFFICULTIES = ['Beginner', 'Intermediate', 'Advanced', 'Unknown'];
const ALLOWED_RESOURCE_TYPES = [
  'Video Tutorial',
  'Article / Guide',
  'Interactive Lab',
  'Documentation',
  'Book / eBook',
  'Course',
  ...ANALYSIS_RESOURCE_TYPES
];
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_BACKUP_FILE_BYTES, files: 1 }
});

function receiveImportFile(request, response, next) {
  upload.single('file')(request, response, (error) => {
    if (error) {
      return response.status(400).json({
        status: 'error',
        message: error instanceof multer.MulterError
          ? error.message
          : 'The uploaded file could not be processed.'
      });
    }
    return next();
  });
}

/**
 * Validate resource payload.
 * @param {Object} body
 * @returns {string[]} Array of validation error messages.
 */
function validateResourcePayload(body) {
  const errors = [];
  const { title, subject, keyword, difficulty, resource_type, url, description } = body || {};

  if (!title || typeof title !== 'string' || !title.trim()) {
    errors.push('Title is required and must be non-empty.');
  } else if (title.trim().length > 255) {
    errors.push('Title must be at most 255 characters.');
  }

  if (!subject || typeof subject !== 'string' || !subject.trim()) {
    errors.push('Subject is required and must be non-empty.');
  } else if (subject.trim().length > 100) {
    errors.push('Subject must be at most 100 characters.');
  }

  if (!keyword || typeof keyword !== 'string' || !keyword.trim()) {
    errors.push('Keyword / topic is required.');
  } else if (keyword.trim().length > 255) {
    errors.push('Keyword must be at most 255 characters.');
  }

  if (!difficulty || typeof difficulty !== 'string' || !difficulty.trim()) {
    errors.push('Difficulty is required.');
  } else {
    const matchesDifficulty = ALLOWED_DIFFICULTIES.some(
      (d) => d.toLowerCase() === difficulty.trim().toLowerCase()
    );
    if (!matchesDifficulty) {
      errors.push(`Difficulty must be one of: ${ALLOWED_DIFFICULTIES.join(', ')}.`);
    }
  }

  if (!resource_type || typeof resource_type !== 'string' || !resource_type.trim()) {
    errors.push('Resource type is required.');
  } else if (!ALLOWED_RESOURCE_TYPES.includes(resource_type.trim())) {
    errors.push(`Resource type must be one of: ${ALLOWED_RESOURCE_TYPES.join(', ')}.`);
  }

  if (description !== undefined && description !== null) {
    if (typeof description !== 'string') {
      errors.push('Description must be a string.');
    } else if (description.trim().length > 5000) {
      errors.push('Description must be at most 5000 characters.');
    }
  }

  if (!url || typeof url !== 'string' || !url.trim()) {
    errors.push('Resource URL is required.');
  } else {
    const trimmedUrl = url.trim();
    if (trimmedUrl.length > 2048) {
      errors.push('Resource URL must be at most 2048 characters.');
    } else {
      try {
        const parsedUrl = new URL(trimmedUrl);
        if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
          errors.push('Resource URL must be a valid HTTP or HTTPS address.');
        }
      } catch (_err) {
        errors.push('Resource URL must be a valid HTTP or HTTPS address.');
      }
    }
  }

  return errors;
}

/**
 * Validate and resolve optional AI metadata without implicitly approving it.
 * Top-level administrator fields always take precedence over generated values.
 *
 * @param {Object} body
 * @returns {{ payload: Object, approvedAnalysis: Object|null, errors: string[] }}
 */
function prepareResourcePayload(body) {
  const payload = body && typeof body === 'object' && !Array.isArray(body)
    ? { ...body }
    : {};
  const analysis = payload.analysis;
  const errors = [];
  let approvedAnalysis = null;

  if (analysis !== undefined) {
    if (!analysis || typeof analysis !== 'object' || Array.isArray(analysis)) {
      errors.push('Analysis must be an object with status and metadata.');
    } else if (!['suggested', 'approved'].includes(analysis.status)) {
      errors.push('Analysis status must be either suggested or approved.');
    } else {
      try {
        const metadata = validateAnalysisOutput(analysis.metadata);
        if (analysis.status === 'approved') {
          approvedAnalysis = metadata;
          if (payload.description === undefined) payload.description = metadata.description;
          if (payload.subject === undefined) payload.subject = metadata.subject;
          if (payload.keyword === undefined) payload.keyword = metadata.keywords.join(', ');
          if (payload.difficulty === undefined) payload.difficulty = metadata.difficulty;
          if (payload.resource_type === undefined) payload.resource_type = metadata.resource_type;
        }
      } catch (error) {
        errors.push(
          error instanceof ResourceAnalysisError
            ? error.message
            : 'Analysis metadata is invalid.'
        );
      }
    }
  }

  return { payload, approvedAnalysis, errors };
}

/**
 * POST /api/resources/analyze
 * Analyze a resource without persisting or approving the generated metadata.
 */
async function analyzeResource(request, response, next) {
  try {
    const analysis = await analyzeResourceInput(request.body);
    return response.json({
      status: 'success',
      data: analysis
    });
  } catch (error) {
    if (error instanceof ResourceAnalysisError) {
      const statusCode = error.type === 'VALIDATION_ERROR' ? 400 : 502;
      return response.status(statusCode).json({
        status: 'error',
        message: statusCode === 400
          ? error.message
          : 'Resource analysis is temporarily unavailable. Please try again later.'
      });
    }
    return next(error);
  }
}

/**
 * GET /api/status
 * Health check & database connection probe.
 */
async function getStatus(request, response, next) {
  try {
    const dbStatus = await testConnection();
    response.json({
      status: 'ok',
      service: 'Smart Student Resource Recommender (SSR) API',
      timestamp: new Date().toISOString(),
      database: dbStatus
    });
  } catch (error) {
    next(error);
  }
}

/**
 * GET /api/resources
 * Retrieve all resources from PostgreSQL with optional query filtering.
 */
async function getAllResources(request, response, next) {
  try {
    const { subject, keyword, difficulty, sort } = request.query;
    if (request.query.page !== undefined || request.query.limit !== undefined) {
      const requestedPage = Math.max(Number.parseInt(request.query.page, 10) || 1, 1);
      const limit = Math.min(Math.max(Number.parseInt(request.query.limit, 10) || 10, 1), 100);
      const pageFilters = {
        page: requestedPage,
        limit,
        search: request.query.search !== undefined ? request.query.search : keyword,
        subject,
        difficulty,
        resourceType: request.query.resource_type,
        analysisStatus: request.query.analysis_status,
        sort
      };
      const paged = await ResourceModel.findPage(pageFilters);
      const totalPages = Math.ceil(paged.total / limit);

      if (paged.total === 0) {
        return response.json({
          data: [],
          pagination: {
            page: 1,
            limit,
            total: 0,
            totalPages: 0
          }
        });
      }

      if (requestedPage > totalPages) {
        const clampedPaged = await ResourceModel.findPage({
          ...pageFilters,
          page: totalPages
        });
        return response.json({
          data: clampedPaged.rows,
          pagination: {
            page: totalPages,
            limit,
            total: clampedPaged.total,
            totalPages
          }
        });
      }

      return response.json({
        data: paged.rows,
        pagination: {
          page: requestedPage,
          limit,
          total: paged.total,
          totalPages
        }
      });
    }
    const resources = await ResourceModel.findAll({ subject, keyword, difficulty, sort });
    return response.json(resources);
  } catch (error) {
    console.error('Error fetching resources from PostgreSQL:', error.message);
    // If DB has temporary issue, fall back to sample resources so app remains resilient
    try {
      const fallback = getSampleResources();
      return response.json(fallback);
    } catch {
      return next(error);
    }
  }
}

/**
 * GET /api/resources/stats
 * Retrieve database-derived catalogue statistics.
 */
async function getResourceStats(request, response, next) {
  try {
    return response.json(await ResourceModel.getStats());
  } catch (error) {
    return next(error);
  }
}

function parsePositiveResourceId(rawId) {
  const normalized = String(rawId || '').trim();
  if (!/^\d+$/.test(normalized)) {
    return null;
  }
  const id = Number(normalized);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

/**
 * GET /api/resources/:id
 * Retrieve a single resource by ID.
 */
async function getResourceById(request, response, next) {
  try {
    const id = parsePositiveResourceId(request.params.id);
    if (id === null) {
      return response.status(400).json({
        status: 'error',
        message: 'Invalid resource ID. Must be a positive integer.'
      });
    }

    const resource = await ResourceModel.findById(id);
    if (!resource) {
      return response.status(404).json({
        status: 'error',
        message: `Resource with ID ${id} was not found.`
      });
    }

    return response.json(resource);
  } catch (error) {
    return next(error);
  }
}

/**
 * POST /api/resources
 * Create a new learning resource in PostgreSQL.
 */
/**
 * Prepare, validate, and canonicalize a resource request body for create/update operations.
 * Centralizes validation and difficulty normalization so `createResource` and
 * `updateResource` share a single source of truth.
 *
 * @param {Object} body - Raw Express request body.
 * @returns {{ errors: string[], data: Object|null }} Validation errors or normalized resource input.
 */
function buildValidatedResourceInput(body) {
  const prepared = prepareResourcePayload(body);
  const errors = [...prepared.errors, ...validateResourcePayload(prepared.payload)];
  if (errors.length > 0) {
    return { errors, data: null };
  }

  const { title, subject, keyword, difficulty, resource_type, description, url } = prepared.payload;
  const matchedDifficulty =
    ALLOWED_DIFFICULTIES.find(
      (d) => d.toLowerCase() === difficulty.trim().toLowerCase()
    ) || difficulty.trim();

  return {
    errors: [],
    data: {
      title,
      subject,
      keyword,
      difficulty: matchedDifficulty,
      resource_type: resource_type.trim(),
      description: description || '',
      url: url.trim(),
      analysisMetadata: prepared.approvedAnalysis
    }
  };
}

async function createResource(request, response, next) {
  try {
    const { errors, data } = buildValidatedResourceInput(request.body);
    if (errors.length > 0) {
      return response.status(400).json({
        status: 'error',
        message: 'Validation failed.',
        errors
      });
    }

    const created = await ResourceModel.create(data);

    // Notify Telegram admin asynchronously without failing or rolling back creation
    try {
      await notifyResourceCreated(created);
    } catch (notificationError) {
      console.error('Telegram notification error:', sanitizeTelegramError(notificationError));
    }

    return response.status(201).json({
      status: 'success',
      message: 'Resource created successfully.',
      data: created
    });
  } catch (error) {
    return next(error);
  }
}

/**
 * PUT /api/resources/:id
 * Update an existing learning resource in PostgreSQL.
 */
async function updateResource(request, response, next) {
  try {
    const id = parsePositiveResourceId(request.params.id);
    if (id === null) {
      return response.status(400).json({
        status: 'error',
        message: 'Invalid resource ID. Must be a positive integer.'
      });
    }

    const existing = await ResourceModel.findById(id);
    if (!existing) {
      return response.status(404).json({
        status: 'error',
        message: `Resource with ID ${id} was not found.`
      });
    }

    const { errors, data } = buildValidatedResourceInput(request.body);
    if (errors.length > 0) {
      return response.status(400).json({
        status: 'error',
        message: 'Validation failed.',
        errors
      });
    }

    const updated = await ResourceModel.update(id, data);

    return response.json({
      status: 'success',
      message: 'Resource updated successfully.',
      data: updated
    });
  } catch (error) {
    return next(error);
  }
}

/**
 * DELETE /api/resources/:id
 * Delete a learning resource from PostgreSQL.
 */
async function deleteResource(request, response, next) {
  try {
    const id = parsePositiveResourceId(request.params.id);
    if (id === null) {
      return response.status(400).json({
        status: 'error',
        message: 'Invalid resource ID. Must be a positive integer.'
      });
    }

    const deleted = await ResourceModel.delete(id);
    if (!deleted) {
      return response.status(404).json({
        status: 'error',
        message: `Resource with ID ${id} was not found.`
      });
    }

    return response.json({
      status: 'success',
      message: 'Resource deleted successfully.',
      data: deleted
    });
  } catch (error) {
    return next(error);
  }
}

function parseImportMapping(value) {
  if (!value) return undefined;
  try {
    const mapping = JSON.parse(value);
    if (!mapping || typeof mapping !== 'object' || Array.isArray(mapping)) {
      throw new Error('Mapping must be an object.');
    }
    return mapping;
  } catch (error) {
    throw new Error('Column mapping must be valid JSON.');
  }
}

function getSelectionFilters(body) {
  const filters = body && body.filters && typeof body.filters === 'object' ? body.filters : {};
  const allowed = ['search', 'subject', 'difficulty', 'resourceType', 'analysisStatus'];
  const result = {};
  allowed.forEach((field) => {
    if (filters[field] !== undefined && filters[field] !== null) {
      if (typeof filters[field] !== 'string' || filters[field].length > 255) {
        throw new Error(`Invalid selection filter: ${field}.`);
      }
      result[field] = filters[field];
    }
  });
  return result;
}

function parseResourceIds(value) {
  if (!Array.isArray(value)) throw new Error('Selected resource IDs must be an array.');
  const ids = [...new Set(value.map((id) => Number(id)))];
  if (ids.some((id) => !Number.isInteger(id) || id <= 0)) {
    throw new Error('Selected resource IDs must be positive integers.');
  }
  return ids;
}

function handleImportError(error, request, response, next) {
  if (error instanceof multer.MulterError ||
      (error.message && (error.message.includes('file') || error.message.includes('CSV') || error.message.includes('XLSX')))) {
    return response.status(400).json({ status: 'error', message: error.message });
  }
  return next(error);
}

/**
 * GET /api/resources/export
 * Export the entire PostgreSQL resource catalogue and approved AI metadata as XLSX.
 */
async function exportResourcesBackup(request, response, next) {
  try {
    const resources = await ResourceModel.findAll({ sort: 'id' });
    const { buffer, filename } = await exportResourcesToXlsx(resources);
    response.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    response.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    response.setHeader('Cache-Control', 'no-store');
    return response.send(buffer);
  } catch (error) {
    if (error && error.message && error.message.includes('backup XLSX file')) {
      return response.status(400).json({ status: 'error', message: error.message });
    }
    return next(error);
  }
}

async function previewResourceImport(request, response, next) {
  try {
    const report = await prepareImport(
      request.file,
      parseImportMapping(request.body && request.body.mapping),
      ResourceModel
    );
    return response.json({ status: 'success', data: report });
  } catch (error) {
    return handleImportError(error, request, response, next);
  }
}

async function confirmResourceImport(request, response, next) {
  try {
    if (String(request.body && request.body.confirmed).toLowerCase() !== 'true') {
      return response.status(400).json({
        status: 'error',
        message: 'Import requires explicit confirmation.'
      });
    }
    const report = await prepareImport(
      request.file,
      parseImportMapping(request.body && request.body.mapping),
      ResourceModel
    );
    if (report.mappingErrors) {
      return response.status(400).json({
        status: 'error',
        message: 'Import contains mapping errors and was not inserted.',
        data: report
      });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const existing = (await client.query('SELECT title, url FROM resources FOR UPDATE')).rows;
      const existingTitles = new Set(existing.map((row) => normalizeTitle(row.title)));
      const existingUrls = new Set(existing.map((row) => {
        try {
          return normalizeUrl(row.url);
        } catch (error) {
          return '';
        }
      }));
      const insertable = report.candidates.filter((candidate) =>
        !existingTitles.has(candidate.titleKey) && !existingUrls.has(candidate.urlKey)
      );
      const inserted = await ResourceModel.insertImportRows(
        client,
        insertable.map((candidate) => candidate.mapped)
      );
      await client.query('COMMIT');
      return response.json({
        status: 'success',
        message: 'Resources imported successfully.',
        data: {
          inserted,
          skipped: report.candidates.length - insertable.length + report.summary.duplicates,
          invalid: report.summary.invalid,
          report
        }
      });
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    return handleImportError(error, request, response, next);
  }
}

async function getSelectionCount(request, response, next) {
  try {
    const ids = await ResourceModel.findIds(getSelectionFilters(request.body));
    return response.json({ status: 'success', count: ids.length });
  } catch (error) {
    if (error.message && error.message.startsWith('Invalid selection filter')) {
      return response.status(400).json({ status: 'error', message: error.message });
    }
    return next(error);
  }
}

async function bulkDeleteResources(request, response, next) {
  try {
    if (!request.body || request.body.confirmed !== true) {
      return response.status(400).json({
        status: 'error',
        message: 'Bulk deletion requires explicit irreversible-action confirmation.'
      });
    }
    const selection = request.body.selection;
    if (!selection || !['explicit', 'all'].includes(selection.mode)) {
      return response.status(400).json({ status: 'error', message: 'A valid resource selection is required.' });
    }
    const filters = getSelectionFilters(selection);
    const excludedIds = selection.mode === 'all' ? parseResourceIds(selection.excludedIds || []) : [];
    const explicitIds = selection.mode === 'explicit' ? parseResourceIds(selection.ids || []) : [];
    const matchingIds = selection.mode === 'all'
      ? (await ResourceModel.findIds(filters)).filter((id) => !excludedIds.includes(Number(id)))
      : explicitIds;
    if (matchingIds.length === 0) {
      return response.status(400).json({ status: 'error', message: 'Select at least one resource to delete.' });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const deletedRows = await ResourceModel.deleteMany(client, matchingIds);
      await client.query('COMMIT');
      return response.json({
        status: 'success',
        message: `${deletedRows.length} resource(s) deleted permanently.`,
        data: {
          requested: matchingIds.length,
          deleted: deletedRows.length,
          missing: matchingIds.length - deletedRows.length
        }
      });
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    if (error.message && (error.message.startsWith('Invalid selection') ||
        error.message.startsWith('Selected resource IDs'))) {
      return response.status(400).json({ status: 'error', message: error.message });
    }
    return next(error);
  }
}

/**
 * POST /api/recommendations
 * Generates personalized recommendations based on recent search history
 * using the persistent PostgreSQL resource catalog.
 */
async function getPersonalizedRecommendations(request, response, next) {
  try {
    const naturalLanguageQuery = request.body && request.body.query;
    if (naturalLanguageQuery !== undefined) {
      try {
        const discovery = await discoverResources(naturalLanguageQuery);
        return response.json({
          status: 'ok',
          personalized: false,
          source: 'postgresql',
          query: naturalLanguageQuery.trim(),
          intent: discovery.intent,
          resources: discovery.resources,
          recommendedResources: discovery.resources,
          recommendations: discovery.resources
        });
      } catch (error) {
        if (error instanceof QueryUnderstandingError && error.type === 'VALIDATION_ERROR') {
          return response.status(400).json({
            status: 'error',
            message: error.message
          });
        }
        return next(error);
      }
    }

    const history = request.body && request.body.history;

    if (history !== undefined && !Array.isArray(history)) {
      return response.status(400).json({
        status: 'error',
        message: 'history must be an array'
      });
    }

    if (Array.isArray(history) && history.length > 20) {
      return response.status(400).json({
        status: 'error',
        message: 'history may contain at most 20 searches'
      });
    }

    // Retrieve live resources from PostgreSQL
    let resources = [];
    let source = 'postgresql';
    try {
      resources = await ResourceModel.findAll();
    } catch (dbErr) {
      console.warn('DB query failed in recommendations, falling back to sample:', dbErr.message);
      resources = getSampleResources();
      source = 'temporary-sample-data';
    }

    const recommendations = getRecommendations(
      Array.isArray(history) ? history : [],
      resources
    );

    return response.json({
      status: 'ok',
      personalized: Array.isArray(history) && history.length > 0,
      source,
      recommendations
    });
  } catch (error) {
    return next(error);
  }
}

/**
 * GET /health
 * Liveness probe confirming the Express process is running and responsive.
 *
 * @param {Object} request - Express request object.
 * @param {Object} response - Express response object.
 * @returns {Object} JSON liveness payload.
 */
function getHealth(request, response) {
  return response.status(200).json({
    status: 'ok',
    service: 'smart-student-resource-recommender',
    uptimeSeconds: Math.round(process.uptime()),
    requestId: request.requestId || null,
    timestamp: new Date().toISOString()
  });
}

/**
 * GET /ready
 * Readiness probe verifying PostgreSQL connectivity before accepting traffic.
 *
 * @param {Object} request - Express request object.
 * @param {Object} response - Express response object.
 * @returns {Promise<Object>} JSON readiness payload (200 when ready, 503 otherwise).
 */
async function getReadiness(request, response) {
  const dbCheck = await testConnection();
  const isReady = Boolean(dbCheck && dbCheck.connected);
  return response.status(isReady ? 200 : 503).json({
    status: isReady ? 'ready' : 'not_ready',
    database: isReady ? 'connected' : 'disconnected',
    requestId: request.requestId || null,
    timestamp: new Date().toISOString()
  });
}

/**
 * GET /api/metrics
 * Expose in-memory request latency percentiles (p50, p95, p99), HTTP status
 * counts, 4xx/5xx error counts, and process memory usage.
 *
 * @param {Object} request - Express request object.
 * @param {Object} response - Express response object.
 * @returns {Object} JSON performance metrics summary.
 */
function getMetrics(request, response) {
  return response.status(200).json({
    status: 'ok',
    requestId: request.requestId || null,
    ...getMetricsSummary()
  });
}

module.exports = {
  getHealth,
  getReadiness,
  getMetrics,
  getStatus,
  getAllResources,
  getResourceStats,
  getProducts: getAllResources, // Alias for backward compatibility
  getResourceById,
  analyzeResource,
  createResource,
  updateResource,
  deleteResource,
  receiveImportFile,
  exportResourcesBackup,
  previewResourceImport,
  confirmResourceImport,
  getSelectionCount,
  bulkDeleteResources,
  getPersonalizedRecommendations
};
