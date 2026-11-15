(function () {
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

  const searchInput = document.getElementById('manageSearchInput');
  const subjectFilter = document.getElementById('manageSubjectFilter');
  const difficultyFilter = document.getElementById('manageDifficultyFilter');
  const refreshBtn = document.getElementById('refreshTableBtn');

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

  let allResources = [];
  let pendingDeleteId = null;
  let analysisState = {
    metadata: null,
    source: null,
    stale: false,
    approved: false
  };
  let saveInProgress = false;
  let analysisInProgress = false;

  function escapeHtml(value) {
    if (value === null || value === undefined) return '';
    return String(value).replace(/[&<>"']/g, function (char) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[char];
    });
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

  function getFilteredResources() {
    const term = (searchInput.value || '').trim().toLowerCase();
    const subject = subjectFilter.value;
    const difficulty = difficultyFilter.value;

    return allResources.filter((item) => {
      const matchesSubject = !subject || (item.subject || '').toLowerCase() === subject.toLowerCase();
      const matchesDifficulty = !difficulty || (item.difficulty || '').toLowerCase() === difficulty.toLowerCase();
      const text = `${item.title || ''} ${item.description || ''} ${item.keyword || ''} ${item.subject || ''}`.toLowerCase();
      const matchesSearch = !term || text.includes(term);

      return matchesSubject && matchesDifficulty && matchesSearch;
    });
  }

  function renderTable() {
    const filtered = getFilteredResources();

    if (allResources.length === 0) {
      tableWrap.hidden = true;
      emptyState.hidden = false;
      countLabel.textContent = '0 resources in database';
      return;
    }

    if (filtered.length === 0) {
      tableWrap.hidden = false;
      emptyState.hidden = true;
      countLabel.textContent = `0 of ${allResources.length} resources matched`;
      tableBody.innerHTML = `
        <tr>
          <td colspan="8" class="text-center py-4 text-muted">
            <i class="bi bi-search me-1"></i> No resources match the current filter.
          </td>
        </tr>
      `;
      return;
    }

    tableWrap.hidden = false;
    emptyState.hidden = true;
    countLabel.textContent = `Showing ${filtered.length} of ${allResources.length} resources`;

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
          <td class="text-muted small">#${escapeHtml(res.id)}</td>
          <td>
            <strong>${escapeHtml(res.title)}</strong>
            <p class="text-muted small mb-0 text-truncate" style="max-width: 340px;">${escapeHtml(res.description || 'No description provided.')}</p>
          </td>
          <td><span class="badge bg-light text-dark border">${escapeHtml(res.subject)}</span></td>
          <td>${keywords || '<span class="text-muted small">-</span>'}</td>
          <td><span class="badge ${diffClass}">${escapeHtml(res.difficulty)}</span></td>
          <td><small class="text-muted">${escapeHtml(res.resource_type || 'Article / Guide')}</small></td>
          <td>
            <a href="${escapeHtml(res.url)}" target="_blank" rel="noopener noreferrer" class="btn btn-outline-secondary btn-sm" title="Open external link">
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
  }

  async function loadResources() {
    loadingState.hidden = false;
    errorState.hidden = true;
    emptyState.hidden = true;
    tableWrap.hidden = true;

    try {
      const response = await fetch('/api/resources');
      if (!response.ok) {
        throw new Error(`Failed to fetch resources (HTTP ${response.status})`);
      }
      const data = await response.json();
      allResources = Array.isArray(data) ? data : data.data || [];
      renderTable();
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
      const response = await fetch('/api/resources/analyze', {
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

  // Event Listeners
  if (openAddModalBtn) openAddModalBtn.addEventListener('click', resetForm);
  if (emptyAddBtn) emptyAddBtn.addEventListener('click', resetForm);
  if (refreshBtn) refreshBtn.addEventListener('click', loadResources);
  if (searchInput) searchInput.addEventListener('input', renderTable);
  if (subjectFilter) subjectFilter.addEventListener('change', renderTable);
  if (difficultyFilter) difficultyFilter.addEventListener('change', renderTable);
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
    const editBtn = event.target.closest('.edit-resource-btn');
    const deleteBtn = event.target.closest('.delete-resource-btn');

    if (editBtn) {
      const id = parseInt(editBtn.dataset.id, 10);
      const res = allResources.find((r) => r.id === id);
      if (res) {
        openEditModal(res);
      } else {
        try {
          const resp = await fetch(`/api/resources/${id}`);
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
      const resp = await fetch(`/api/resources/${pendingDeleteId}`, {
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

      const response = await fetch(url, {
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
})();
