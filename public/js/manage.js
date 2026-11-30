function createAssessmentPoller({ refresh, onFinalRefresh, intervalMs = 2000 }) {
  let timer = null;
  let inFlight = false;
  let wasActive = false;

  function stop() {
    if (timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  }

  function start() {
    if (timer !== null) return;
    timer = setInterval(() => {
      tick().catch(() => {});
    }, intervalMs);
  }

  async function handleStats(stats) {
    const isActive = Boolean(stats && (Number(stats.pending) > 0 || Number(stats.processing) > 0));
    if (isActive) {
      wasActive = true;
      start();
      return;
    }
    stop();
    if (wasActive) {
      wasActive = false;
      if (typeof onFinalRefresh === 'function') {
        await onFinalRefresh(stats);
      }
    }
  }

  async function tick() {
    if (inFlight) return null;
    inFlight = true;
    try {
      const stats = await refresh();
      if (stats) {
        await handleStats(stats);
      }
      return stats;
    } finally {
      inFlight = false;
    }
  }

  return {
    start,
    stop,
    tick,
    handleStats,
    isPolling: () => timer !== null,
    isInFlight: () => inFlight
  };
}

if (typeof document !== 'undefined') (function () {
  'use strict';

  // DOM Elements
  const tableBody = document.getElementById('manageTableBody');
  const tableWrap = document.getElementById('manageTableWrap');
  const loadingState = document.getElementById('manageLoadingState');
  const errorState = document.getElementById('manageErrorState');
  const errorMessage = document.getElementById('manageErrorMessage');
  const emptyState = document.getElementById('manageEmptyState');
  const countLabel = document.getElementById('manageCountLabel');
  const alertContainer = document.getElementById('alertContainer');
  const statTotal = document.getElementById('statTotal');
  const statAssessed = document.getElementById('statAssessed');
  const statUnassessed = document.getElementById('statUnassessed');
  const statJobs = document.getElementById('statJobs');
  const assessmentTotal = document.getElementById('assessmentTotal');
  const assessmentPending = document.getElementById('assessmentPending');
  const assessmentProcessing = document.getElementById('assessmentProcessing');
  const assessmentCompleted = document.getElementById('assessmentCompleted');
  const assessmentFailed = document.getElementById('assessmentFailed');
  const assessmentCancelled = document.getElementById('assessmentCancelled');
  const assessmentProgress = document.getElementById('assessmentProgress');
  const assessmentCurrent = document.getElementById('assessmentCurrent');
  const assessmentHistoryBody = document.getElementById('assessmentHistoryBody');
  const refreshAssessmentBtn = document.getElementById('refreshAssessmentBtn');
  const stopAllAssessmentsBtn = document.getElementById('stopAllAssessmentsBtn');
  const assessmentCancellationNotice = document.getElementById('assessmentCancellationNotice');
  const assessmentFailureNotice = document.getElementById('assessmentFailureNotice');
  const pagination = document.getElementById('managePagination');
  const paginationList = document.getElementById('managePaginationList');
  const selectedResourceCount = document.getElementById('selectedResourceCount');
  const selectionScopeLabel = document.getElementById('selectionScopeLabel');
  const selectPageResources = document.getElementById('selectPageResources');
  const selectAllResourcesBtn = document.getElementById('selectAllResourcesBtn');
  const invertSelectionBtn = document.getElementById('invertSelectionBtn');
  const unselectAllResourcesBtn = document.getElementById('unselectAllResourcesBtn');
  const deleteSelectedBtn = document.getElementById('deleteSelectedBtn');

  const searchInput = document.getElementById('manageSearchInput');
  const subjectFilter = document.getElementById('manageSubjectFilter');
  const difficultyFilter = document.getElementById('manageDifficultyFilter');
  const typeFilter = document.getElementById('manageTypeFilter');
  const statusFilter = document.getElementById('manageStatusFilter');
  const sortSelect = document.getElementById('manageSort');
  const refreshBtn = document.getElementById('refreshTableBtn');
  const exportBackupBtn = document.getElementById('exportBackupBtn');
  const exportBackupSpinner = document.getElementById('exportBackupSpinner');

  // Form & Modals
  const resourceModalEl = document.getElementById('resourceModal');
  const resourceModal = new bootstrap.Modal(resourceModalEl);
  const resourceModalLabel = document.getElementById('resourceModalLabel');
  const resourceForm = document.getElementById('resourceForm');
  const modalFormAlert = document.getElementById('modalFormAlert');
  const openAddModalBtn = document.getElementById('openAddModalBtn');
  const emptyAddBtn = document.getElementById('emptyAddBtn');
  const saveResourceBtn = document.getElementById('saveResourceBtn');
  const saveSpinner = document.getElementById('saveSpinner');
  const saveBtnText = document.getElementById('saveBtnText');
  const analyzeResourceBtn = document.getElementById('analyzeResourceBtn');
  const analysisSpinner = document.getElementById('analysisSpinner');
  const analyzeBtnText = document.getElementById('analyzeBtnText');
  const analysisError = document.getElementById('analysisError');
  const analysisReviewSection = document.getElementById('analysisReviewSection');
  const analysisReviewStatus = document.getElementById('analysisReviewStatus');
  const analysisStaleMessage = document.getElementById('analysisStaleMessage');
  const approveAnalysisCheckbox = document.getElementById('approveAnalysisCheckbox');
  const analysisApprovalHelp = document.getElementById('analysisApprovalHelp');
  const analysisConfidencePercent = document.getElementById('analysisConfidencePercent');

  const deleteModalEl = document.getElementById('deleteModal');
  const deleteModal = new bootstrap.Modal(deleteModalEl);
  const deleteTargetTitle = document.getElementById('deleteTargetTitle');
  const deleteTargetMeta = document.getElementById('deleteTargetMeta');
  const confirmDeleteBtn = document.getElementById('confirmDeleteBtn');
  const deleteSpinner = document.getElementById('deleteSpinner');
  const importModalEl = document.getElementById('importModal');
  const importModal = new bootstrap.Modal(importModalEl);
  const importFile = document.getElementById('importFile');
  const importAlert = document.getElementById('importAlert');
  const importMappingSection = document.getElementById('importMappingSection');
  const importMappingFields = document.getElementById('importMappingFields');
  const importPreviewSection = document.getElementById('importPreviewSection');
  const importPreviewBody = document.getElementById('importPreviewBody');
  const importSummary = document.getElementById('importSummary');
  const confirmImportBtn = document.getElementById('confirmImportBtn');
  const importSpinner = document.getElementById('importSpinner');
  const bulkDeleteModal = new bootstrap.Modal(document.getElementById('bulkDeleteModal'));
  const bulkDeleteCount = document.getElementById('bulkDeleteCount');
  const confirmBulkDeleteBtn = document.getElementById('confirmBulkDeleteBtn');

  let allResources = [];
  let paginationState = { page: 1, limit: 10, total: 0, totalPages: 0 };
  let pendingDeleteId = null;
  let analysisState = {
    metadata: null,
    source: null,
    stale: false,
    approved: false
  };
  let saveInProgress = false;
  let analysisInProgress = false;
  let selectionState = { mode: 'explicit', ids: new Set(), excludedIds: new Set(), count: 0 };
  let importState = { mapping: {}, report: null };

  function escapeHtml(value) {
    if (value === null || value === undefined) return '';
    return String(value).replace(/[&<>"']/g, function (char) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[char];
    });
  }

  function safeExternalUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return '#';
    try {
      const parsed = new URL(rawUrl, window.location.origin);
      return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.href : '#';
    } catch (_error) {
      return '#';
    }
  }

  function getSourceValues() {
    return {
      title: document.getElementById('modalTitle').value.trim(),
      description: document.getElementById('modalDescription').value.trim(),
      url: document.getElementById('modalUrl').value.trim()
    };
  }

  function getCommaSeparatedValues(value) {
    return value
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
  }

  function setSelectValue(select, value) {
    if (!value) return;
    const optionExists = Array.from(select.options).some((option) => option.value === value);
    if (!optionExists) {
      select.add(new Option(value, value));
    }
    select.value = value;
  }

  function getReviewedMetadata() {
    return {
      description: document.getElementById('analysisDescription').value.trim(),
      subject: document.getElementById('analysisSubject').value.trim(),
      topics: getCommaSeparatedValues(document.getElementById('analysisTopics').value),
      keywords: getCommaSeparatedValues(document.getElementById('analysisKeywords').value),
      difficulty: document.getElementById('analysisDifficulty').value,
      prerequisites: getCommaSeparatedValues(document.getElementById('analysisPrerequisites').value),
      resource_type: document.getElementById('analysisResourceType').value,
      difficulty_reason: document.getElementById('analysisDifficultyReason').value.trim(),
      confidence: Number(document.getElementById('analysisConfidence').value)
    };
  }

  function validateReviewedMetadata(metadata) {
    if (!metadata.description || !metadata.subject || !metadata.difficulty_reason) {
      return 'Complete the improved description, subject, and difficulty explanation before approving.';
    }
    if (!metadata.topics.length || !metadata.keywords.length) {
      return 'Add at least one topic and keyword before approving.';
    }
    if (!['Beginner', 'Intermediate', 'Advanced', 'Unknown'].includes(metadata.difficulty)) {
      return 'Select a valid difficulty level before approving.';
    }
    if (!['Course', 'Tutorial', 'Article', 'Documentation', 'Video', 'Book', 'Other'].includes(metadata.resource_type)) {
      return 'Select a valid resource type before approving.';
    }
    if (!Number.isFinite(metadata.confidence) || metadata.confidence < 0 || metadata.confidence > 1) {
      return 'Confidence must be a number between 0 and 1.';
    }
    if (metadata.keywords.join(', ').length > 255) {
      return 'Keywords must be 255 characters or fewer.';
    }
    return '';
  }

  function updateConfidenceDisplay() {
    const confidence = Number(document.getElementById('analysisConfidence').value);
    analysisConfidencePercent.textContent =
      Number.isFinite(confidence) && confidence >= 0 && confidence <= 1
        ? `${Math.round(confidence * 100)}%`
        : '—';
  }

  function setAnalysisStatus(label, statusClass) {
    analysisReviewStatus.textContent = label;
    analysisReviewStatus.className = `badge ${statusClass}`;
  }

  function populateAnalysisReview(metadata, source, options = {}) {
    document.getElementById('analysisDescription').value = metadata.description || '';
    document.getElementById('analysisSubject').value = metadata.subject || '';
    document.getElementById('analysisTopics').value = (metadata.topics || []).join(', ');
    document.getElementById('analysisKeywords').value = (metadata.keywords || []).join(', ');
    setSelectValue(document.getElementById('analysisDifficulty'), metadata.difficulty);
    document.getElementById('analysisPrerequisites').value = (metadata.prerequisites || []).join(', ');
    setSelectValue(document.getElementById('analysisResourceType'), metadata.resource_type);
    document.getElementById('analysisDifficultyReason').value = metadata.difficulty_reason || '';
    document.getElementById('analysisConfidence').value =
      Number.isFinite(Number(metadata.confidence)) ? Number(metadata.confidence).toFixed(2) : '';
    updateConfidenceDisplay();

    analysisState = {
      metadata,
      source,
      stale: false,
      approved: Boolean(options.approved),
      existingApproved: Boolean(options.existingApproved)
    };
    approveAnalysisCheckbox.checked = Boolean(options.approved);
    approveAnalysisCheckbox.disabled = false;
    analysisStaleMessage.hidden = true;
    analysisReviewSection.hidden = false;

    if (options.existingApproved) {
      setAnalysisStatus('Previously approved', 'bg-success-subtle text-success border border-success-subtle');
      analysisApprovalHelp.textContent = 'Existing approved metadata will be preserved unless you approve a new reviewed version.';
    } else {
      setAnalysisStatus('Suggested', 'bg-warning-subtle text-warning-emphasis border border-warning-subtle');
      analysisApprovalHelp.textContent = 'If unchecked, these suggestions will not be saved as approved AI metadata.';
    }
  }

  function resetAnalysisReview() {
    analysisState = {
      metadata: null,
      source: null,
      stale: false,
      approved: false,
      existingApproved: false
    };
    analysisReviewSection.hidden = true;
    analysisStaleMessage.hidden = true;
    analysisError.hidden = true;
    analysisError.textContent = '';
    approveAnalysisCheckbox.checked = false;
    approveAnalysisCheckbox.disabled = false;
    analysisApprovalHelp.textContent = 'If unchecked, these suggestions will not be saved as approved AI metadata.';
    setAnalysisStatus('Suggested', 'bg-warning-subtle text-warning-emphasis border border-warning-subtle');
  }

  function markAnalysisStaleIfSourceChanged() {
    if (!analysisState.source || !analysisState.metadata) return;
    const currentSource = getSourceValues();
    const changed = ['title', 'description', 'url'].some(
      (field) => currentSource[field] !== analysisState.source[field]
    );
    if (!changed) return;

    analysisState.stale = true;
    analysisState.approved = false;
    approveAnalysisCheckbox.checked = false;
    approveAnalysisCheckbox.disabled = true;
    analysisStaleMessage.hidden = false;
    setAnalysisStatus('Stale - analyze again', 'bg-danger-subtle text-danger border border-danger-subtle');
    analysisApprovalHelp.textContent = 'Source information changed. Run Analyze with AI again before approving.';
  }

  function showAnalysisError(message) {
    analysisError.textContent = message;
    analysisError.hidden = false;
  }

  function showAlert(message, type = 'success') {
    const alertId = 'alert-' + Date.now();
    const iconClass = type === 'success' ? 'bi-check-circle-fill' : 'bi-exclamation-triangle-fill';
    const alertHtml = `
      <div id="${alertId}" class="alert alert-${type} alert-dismissible fade show shadow-sm" role="alert">
        <i class="bi ${iconClass} me-2"></i>${escapeHtml(message)}
        <button type="button" class="btn-close" data-bs-dismiss="alert" aria-label="Close"></button>
      </div>
    `;
    alertContainer.innerHTML = alertHtml;
    setTimeout(() => {
      const el = document.getElementById(alertId);
      if (el) {
        const bsAlert = bootstrap.Alert.getOrCreateInstance(el);
        bsAlert.close();
      }
    }, 5000);
  }

  function getSelectionFilters() {
    return {
      search: searchInput.value.trim(),
      subject: subjectFilter.value,
      difficulty: difficultyFilter.value,
      resourceType: typeFilter.value,
      analysisStatus: statusFilter.value
    };
  }

  function updateSelectionUi() {
    selectedResourceCount.textContent = selectionState.count;
    selectionScopeLabel.textContent = selectionState.mode === 'all'
      ? 'All matching filtered resources'
      : '';
    deleteSelectedBtn.disabled = selectionState.count === 0;
    const visibleIds = allResources.map((resource) => Number(resource.id));
    selectPageResources.checked = visibleIds.length > 0 &&
      visibleIds.every((id) =>
        selectionState.mode === 'all'
          ? !selectionState.excludedIds.has(id)
          : selectionState.ids.has(id)
      );
    selectPageResources.indeterminate = visibleIds.some((id) =>
      selectionState.mode === 'all'
        ? !selectionState.excludedIds.has(id)
        : selectionState.ids.has(id)
    ) && !selectPageResources.checked;
  }

  async function refreshSelectionCount() {
    if (selectionState.mode === 'explicit') {
      selectionState.count = selectionState.ids.size;
      updateSelectionUi();
      return;
    }
    const response = await ssrFetch('/api/resources/selection/count', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filters: getSelectionFilters() })
    });
    if (!response.ok) throw new Error('Could not calculate the filtered selection.');
    const result = await response.json();
    selectionState.count = Math.max(0, Number(result.count) - selectionState.excludedIds.size);
    updateSelectionUi();
  }

  function resetSelection() {
    selectionState = { mode: 'explicit', ids: new Set(), excludedIds: new Set(), count: 0 };
    updateSelectionUi();
  }

  function toggleResourceSelection(id, checked) {
    if (selectionState.mode === 'all') {
      if (checked) selectionState.excludedIds.delete(id);
      else selectionState.excludedIds.add(id);
    } else if (checked) {
      selectionState.ids.add(id);
    } else {
      selectionState.ids.delete(id);
    }
    refreshSelectionCount().catch((error) => showAlert(error.message, 'danger'));
  }

  function getSelectionPayload() {
    return {
      mode: selectionState.mode,
      ids: Array.from(selectionState.ids),
      excludedIds: Array.from(selectionState.excludedIds),
      filters: getSelectionFilters()
    };
  }

  function renderTable() {
    const filtered = allResources;

    if (allResources.length === 0) {
      tableWrap.hidden = true;
      emptyState.hidden = false;
      countLabel.textContent = '0 resources in database';
      updateSelectionUi();
      return;
    }

    if (filtered.length === 0) {
      tableWrap.hidden = false;
      emptyState.hidden = true;
      countLabel.textContent = '0 resources matched';
      tableBody.innerHTML = `
        <tr>
          <td colspan="11" class="text-center py-4 text-muted">
            <i class="bi bi-search me-1"></i> No resources match the current filter.
          </td>
        </tr>
      `;
      return;
    }

    tableWrap.hidden = false;
    emptyState.hidden = true;
    const first = (paginationState.page - 1) * paginationState.limit + 1;
    const last = first + filtered.length - 1;
    countLabel.textContent = `Showing ${first}-${last} of ${paginationState.total} resources`;

    tableBody.innerHTML = filtered.map((res) => {
      const diffClass =
        (res.difficulty || '').toLowerCase() === 'beginner'
          ? 'bg-success-subtle text-success border border-success-subtle'
          : (res.difficulty || '').toLowerCase() === 'intermediate'
          ? 'bg-warning-subtle text-warning-emphasis border border-warning-subtle'
          : 'bg-danger-subtle text-danger border border-danger-subtle';

      const keywords = (res.keyword || '')
        .split(/,\s*/)
        .filter(Boolean)
        .slice(0, 3)
        .map((k) => `<span class="badge bg-light text-dark border me-1">${escapeHtml(k)}</span>`)
        .join('');

      return `
        <tr>
          <td><input class="form-check-input resource-select-checkbox" type="checkbox" data-id="${res.id}" aria-label="Select ${escapeHtml(res.title)}"></td>
          <td class="text-muted small">#${escapeHtml(res.id)}</td>
          <td>
            <strong>${escapeHtml(res.title)}</strong>
            <p class="text-muted small mb-0 text-truncate" style="max-width: 340px;">${escapeHtml(res.description || 'No description provided.')}</p>
          </td>
          <td><span class="badge bg-light text-dark border">${escapeHtml(res.subject)}</span></td>
          <td>${keywords || '<span class="text-muted small">-</span>'}</td>
          <td><span class="badge ${diffClass}">${escapeHtml(res.difficulty)}</span></td>
          <td><small class="text-muted">${escapeHtml(res.resource_type || 'Article / Guide')}</small></td>
          <td><span class="badge ${res.analysis_status === 'approved' ? 'bg-success-subtle text-success border border-success-subtle' : 'bg-secondary-subtle text-secondary border'}">${escapeHtml(res.analysis_status === 'approved' ? 'Approved' : 'Unassessed')}</span></td>
          <td><small class="text-muted">${res.created_at ? escapeHtml(new Date(res.created_at).toLocaleDateString()) : '—'}</small></td>
          <td>
            <a href="${escapeHtml(safeExternalUrl(res.url))}" target="_blank" rel="noopener noreferrer" class="btn btn-outline-secondary btn-sm" title="Open external link">
              <i class="bi bi-box-arrow-up-right"></i>
            </a>
          </td>
          <td class="text-end">
            <div class="btn-group btn-group-sm">
              <button class="btn btn-outline-primary edit-resource-btn" data-id="${res.id}" title="Edit this resource">
                <i class="bi bi-pencil me-1"></i>Edit
              </button>
              <button class="btn btn-outline-danger delete-resource-btn" data-id="${res.id}" title="Delete this resource">
                <i class="bi bi-trash3"></i>
              </button>
            </div>
          </td>
        </tr>
      `;
    }).join('');
    tableBody.querySelectorAll('.resource-select-checkbox').forEach((checkbox) => {
      const id = Number(checkbox.dataset.id);
      checkbox.checked = selectionState.mode === 'all'
        ? !selectionState.excludedIds.has(id)
        : selectionState.ids.has(id);
    });
    updateSelectionUi();
  }

  function renderPagination() {
    if (paginationState.totalPages <= 1) {
      pagination.hidden = true;
      paginationList.innerHTML = '';
      return;
    }
    pagination.hidden = false;
    const items = [];
    for (let page = 1; page <= paginationState.totalPages; page += 1) {
      items.push(`
        <li class="page-item ${page === paginationState.page ? 'active' : ''}">
          <button class="page-link manage-page-btn" type="button" data-page="${page}">${page}</button>
        </li>
      `);
    }
    paginationList.innerHTML = items.join('');
  }

  async function loadStats() {
    try {
      const response = await ssrFetch('/api/resources/stats');
      if (!response.ok) throw new Error('Failed to load catalogue statistics.');
      const stats = await response.json();
      statTotal.textContent = stats.total;
      statAssessed.textContent = stats.assessed;
      statUnassessed.textContent = stats.unassessed;
      statJobs.textContent = stats.jobTrackingAvailable
        ? `${stats.failed} failed / ${stats.processing} processing`
        : 'Not tracked yet';
    } catch (error) {
      statTotal.textContent = '—';
      statAssessed.textContent = '—';
      statUnassessed.textContent = '—';
      statJobs.textContent = 'Unavailable';
    }
  }

  const assessmentPoller = createAssessmentPoller({
    refresh: loadAssessmentDashboard,
    onFinalRefresh: async () => {
      await loadResources();
    },
    intervalMs: 2000
  });

  async function loadAssessmentDashboard() {
      try {
        const response = await ssrFetch('/api/assessments/dashboard', { cache: 'no-store' });
        if (!response.ok) throw new Error('Failed to load assessment monitoring.');
        const result = await response.json();
        const { stats, current, recent } = result.data;
        assessmentTotal.textContent = stats.total;
        assessmentPending.textContent = stats.pending;
        assessmentProcessing.textContent = stats.processing;
        assessmentCompleted.textContent = stats.completed;
        assessmentFailed.textContent = stats.failed;
        assessmentCancelled.textContent = stats.cancelled;
        const cancellationInProgress = stats.queuePaused &&
          stats.queueStopReason === 'manual' &&
          (Number(stats.pending) > 0 || Number(stats.processing) > 0);
        assessmentCancellationNotice.hidden = !cancellationInProgress;
        const rateLimitStopped = Boolean(stats.queuePaused && stats.queueStopReason === 'rate_limit');
        if (assessmentFailureNotice) {
          assessmentFailureNotice.hidden = !rateLimitStopped;
          if (rateLimitStopped) {
            const failedCount = Number(stats.rateLimitFailed || 0);
            assessmentFailureNotice.textContent =
              `${stats.queueStopMessage || 'Assessment stopped: Gemini API rate limit reached (HTTP 429).'} ` +
              `${failedCount} job(s) failed because of the stop.`;
          }
        }
        stopAllAssessmentsBtn.disabled = cancellationInProgress;
        document.querySelectorAll('.assessment-action-btn').forEach((button) => {
          button.disabled = cancellationInProgress;
        });
        assessmentProgress.style.width = `${stats.progress}%`;
        assessmentProgress.textContent = `${stats.progress}%`;
        assessmentCurrent.textContent = Number(stats.processing) > 0
          ? `Currently processing: ${stats.processing} job(s)`
          : 'Currently processing: none';
        assessmentHistoryBody.innerHTML = recent.length
          ? recent.map((job) => `
            <tr>
              <td>${escapeHtml(job.title || `Resource #${job.resource_id}`)}</td>
              <td><span class="badge bg-secondary-subtle text-secondary">${escapeHtml(job.status)}${job.status === 'processing' && job.cancellation_requested ? ' (cancelling)' : ''}</span></td>
              <td>${job.attempt_count}/${job.max_attempts}</td>
              <td class="small text-muted">${escapeHtml(job.last_error || '—')}</td>
              <td class="text-end">
                ${job.status === 'failed' ? `<button class="btn btn-outline-warning btn-sm retry-assessment-btn" data-job-id="${job.id}">Retry</button>` : ''}
                ${['pending', 'processing'].includes(job.status) ? `<button class="btn btn-outline-danger btn-sm cancel-assessment-btn" data-job-id="${job.id}">Cancel</button>` : ''}
              </td>
            </tr>
          `).join('')
          : '<tr><td colspan="5" class="text-muted">No assessment jobs yet.</td></tr>';
        await assessmentPoller.handleStats(stats);
        return stats;
      } catch (error) {
        assessmentCurrent.textContent = error.message;
        return null;
      }
    }

  async function queueAssessment(mode) {
      let ids;
      if (mode === 'selected') {
        if (selectionState.mode !== 'explicit' || selectionState.ids.size === 0) {
          showAlert('Select individual resources before using Assess Selected.', 'danger');
          return;
        }
        ids = Array.from(selectionState.ids);
      }
      const warning = mode === 'all'
        ? `This will queue all ${statTotal.textContent} resources and may consume Gemini quota or incur API costs. Continue?`
        : mode === 'unassessed'
          ? 'This will queue all resources without approved assessment metadata, including eligible retries. Continue?'
          : `This will queue ${ids.length} selected resource(s). Continue?`;
      if (!window.confirm(warning)) return;
      try {
        const response = await ssrFetch('/api/assessments/queue', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mode, ids, confirmed: true })
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.message || 'Could not queue assessment jobs.');
        showAlert(`${result.data.queued} job(s) queued; ${result.data.skipped} duplicate active job(s) skipped.`, 'success');
        await loadAssessmentDashboard();
      } catch (error) {
        showAlert(error.message, 'danger');
      }
    }

  async function retryAssessment(jobId) {
      try {
        const response = await ssrFetch(`/api/assessments/jobs/${jobId}/retry`, { method: 'POST' });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.message || 'Could not retry assessment job.');
        showAlert(result.message, 'success');
        await loadAssessmentDashboard();
      } catch (error) {
        showAlert(error.message, 'danger');
      }
    }

  async function cancelAssessment(jobId) {
      if (!window.confirm('Cancel this active assessment job?')) return;
      try {
        const response = await ssrFetch('/api/assessments/jobs/cancel', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jobIds: [Number(jobId)] })
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.message || 'Could not cancel assessment job.');
        showAlert(result.message, 'success');
        await loadAssessmentDashboard();
      } catch (error) {
        showAlert(error.message, 'danger');
      }
    }

    async function stopAllAssessments() {
      const pending = assessmentPending.textContent;
      const processing = assessmentProcessing.textContent;
      const confirmed = window.confirm(
        `Stop all assessments?\n\nPending jobs: ${pending}\nProcessing jobs: ${processing}\n\n` +
        'Pending jobs will be cancelled immediately. Processing jobs will receive cancellation requests. ' +
        'Gemini requests already in progress may finish, but their results will be discarded. Continue?'
      );
      if (!confirmed) return;
      stopAllAssessmentsBtn.disabled = true;
      document.querySelectorAll('.assessment-action-btn').forEach((button) => { button.disabled = true; });
      assessmentCancellationNotice.hidden = false;
      assessmentCancellationNotice.textContent = 'Cancellation is in progress. Processing results will be discarded safely.';
      try {
        const response = await ssrFetch('/api/assessments/jobs/cancel-all', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ confirmed: true })
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.message || 'Could not stop assessments.');
        showAlert(
          `${result.data.pendingCancelled} pending job(s) cancelled; ` +
          `${result.data.processingRequested} processing job(s) marked for cancellation.`,
          'success'
        );
        await loadAssessmentDashboard();
      } catch (error) {
        stopAllAssessmentsBtn.disabled = false;
        assessmentCancellationNotice.hidden = true;
        showAlert(error.message, 'danger');
      }
    }
  async function loadResources() {
    loadingState.hidden = false;
    errorState.hidden = true;
    emptyState.hidden = true;
    tableWrap.hidden = true;

    try {
      const params = new URLSearchParams({
        page: String(paginationState.page),
        limit: String(paginationState.limit),
        search: searchInput.value.trim(),
        subject: subjectFilter.value,
        difficulty: difficultyFilter.value,
        resource_type: typeFilter.value,
        analysis_status: statusFilter.value,
        sort: sortSelect.value
      });
      const response = await ssrFetch(`/api/resources?${params.toString()}`);
      if (!response.ok) {
        throw new Error(`Failed to fetch resources (HTTP ${response.status})`);
      }
      const data = await response.json();
      allResources = Array.isArray(data) ? data : data.data || [];
      if (data.pagination) paginationState = data.pagination;
      renderTable();
      renderPagination();
      loadStats();
      refreshSelectionCount().catch((error) => showAlert(error.message, 'danger'));
    } catch (err) {
      console.error('Failed to load resources:', err);
      errorMessage.textContent = err.message || 'Could not connect to the database.';
      errorState.hidden = false;
      countLabel.textContent = 'Connection error';
    } finally {
      loadingState.hidden = true;
    }
  }

  function resetForm() {
    resourceForm.reset();
    document.getElementById('modalResourceId').value = '';
    modalFormAlert.classList.add('d-none');
    modalFormAlert.textContent = '';
    resourceModalLabel.textContent = 'Add Learning Resource';
    saveBtnText.textContent = 'Save Resource';
    resetAnalysisReview();
  }

  function openEditModal(resource) {
    resetForm();
    resourceModalLabel.textContent = 'Edit Learning Resource #' + resource.id;
    saveBtnText.textContent = 'Update Resource';

    document.getElementById('modalResourceId').value = resource.id;
    document.getElementById('modalTitle').value = resource.title || '';
    document.getElementById('modalSubject').value = resource.subject || '';
    document.getElementById('modalDifficulty').value = resource.difficulty || '';
    document.getElementById('modalResourceType').value = resource.resource_type || 'Article / Guide';
    document.getElementById('modalKeyword').value = resource.keyword || '';
    document.getElementById('modalUrl').value = resource.url || '';
    document.getElementById('modalDescription').value = resource.description || '';

    if (resource.analysis_status === 'approved') {
      populateAnalysisReview({
        description: resource.description || '',
        subject: resource.subject || '',
        topics: Array.isArray(resource.topics) ? resource.topics : [],
        keywords: (resource.keyword || '').split(/,\s*/).filter(Boolean),
        difficulty: resource.difficulty || 'Unknown',
        prerequisites: Array.isArray(resource.prerequisites) ? resource.prerequisites : [],
        resource_type: resource.resource_type || 'Other',
        difficulty_reason: resource.difficulty_reason || '',
        confidence: resource.analysis_confidence
      }, getSourceValues(), { existingApproved: true });
    }

    resourceModal.show();
  }

  async function analyzeCurrentResource() {
    if (analysisInProgress) return;

    const source = getSourceValues();
    if (!source.title || !source.description) {
      showAnalysisError('Enter a resource title and description before analyzing.');
      return;
    }

    analysisInProgress = true;
    analyzeResourceBtn.disabled = true;
    analysisSpinner.classList.remove('d-none');
    analyzeBtnText.textContent = 'Analyzing...';
    analysisError.hidden = true;
    analysisError.textContent = '';

    try {
      const response = await ssrFetch('/api/resources/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(source)
      });
      const result = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(result.message || 'The AI analysis request failed.');
      }
      if (!result || result.status !== 'success' || !result.data) {
        throw new Error('The analysis service returned an unexpected response.');
      }

      populateAnalysisReview(result.data, source);
    } catch (error) {
      console.error('Resource analysis error:', error);
      showAnalysisError(error.message || 'Could not analyze this resource. Please try again.');
    } finally {
      analysisInProgress = false;
      analyzeResourceBtn.disabled = false;
      analysisSpinner.classList.add('d-none');
      analyzeBtnText.textContent = 'Analyze with AI';
    }
  }

  function handleReviewEdit() {
    if (!analysisState.metadata || analysisState.stale || !analysisState.approved) return;
    analysisState.approved = false;
    approveAnalysisCheckbox.checked = false;
    setAnalysisStatus('Edited - approve again', 'bg-warning-subtle text-warning-emphasis border border-warning-subtle');
    analysisApprovalHelp.textContent = 'The review changed after approval. Approve the edited values again before saving.';
  }

  function handleApprovalChange() {
    if (!approveAnalysisCheckbox.checked) {
      analysisState.approved = false;
      setAnalysisStatus(
        analysisState.existingApproved ? 'Previously approved' : 'Suggested',
        analysisState.existingApproved
          ? 'bg-success-subtle text-success border border-success-subtle'
          : 'bg-warning-subtle text-warning-emphasis border border-warning-subtle'
      );
      analysisApprovalHelp.textContent = analysisState.existingApproved
        ? 'Existing approved metadata will be preserved unless you approve a new reviewed version.'
        : 'If unchecked, these suggestions will not be saved as approved AI metadata.';
      return;
    }

    const error = validateReviewedMetadata(getReviewedMetadata());
    if (error || analysisState.stale) {
      approveAnalysisCheckbox.checked = false;
      analysisState.approved = false;
      showAnalysisError(error || 'Analyze the resource again before approving.');
      return;
    }

    analysisState.approved = true;
    analysisError.hidden = true;
    setAnalysisStatus('Approved', 'bg-success-subtle text-success border border-success-subtle');
    analysisApprovalHelp.textContent = 'Approved metadata will be submitted when you save this resource.';
  }

  function showImportAlert(message, type = 'danger') {
    importAlert.textContent = message;
    importAlert.className = `alert alert-${type}`;
  }

  function renderImportMapping(report) {
    const fields = ['title', 'subject', 'keyword', 'difficulty', 'resource_type', 'description', 'url', 'topics', 'prerequisites'];
    importMappingFields.innerHTML = fields.map((field) => `
      <div class="col-md-4">
        <label class="form-label small" for="import-map-${field}">${escapeHtml(field)}</label>
        <select class="form-select form-select-sm import-map-select" data-field="${field}" id="import-map-${field}">
          <option value="">Not mapped</option>
          ${report.headers.map((header, index) => `
            <option value="${index}" ${Number(report.mapping[field]) === index ? 'selected' : ''}>
              ${escapeHtml(header || `Column ${index + 1}`)}
            </option>
          `).join('')}
        </select>
      </div>
    `).join('');
    importMappingSection.hidden = false;
  }

  function getImportMapping() {
    const mapping = {};
    importMappingFields.querySelectorAll('.import-map-select').forEach((select) => {
      if (select.value !== '') mapping[select.dataset.field] = Number(select.value);
    });
    return mapping;
  }

  function renderImportPreview(report) {
    importState.report = report;
    importState.mapping = report.mapping;
    renderImportMapping(report);
    importPreviewSection.hidden = false;
    const summary = report.summary;
    const backupLabel = report.isBackup && report.backupMetadata
      ? `SSR backup v${report.backupMetadata.version || '1.0'} · `
      : '';
    importSummary.textContent =
      `${backupLabel}${summary.insertable || 0} ready, ${summary.duplicates} duplicate, ${summary.invalid} invalid, ${summary.empty} empty`;
    importPreviewBody.innerHTML = (report.previewRows || report.rows || []).map((row) => {
      const record = row.record || {};
      const details = [].concat(row.errors || [], row.warnings || []).join('; ');
      const badge = row.status === 'valid'
        ? 'bg-success-subtle text-success'
        : row.status === 'empty'
          ? 'bg-secondary-subtle text-secondary'
          : 'bg-danger-subtle text-danger';
      return `<tr>
        <td>${row.rowNumber}</td>
        <td>${escapeHtml(record.title || '—')}</td>
        <td>${escapeHtml(record.subject || '—')}</td>
        <td><span class="badge ${badge}">${escapeHtml(row.status)}</span></td>
        <td class="small text-muted">${escapeHtml(details)}</td>
      </tr>`;
    }).join('');
    if (report.mappingErrors && report.mappingErrors.length) {
      showImportAlert(report.mappingErrors.join(' '));
      confirmImportBtn.disabled = true;
    } else if (report.isBackup && summary.existingDuplicates > 0) {
      showImportAlert(
        `Non-empty database detected: ${summary.existingDuplicates} existing resource(s) match this backup and will be skipped without updating existing records. A clean destination database is recommended for full catalogue restoration.`,
        'warning'
      );
      confirmImportBtn.disabled = !(summary.insertable > 0);
    } else {
      importAlert.className = 'alert d-none';
      confirmImportBtn.disabled = !(summary.insertable > 0);
    }
  }

  async function exportResourcesBackup() {
    if (!exportBackupBtn) return;
    exportBackupBtn.disabled = true;
    if (exportBackupSpinner) exportBackupSpinner.classList.remove('d-none');

    try {
      const response = await ssrFetch('/api/resources/export', {
        method: 'GET',
        cache: 'no-store'
      });
      if (!response.ok) {
        const errData = await response.json().catch(() => ({}));
        throw new Error(errData.message || `Backup export failed (HTTP ${response.status}).`);
      }

      const disposition = response.headers.get('Content-Disposition') || '';
      const filenameMatch = disposition.match(/filename="([^"]+)"/i);
      const filename = filenameMatch ? filenameMatch[1] : 'ssr-resource-backup.xlsx';

      const blob = await response.blob();
      const objectUrl = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(objectUrl);

      showAlert('Resource catalogue backup (.xlsx) downloaded.', 'success');
    } catch (error) {
      console.error('Export backup error:', error);
      showAlert(error.message || 'Could not export backup.', 'danger');
    } finally {
      exportBackupBtn.disabled = false;
      if (exportBackupSpinner) exportBackupSpinner.classList.add('d-none');
    }
  }

  async function previewImport() {
    const file = importFile.files[0];
    if (!file) {
      showImportAlert('Choose a CSV or XLSX file first.');
      return;
    }
    const formData = new FormData();
    formData.append('file', file);
    formData.append('mapping', JSON.stringify(getImportMapping()));
    try {
      const response = await ssrFetch('/api/resources/import/preview', { method: 'POST', body: formData });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.message || 'The file could not be previewed.');
      renderImportPreview(result.data);
    } catch (error) {
      showImportAlert(error.message);
    }
  }

  async function confirmImport() {
    const file = importFile.files[0];
    if (!file || !importState.report || !importState.report.summary.insertable) return;
    confirmImportBtn.disabled = true;
    importSpinner.classList.remove('d-none');
    const formData = new FormData();
    formData.append('file', file);
    formData.append('mapping', JSON.stringify(getImportMapping()));
    formData.append('confirmed', 'true');
    try {
      const response = await ssrFetch('/api/resources/import/confirm', { method: 'POST', body: formData });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.message || 'The import failed.');
      showImportAlert(
        `${result.data.inserted} resource(s) imported. ${result.data.skipped} duplicate(s) skipped (existing resources were not updated).`,
        'success'
      );
      confirmImportBtn.disabled = true;
      await loadResources();
    } catch (error) {
      showImportAlert(error.message);
      confirmImportBtn.disabled = false;
    } finally {
      importSpinner.classList.add('d-none');
    }
  }

  async function selectAllFiltered() {
    try {
      selectionState.mode = 'all';
      selectionState.ids.clear();
      selectionState.excludedIds.clear();
      await refreshSelectionCount();
    } catch (error) {
      resetSelection();
      showAlert(error.message, 'danger');
    }
  }

  async function invertSelection() {
    if (selectionState.mode === 'all') {
      resetSelection();
      return;
    }
    selectionState.mode = 'all';
    selectionState.excludedIds = new Set(selectionState.ids);
    selectionState.ids.clear();
    await refreshSelectionCount();
  }

  function openBulkDelete() {
    if (!selectionState.count) {
      showAlert('Select at least one resource before deleting.', 'danger');
      return;
    }
    bulkDeleteCount.textContent = selectionState.count;
    bulkDeleteModal.show();
  }

  async function confirmBulkDelete() {
    confirmBulkDeleteBtn.disabled = true;
    try {
      const response = await ssrFetch('/api/resources/bulk-delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmed: true, selection: getSelectionPayload() })
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.message || 'Bulk deletion failed.');
      bulkDeleteModal.hide();
      showAlert(result.message, 'success');
      resetSelection();
      if (paginationState.page > 1 && allResources.length === result.data.deleted) paginationState.page -= 1;
      await loadResources();
    } catch (error) {
      showAlert(error.message, 'danger');
    } finally {
      confirmBulkDeleteBtn.disabled = false;
    }
  }

  // Event Listeners
  if (openAddModalBtn) openAddModalBtn.addEventListener('click', resetForm);
  if (emptyAddBtn) emptyAddBtn.addEventListener('click', resetForm);
  if (refreshBtn) refreshBtn.addEventListener('click', loadResources);
  if (exportBackupBtn) exportBackupBtn.addEventListener('click', exportResourcesBackup);
  if (refreshAssessmentBtn) refreshAssessmentBtn.addEventListener('click', loadAssessmentDashboard);
  if (stopAllAssessmentsBtn) stopAllAssessmentsBtn.addEventListener('click', stopAllAssessments);
  document.querySelectorAll('.assessment-action-btn').forEach((button) => {
    button.addEventListener('click', () => queueAssessment(button.dataset.assessmentMode));
  });
  if (assessmentHistoryBody) assessmentHistoryBody.addEventListener('click', (event) => {
    const retry = event.target.closest('.retry-assessment-btn');
    const cancel = event.target.closest('.cancel-assessment-btn');
    if (retry) retryAssessment(retry.dataset.jobId);
    if (cancel) cancelAssessment(cancel.dataset.jobId);
  });
  const previewImportBtn = document.getElementById('previewImportBtn');
  if (previewImportBtn) previewImportBtn.addEventListener('click', previewImport);
  if (confirmImportBtn) confirmImportBtn.addEventListener('click', confirmImport);
  if (selectAllResourcesBtn) selectAllResourcesBtn.addEventListener('click', selectAllFiltered);
  if (invertSelectionBtn) invertSelectionBtn.addEventListener('click', () => {
    invertSelection().catch((error) => showAlert(error.message, 'danger'));
  });
  if (unselectAllResourcesBtn) unselectAllResourcesBtn.addEventListener('click', resetSelection);
  if (deleteSelectedBtn) deleteSelectedBtn.addEventListener('click', openBulkDelete);
  if (confirmBulkDeleteBtn) confirmBulkDeleteBtn.addEventListener('click', confirmBulkDelete);
  if (selectPageResources) selectPageResources.addEventListener('change', () => {
    allResources.forEach((resource) => {
      toggleResourceSelection(Number(resource.id), selectPageResources.checked);
    });
  });
  function resetToFirstPageAndLoad() {
    paginationState.page = 1;
    resetSelection();
    loadResources();
  }
  if (searchInput) searchInput.addEventListener('change', resetToFirstPageAndLoad);
  if (subjectFilter) subjectFilter.addEventListener('change', resetToFirstPageAndLoad);
  if (difficultyFilter) difficultyFilter.addEventListener('change', resetToFirstPageAndLoad);
  if (typeFilter) typeFilter.addEventListener('change', resetToFirstPageAndLoad);
  if (statusFilter) statusFilter.addEventListener('change', resetToFirstPageAndLoad);
  if (sortSelect) sortSelect.addEventListener('change', resetToFirstPageAndLoad);
  if (paginationList) paginationList.addEventListener('click', (event) => {
    const pageButton = event.target.closest('.manage-page-btn');
    if (!pageButton) return;
    paginationState.page = Number.parseInt(pageButton.dataset.page, 10);
    loadResources();
  });
  if (analyzeResourceBtn) analyzeResourceBtn.addEventListener('click', analyzeCurrentResource);
  if (approveAnalysisCheckbox) approveAnalysisCheckbox.addEventListener('change', handleApprovalChange);
  if (analysisConfidencePercent) {
    document.getElementById('analysisConfidence').addEventListener('input', updateConfidenceDisplay);
  }
  [
    'analysisDescription',
    'analysisSubject',
    'analysisTopics',
    'analysisKeywords',
    'analysisDifficulty',
    'analysisPrerequisites',
    'analysisResourceType',
    'analysisDifficultyReason',
    'analysisConfidence'
  ].forEach((id) => {
    document.getElementById(id).addEventListener('input', handleReviewEdit);
    document.getElementById(id).addEventListener('change', handleReviewEdit);
  });
  ['modalTitle', 'modalDescription', 'modalUrl'].forEach((id) => {
    document.getElementById(id).addEventListener('input', markAnalysisStaleIfSourceChanged);
  });

  // Table action clicks (Edit / Delete)
  tableBody.addEventListener('click', async function (event) {
    const selectionCheckbox = event.target.closest('.resource-select-checkbox');
    const editBtn = event.target.closest('.edit-resource-btn');
    const deleteBtn = event.target.closest('.delete-resource-btn');

    if (selectionCheckbox) {
      toggleResourceSelection(Number(selectionCheckbox.dataset.id), selectionCheckbox.checked);
      return;
    }

    if (editBtn) {
      const id = parseInt(editBtn.dataset.id, 10);
      const res = allResources.find((r) => r.id === id);
      if (res) {
        openEditModal(res);
      } else {
        try {
          const resp = await ssrFetch(`/api/resources/${id}`);
          if (resp.ok) {
            openEditModal(await resp.json());
          }
        } catch (fetchErr) {
          showAlert('Failed to load resource details.', 'danger');
        }
      }
    }

    if (deleteBtn) {
      const id = parseInt(deleteBtn.dataset.id, 10);
      const res = allResources.find((r) => r.id === id);
      pendingDeleteId = id;
      deleteTargetTitle.textContent = res ? res.title : `Resource #${id}`;
      deleteTargetMeta.textContent = res ? `${res.subject} • ${res.difficulty} • ${res.resource_type || ''}` : '';
      deleteModal.show();
    }
  });

  // Confirm Delete
  confirmDeleteBtn.addEventListener('click', async function () {
    if (!pendingDeleteId) return;

    confirmDeleteBtn.disabled = true;
    deleteSpinner.classList.remove('d-none');

    try {
      const resp = await ssrFetch(`/api/resources/${pendingDeleteId}`, {
        method: 'DELETE'
      });

      if (!resp.ok) {
        const errData = await resp.json().catch(() => ({}));
        throw new Error(errData.message || `Deletion failed with status ${resp.status}`);
      }

      deleteModal.hide();
      showAlert('Resource deleted successfully from PostgreSQL.', 'success');
      await loadResources();
    } catch (delError) {
      console.error('Delete error:', delError);
      showAlert(`Could not delete resource: ${delError.message}`, 'danger');
    } finally {
      confirmDeleteBtn.disabled = false;
      deleteSpinner.classList.add('d-none');
      pendingDeleteId = null;
    }
  });

  // Form Submission (Add or Edit)
  resourceForm.addEventListener('submit', async function (event) {
    event.preventDefault();
    if (saveInProgress) return;
    modalFormAlert.classList.add('d-none');

    const id = document.getElementById('modalResourceId').value;
    const isEdit = Boolean(id);

    const formValues = {
      title: document.getElementById('modalTitle').value.trim(),
      subject: document.getElementById('modalSubject').value.trim(),
      difficulty: document.getElementById('modalDifficulty').value.trim(),
      resource_type: document.getElementById('modalResourceType').value.trim(),
      keyword: document.getElementById('modalKeyword').value.trim(),
      url: document.getElementById('modalUrl').value.trim(),
      description: document.getElementById('modalDescription').value.trim()
    };
    const payload = { ...formValues };

    if (approveAnalysisCheckbox.checked) {
      if (!analysisState.metadata || analysisState.stale) {
        modalFormAlert.textContent = 'Analyze the current title and description again before approving metadata.';
        modalFormAlert.classList.remove('d-none');
        return;
      }

      const reviewedMetadata = getReviewedMetadata();
      const reviewError = validateReviewedMetadata(reviewedMetadata);
      if (reviewError) {
        modalFormAlert.textContent = reviewError;
        modalFormAlert.classList.remove('d-none');
        return;
      }

      payload.description = reviewedMetadata.description;
      payload.subject = reviewedMetadata.subject;
      payload.keyword = reviewedMetadata.keywords.join(', ');
      payload.difficulty = reviewedMetadata.difficulty;
      payload.resource_type = reviewedMetadata.resource_type;
      payload.analysis = {
        status: 'approved',
        metadata: reviewedMetadata
      };
    }

    // Client-side quick validation
    const missing = [];
    if (!payload.title) missing.push('Title');
    if (!payload.subject) missing.push('Subject');
    if (!payload.difficulty) missing.push('Difficulty Level');
    if (!payload.resource_type) missing.push('Resource Type');
    if (!payload.keyword) missing.push('Keywords');
    if (!payload.url) missing.push('Resource URL');

    if (missing.length > 0) {
      modalFormAlert.textContent = 'Please fill in all required fields: ' + missing.join(', ');
      modalFormAlert.classList.remove('d-none');
      return;
    }

    saveInProgress = true;
    saveResourceBtn.disabled = true;
    saveSpinner.classList.remove('d-none');

    try {
      const url = isEdit ? `/api/resources/${id}` : '/api/resources';
      const method = isEdit ? 'PUT' : 'POST';

      const response = await ssrFetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      const result = await response.json().catch(() => ({}));

      if (!response.ok) {
        const errMsg = result.errors ? result.errors.join(' ') : result.message || 'Operation failed.';
        throw new Error(errMsg);
      }

      resourceModal.hide();
      showAlert(
        isEdit
          ? 'Resource updated successfully in PostgreSQL.'
          : 'New resource created successfully in PostgreSQL.',
        'success'
      );
      await loadResources();
    } catch (saveError) {
      console.error('Save error:', saveError);
      modalFormAlert.textContent = saveError.message || 'Failed to save resource.';
      modalFormAlert.classList.remove('d-none');
    } finally {
      saveInProgress = false;
      saveResourceBtn.disabled = false;
      saveSpinner.classList.add('d-none');
    }
  });

  // Initial load
  loadResources();
  loadAssessmentDashboard();
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { createAssessmentPoller };
}
