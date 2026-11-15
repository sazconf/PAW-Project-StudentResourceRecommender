(function () {
  'use strict';

  const PREVIEW_LIMIT = 12;
  const HISTORY_KEY = 'ssr-search-history';

  const naturalSearchForm = document.getElementById('naturalSearchForm');
  const naturalSearchQuery = document.getElementById('naturalSearchQuery');
  const naturalSearchButton = document.getElementById('naturalSearchButton');
  const naturalSearchSpinner = document.getElementById('naturalSearchSpinner');
  const naturalSearchButtonText = document.getElementById('naturalSearchButtonText');
  const naturalSearchStatus = document.getElementById('naturalSearchStatus');
  const naturalSearchError = document.getElementById('naturalSearchError');

  const previewSectionEyebrow = document.getElementById('previewSectionEyebrow');
  const previewSectionHeading = document.getElementById('previewSectionHeading');
  const resultCount = document.getElementById('resultCount');
  const resetAiSearchBtn = document.getElementById('resetAiSearchBtn');
  const resourceLoading = document.getElementById('resourceLoading');
  const resourceError = document.getElementById('resourceError');
  const resourceResults = document.getElementById('resourceResults');
  const previewTotalNote = document.getElementById('previewTotalNote');

  let previewResources = [];
  let previewPagination = { page: 1, limit: PREVIEW_LIMIT, total: 0, totalPages: 0 };
  let aiSearchInProgress = false;

  function renderEmptyState(isAiMode) {
    resourceResults.innerHTML = isAiMode
      ? '<div class="state-card"><i class="bi bi-stars empty-icon" aria-hidden="true"></i><h2>No matching catalogue resources found</h2><p>Try rephrasing your learning goal or browse the complete resource catalogue below.</p></div>'
      : '<div class="state-card"><i class="bi bi-inbox empty-icon" aria-hidden="true"></i><h2>No resources in the catalogue yet</h2><p>Check back later or sign in as an administrator to add resources.</p></div>';
  }

  function renderPreviewCards() {
    previewSectionEyebrow.textContent = 'CATALOGUE PREVIEW';
    previewSectionHeading.textContent = 'Featured Learning Resources';
    resetAiSearchBtn.hidden = true;
    resourceError.hidden = true;

    const total = Number(previewPagination.total) || previewResources.length;
    if (!previewResources.length) {
      resultCount.textContent = '0 resources available';
      previewTotalNote.textContent = 'No learning resources are currently available.';
      renderEmptyState(false);
      return;
    }

    resultCount.textContent = `Showing ${previewResources.length} of ${total} resource${total === 1 ? '' : 's'}`;
    previewTotalNote.textContent = `Showing ${previewResources.length} preview resource${previewResources.length === 1 ? '' : 's'} out of ${total} in the full catalogue.`;
    resourceResults.innerHTML = window.ssrResourceCards.renderList(previewResources);
  }

  function renderAiResults(resources) {
    previewSectionEyebrow.textContent = 'AI SEARCH RESULTS';
    previewSectionHeading.textContent = 'Matched Learning Resources';
    resetAiSearchBtn.hidden = false;
    resourceError.hidden = true;

    const items = Array.isArray(resources) ? resources : [];
    resultCount.textContent = `${items.length} resource${items.length === 1 ? '' : 's'} found`;

    if (!items.length) {
      renderEmptyState(true);
      return;
    }

    resourceResults.innerHTML = window.ssrResourceCards.renderList(items);
  }

  function saveSearchToHistory(queryText, count) {
    const trimmed = String(queryText || '').trim();
    if (!trimmed) return;
    try {
      const existing = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
      const list = Array.isArray(existing) ? existing : [];
      const deduplicated = list.filter(
        (entry) => String(entry && entry.keyword ? entry.keyword : '').trim().toLowerCase() !== trimmed.toLowerCase()
      );
      deduplicated.unshift({
        subject: 'AI Search',
        keyword: trimmed,
        difficulty: `${count} result${count === 1 ? '' : 's'}`,
        createdAt: new Date().toISOString()
      });
      localStorage.setItem(HISTORY_KEY, JSON.stringify(deduplicated.slice(0, 20)));
    } catch (storageError) {
      /* Browser storage unavailable. */
    }
  }

  async function loadPreviewResources() {
    resourceLoading.hidden = false;
    resourceError.hidden = true;
    try {
      const response = await fetch(`/api/resources?page=1&limit=${PREVIEW_LIMIT}&sort=newest`);
      if (!response.ok) {
        throw new Error(`Preview request failed (HTTP ${response.status})`);
      }
      const payload = await response.json();
      previewResources = Array.isArray(payload)
        ? payload.slice(0, PREVIEW_LIMIT)
        : Array.isArray(payload && payload.data)
          ? payload.data
          : [];
      previewPagination = (payload && payload.pagination) || {
        page: 1,
        limit: PREVIEW_LIMIT,
        total: previewResources.length,
        totalPages: previewResources.length > 0 ? 1 : 0
      };
      renderPreviewCards();
    } catch (error) {
      resourceError.hidden = false;
      resultCount.textContent = 'Preview unavailable';
    } finally {
      resourceLoading.hidden = true;
    }
  }

  async function runNaturalSearch(query) {
    if (aiSearchInProgress) return;
    const trimmed = String(query || '').trim();
    if (!trimmed) {
      naturalSearchError.textContent = 'Enter a learning goal, topic, or question first.';
      naturalSearchError.hidden = false;
      return;
    }

    aiSearchInProgress = true;
    naturalSearchButton.disabled = true;
    naturalSearchSpinner.classList.remove('d-none');
    naturalSearchButtonText.textContent = 'Searching...';
    naturalSearchError.hidden = true;
    naturalSearchStatus.textContent = 'Interpreting your learning goal and matching verified SSR resources...';

    try {
      const response = await fetch('/api/recommendations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: trimmed })
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(payload.message || 'The AI search request failed.');
      }

      const items = Array.isArray(payload && payload.recommendedResources)
        ? payload.recommendedResources
        : Array.isArray(payload && payload.resources)
          ? payload.resources
          : null;
      if (!payload || payload.status !== 'ok' || !items) {
        throw new Error('The search service returned an unexpected response.');
      }

      const sourceNote =
        payload.intent && payload.intent.source === 'fallback'
          ? 'Keyword fallback matching was used against approved catalogue data.'
          : 'AI interpreted your goal and matched verified SSR catalogue records.';
      naturalSearchStatus.textContent = `${sourceNote} ${items.length} result${items.length === 1 ? '' : 's'} found.`;

      saveSearchToHistory(trimmed, items.length);
      renderAiResults(items);
    } catch (searchError) {
      naturalSearchError.textContent = searchError.message || 'Could not complete AI search. Please try again.';
      naturalSearchError.hidden = false;
      naturalSearchStatus.textContent = 'Search was not completed.';
    } finally {
      aiSearchInProgress = false;
      naturalSearchButton.disabled = false;
      naturalSearchSpinner.classList.add('d-none');
      naturalSearchButtonText.innerHTML = '<i class="bi bi-stars me-1" aria-hidden="true"></i>Find with AI';
    }
  }

  naturalSearchForm.addEventListener('submit', function (event) {
    event.preventDefault();
    runNaturalSearch(naturalSearchQuery.value);
  });

  document.querySelectorAll('.topic-chip[data-ai-topic]').forEach(function (button) {
    button.addEventListener('click', function () {
      const topicQuery = button.getAttribute('data-ai-topic') || '';
      naturalSearchQuery.value = topicQuery;
      runNaturalSearch(topicQuery);
    });
  });

  resetAiSearchBtn.addEventListener('click', function () {
    naturalSearchError.hidden = true;
    naturalSearchStatus.textContent = 'AI Search matches your goal against verified SSR PostgreSQL catalogue records.';
    renderPreviewCards();
  });

  if (naturalSearchQuery && naturalSearchQuery.value.trim()) {
    loadPreviewResources().then(function () {
      runNaturalSearch(naturalSearchQuery.value);
    });
  } else {
    loadPreviewResources();
  }
})();
