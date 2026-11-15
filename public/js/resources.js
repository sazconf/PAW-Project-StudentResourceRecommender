(function () {
  'use strict';

  const form = document.getElementById('resourceFilterForm');
  const naturalSearchForm = document.getElementById('naturalSearchForm');
  const naturalSearchQuery = document.getElementById('naturalSearchQuery');
  const naturalSearchButton = document.getElementById('naturalSearchButton');
  const naturalSearchSpinner = document.getElementById('naturalSearchSpinner');
  const naturalSearchButtonText = document.getElementById('naturalSearchButtonText');
  const naturalSearchStatus = document.getElementById('naturalSearchStatus');
  const naturalSearchError = document.getElementById('naturalSearchError');
  const subject = document.getElementById('resourceSubject');
  const keyword = document.getElementById('resourceKeyword');
  const difficulty = document.getElementById('resourceDifficulty');
  const sort = document.getElementById('sortResources');
  const results = document.getElementById('resourceResults');
  const count = document.getElementById('resultCount');
  const loading = document.getElementById('resourceLoading');
  const error = document.getElementById('resourceError');
  let allResources = [];
  let resourcesReady;
  let discoveryMode = false;
  let naturalSearchInProgress = false;

  const params = new URLSearchParams(window.location.search);
  subject.value = params.get('subject') || '';
  keyword.value = params.get('keyword') || '';
  difficulty.value = params.get('difficulty') || '';

  function relevance(resource) {
    const query = keyword.value.trim().toLowerCase();
    if (!query) return 0;
    const text = `${resource.title || ''} ${resource.description || ''} ${resource.subject || ''} ${resource.keyword || ''}`.toLowerCase();
    return text.includes(query) ? 1 : 0;
  }

  function safeExternalUrl(value) {
    try {
      const parsed = new URL(String(value || ''));
      return parsed.protocol === 'http:' || parsed.protocol === 'https:'
        ? parsed.href
        : '';
    } catch (urlError) {
      return '';
    }
  }

  function renderResources() {
    const query = keyword.value.trim().toLowerCase();
    let filtered = allResources.filter(function (resource) {
      const text = `${resource.title || ''} ${resource.description || ''} ${resource.subject || ''} ${resource.keyword || ''}`.toLowerCase();
      const matchesSubject = !subject.value || (resource.subject || '').toLowerCase() === subject.value.toLowerCase();
      const matchesDifficulty = !difficulty.value || (resource.difficulty || '').toLowerCase() === difficulty.value.toLowerCase();
      const matchesKeyword = !query || text.includes(query);

      return matchesSubject && matchesDifficulty && matchesKeyword;
    });

    const difficultyOrder = { beginner: 1, intermediate: 2, advanced: 3 };

    filtered.sort(function (a, b) {
      if (sort.value === 'title') return (a.title || '').localeCompare(b.title || '');
      if (sort.value === 'difficulty') {
        const orderA = difficultyOrder[(a.difficulty || '').toLowerCase()] || 4;
        const orderB = difficultyOrder[(b.difficulty || '').toLowerCase()] || 4;
        if (orderA !== orderB) return orderA - orderB;
        return (a.title || '').localeCompare(b.title || '');
      }
      if (discoveryMode) return (b.relevanceScore || 0) - (a.relevanceScore || 0);
      return relevance(b) - relevance(a);
    });

    count.textContent = `${filtered.length} resource${filtered.length === 1 ? '' : 's'} found`;
    if (!filtered.length) {
      results.innerHTML =
        discoveryMode
          ? '<div class="state-card"><i class="bi bi-stars empty-icon"></i><h2>No relevant resources found</h2><p>No matching resource was found in the approved PostgreSQL catalogue. Try describing your goal another way.</p></div>'
          : '<div class="state-card"><i class="bi bi-search empty-icon"></i><h2>No matching resources</h2><p>Try a different subject, keyword, or difficulty level.</p></div>';
      return;
    }

    results.innerHTML = filtered
      .map(function (resource) {
        const type =
          resource.resource_type ||
          (/video|tutorial/i.test(resource.title) ? 'Video Tutorial' : 'Article / Guide');
        const isVideo = /video|tutorial/i.test(type) || /video|tutorial/i.test(resource.title);
        const score = relevance(resource);
        const topics = Array.isArray(resource.topics)
          ? resource.topics.slice(0, 5).filter(Boolean)
          : [];
        const resourceUrl = safeExternalUrl(resource.url);
        const topicMarkup = topics.length
          ? `<div class="resource-topics">${topics.map((topic) => `<span class="history-tag">${escapeHtml(topic)}</span>`).join('')}</div>`
          : '';
        const explanationMarkup = resource.recommendationReason
          ? `<div class="recommendation-explanation"><i class="bi bi-lightbulb me-1" aria-hidden="true"></i>${escapeHtml(resource.recommendationReason)}</div>`
          : '';
        const linkMarkup = resourceUrl
          ? `<a class="btn btn-outline-success btn-sm" href="${escapeAttribute(resourceUrl)}" target="_blank" rel="noopener noreferrer">
            <i class="bi bi-box-arrow-up-right me-1"></i>Open Resource
          </a>`
          : '<span class="text-muted small">Link unavailable</span>';

        return `<article class="resource-card">
        <div class="resource-thumb ${isVideo ? 'video' : ''}">
          <i class="bi ${isVideo ? 'bi-play-circle' : 'bi-file-earmark-text'}" aria-hidden="true"></i>
        </div>
        <div class="resource-content">
          <h2>${escapeHtml(resource.title)}</h2>
          <div class="resource-meta">
            <span class="meta-badge"><i class="bi bi-tag me-1"></i>${escapeHtml(resource.subject)}</span>
            <span class="meta-badge"><i class="bi bi-file-earmark me-1"></i>${escapeHtml(type)}</span>
            <span class="meta-badge difficulty">${escapeHtml(resource.difficulty)}</span>
          </div>
          <p>${escapeHtml(resource.description || 'No description available.')}</p>
            ${topicMarkup}
            ${explanationMarkup}
        </div>
        <div class="resource-action">
            ${score || resource.relevanceScore ? `<div class="relevance"><i class="bi bi-check-circle me-1"></i>${resource.relevanceScore ? `${escapeHtml(resource.relevanceScore)}% match` : 'Relevant to search'}</div>` : ''}
            ${linkMarkup}
        </div>
      </article>`;
      })
      .join('');
  }

  function escapeHtml(value) {
    return String(value || '').replace(/[&<>"']/g, function (char) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[char];
    });
  }
  function escapeAttribute(value) {
    return escapeHtml(value);
  }

  async function loadResources() {
    discoveryMode = false;
    loading.hidden = false;
    error.hidden = true;
    try {
      const response = await fetch('/api/resources');
      if (!response.ok) throw new Error('Resource request failed');
      const data = await response.json();
      allResources = Array.isArray(data) ? data : data.data || [];
      renderResources();
    } catch (requestError) {
      error.hidden = false;
      count.textContent = 'Resources unavailable';
    } finally {
      loading.hidden = true;
    }
  }

  async function runNaturalSearch(query) {
    if (naturalSearchInProgress) return;
    const trimmedQuery = query.trim();
    if (!trimmedQuery) {
      naturalSearchError.textContent = 'Enter a learning goal or question first.';
      naturalSearchError.hidden = false;
      return;
    }

    naturalSearchInProgress = true;
    naturalSearchButton.disabled = true;
    naturalSearchSpinner.classList.remove('d-none');
    naturalSearchButtonText.textContent = 'Finding resources...';
    naturalSearchError.hidden = true;
    naturalSearchStatus.textContent = 'Interpreting your learning goal and searching approved resources...';

    try {
      const response = await fetch('/api/recommendations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: trimmedQuery })
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(payload.message || 'The intelligent search request failed.');
      }
      if (!payload || payload.status !== 'ok' || !Array.isArray(payload.resources)) {
        throw new Error('The search service returned an unexpected response.');
      }

      discoveryMode = true;
      allResources = payload.resources;
      subject.value = '';
      keyword.value = '';
      difficulty.value = '';
      const sourceLabel = payload.intent && payload.intent.source === 'fallback'
        ? 'Basic keyword matching was used because AI interpretation was unavailable.'
        : 'AI interpreted your goal and matched it against approved catalogue data.';
      naturalSearchStatus.textContent = `${sourceLabel} ${payload.resources.length} result${payload.resources.length === 1 ? '' : 's'} found.`;
      renderResources();
    } catch (searchError) {
      naturalSearchError.textContent = searchError.message || 'Could not search resources. Please try again.';
      naturalSearchError.hidden = false;
      naturalSearchStatus.textContent = 'Search was not completed.';
    } finally {
      naturalSearchInProgress = false;
      naturalSearchButton.disabled = false;
      naturalSearchSpinner.classList.add('d-none');
      naturalSearchButtonText.textContent = 'Find with AI';
    }
  }

  function readHistory() {
    try {
      const history = JSON.parse(localStorage.getItem('ssr-search-history') || '[]');
      return Array.isArray(history) ? history : [];
    } catch (storageError) {
      try {
        localStorage.removeItem('ssr-search-history');
      } catch (removeError) {
        /* Storage is unavailable. */
      }
      return [];
    }
  }

  function saveSearchToHistory() {
    const history = readHistory();
    const subVal = subject.value || '';
    const kwVal = keyword.value.trim();
    const diffVal = difficulty.value || '';

    // Only record if at least one field has input
    if (!subVal && !kwVal && !diffVal) return;

    const search = {
      subject: subVal,
      keyword: kwVal,
      difficulty: diffVal,
      createdAt: new Date().toISOString()
    };
    const searchKey = `${search.subject}|${search.keyword.toLowerCase()}|${search.difficulty}`;
    const deduplicated = history.filter(function (entry) {
      return (
        `${entry.subject || ''}|${(entry.keyword || '').trim().toLowerCase()}|${entry.difficulty || ''}` !==
        searchKey
      );
    });
    deduplicated.unshift(search);
    try {
      localStorage.setItem('ssr-search-history', JSON.stringify(deduplicated.slice(0, 20)));
    } catch (storageError) {
      /* Storage is unavailable. */
    }
  }

  // If user arrived with search parameters (from Home page or direct link), record to history
  if (subject.value || keyword.value || difficulty.value) {
    saveSearchToHistory();
  }

  form.addEventListener('submit', async function (event) {
    event.preventDefault();
    await resourcesReady;
    const nextParams = new URLSearchParams(new FormData(form));
    saveSearchToHistory();
    window.history.replaceState({}, '', `/resources?${nextParams.toString()}`);
    await loadResources();
    renderResources();
  });

  naturalSearchForm.addEventListener('submit', function (event) {
    event.preventDefault();
    runNaturalSearch(naturalSearchQuery.value);
  });

  sort.addEventListener('change', renderResources);
  resourcesReady = loadResources();
})();
