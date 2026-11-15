(function () {
  'use strict';

  const PAGE_SIZE = 12;
  const HISTORY_KEY = 'ssr-search-history';

  const root = document.getElementById('cataloguePageRoot');
  const form = document.getElementById('resourceFilterForm');
  const subject = document.getElementById('resourceSubject');
  const keyword = document.getElementById('resourceKeyword');
  const difficulty = document.getElementById('resourceDifficulty');
  const sort = document.getElementById('sortResources');
  const results = document.getElementById('resourceResults');
  const count = document.getElementById('resultCount');
  const pageIndicator = document.getElementById('pageIndicator');
  const loading = document.getElementById('resourceLoading');
  const error = document.getElementById('resourceError');
  const paginationNav = document.getElementById('cataloguePagination');
  const paginationSummary = document.getElementById('paginationSummary');
  const paginationList = document.getElementById('cataloguePaginationList');

  let paginationState = {
    page: Math.max(Number.parseInt((root && root.dataset.initialPage) || '1', 10) || 1, 1),
    limit: PAGE_SIZE,
    total: 0,
    totalPages: 0
  };
  let requestCounter = 0;

  function parseStateFromLocation() {
    const params = new URLSearchParams(window.location.search);
    const parsedPage = Number.parseInt(params.get('page') || '', 10);
    const rawSubject = params.get('subject') || '';

    if (rawSubject && !Array.from(subject.options).some((opt) => opt.value === rawSubject)) {
      subject.add(new Option(rawSubject, rawSubject));
    }

    subject.value = rawSubject;
    keyword.value = params.get('keyword') || params.get('search') || '';
    difficulty.value = params.get('difficulty') || '';
    sort.value = params.get('sort') || 'newest';
    paginationState.page = Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : 1;
  }

  function buildUrlQuery(pageNumber) {
    const params = new URLSearchParams();
    params.set('page', String(Math.max(Number.parseInt(pageNumber, 10) || 1, 1)));
    if (subject.value) params.set('subject', subject.value);
    if (keyword.value.trim()) params.set('keyword', keyword.value.trim());
    if (difficulty.value) params.set('difficulty', difficulty.value);
    if (sort.value && sort.value !== 'newest') params.set('sort', sort.value);
    return params;
  }

  function syncHistoryUrl(pageNumber, mode) {
    const params = buildUrlQuery(pageNumber);
    const nextUrl = `${window.location.pathname}?${params.toString()}`;
    const currentUrl = `${window.location.pathname}${window.location.search}`;
    if (nextUrl === currentUrl) return;
    if (mode === 'push') {
      window.history.pushState({ page: pageNumber }, '', nextUrl);
    } else if (mode === 'replace') {
      window.history.replaceState({ page: pageNumber }, '', nextUrl);
    }
  }

  function saveSearchToHistory() {
    const subVal = subject.value || '';
    const kwVal = keyword.value.trim();
    const diffVal = difficulty.value || '';
    if (!subVal && !kwVal && !diffVal) return;

    let history = [];
    try {
      const parsed = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
      if (Array.isArray(parsed)) history = parsed;
    } catch (storageError) {
      try {
        localStorage.removeItem(HISTORY_KEY);
      } catch (removeError) {
        /* Storage unavailable. */
      }
    }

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
      localStorage.setItem(HISTORY_KEY, JSON.stringify(deduplicated.slice(0, 20)));
    } catch (storageError) {
      /* Storage unavailable. */
    }
  }

  function getVisiblePageTokens(currentPage, totalPages) {
    if (totalPages <= 7) {
      const pages = [];
      for (let i = 1; i <= totalPages; i += 1) pages.push(i);
      return pages;
    }

    const tokens = [1];
    const start = Math.max(2, currentPage - 2);
    const end = Math.min(totalPages - 1, currentPage + 2);

    if (start > 2) tokens.push('ellipsis-left');
    for (let i = start; i <= end; i += 1) tokens.push(i);
    if (end < totalPages - 1) tokens.push('ellipsis-right');
    tokens.push(totalPages);

    return tokens;
  }

  function renderPagination() {
    const total = Number(paginationState.total) || 0;
    const totalPages = Number(paginationState.totalPages) || 0;
    const currentPage = Number(paginationState.page) || 1;

    if (total === 0 || totalPages === 0) {
      paginationNav.hidden = true;
      paginationList.innerHTML = '';
      paginationSummary.textContent = '';
      return;
    }

    paginationNav.hidden = false;
    paginationSummary.textContent = `Page ${currentPage} of ${totalPages} (${total} total resource${total === 1 ? '' : 's'})`;

    const items = [];
    items.push(
      `<li class="page-item ${currentPage <= 1 ? 'disabled' : ''}">
        <button class="page-link" type="button" data-page="${currentPage - 1}" ${currentPage <= 1 ? 'disabled tabindex="-1" aria-disabled="true"' : ''} aria-label="Previous page">
          <i class="bi bi-chevron-left me-1" aria-hidden="true"></i>Previous
        </button>
      </li>`
    );

    const tokens = getVisiblePageTokens(currentPage, totalPages);
    tokens.forEach(function (token) {
      if (typeof token !== 'number') {
        items.push(
          '<li class="page-item disabled"><span class="page-link" aria-hidden="true">&hellip;</span></li>'
        );
        return;
      }
      const isCurrent = token === currentPage;
      items.push(
        `<li class="page-item ${isCurrent ? 'active' : ''}">
          <button class="page-link" type="button" data-page="${token}" ${isCurrent ? 'aria-current="page"' : ''}>${token}</button>
        </li>`
      );
    });

    items.push(
      `<li class="page-item ${currentPage >= totalPages ? 'disabled' : ''}">
        <button class="page-link" type="button" data-page="${currentPage + 1}" ${currentPage >= totalPages ? 'disabled tabindex="-1" aria-disabled="true"' : ''} aria-label="Next page">
          Next<i class="bi bi-chevron-right ms-1" aria-hidden="true"></i>
        </button>
      </li>`
    );

    paginationList.innerHTML = items.join('');
  }

  function renderPageResults(items) {
    const total = Number(paginationState.total) || 0;
    const totalPages = Number(paginationState.totalPages) || 0;
    const currentPage = Number(paginationState.page) || 1;
    const limit = Number(paginationState.limit) || PAGE_SIZE;

    if (!items.length || total === 0) {
      count.textContent = '0 resources found';
      pageIndicator.textContent = totalPages ? `Page ${currentPage} of ${totalPages}` : '';
      results.innerHTML =
        '<div class="state-card">' +
        '<i class="bi bi-search empty-icon" aria-hidden="true"></i>' +
        '<h2>No matching resources found</h2>' +
        '<p>Try broadening your keyword, choosing another subject, or resetting filters.</p>' +
        '<button type="button" id="resetCatalogueFiltersBtn" class="btn btn-outline-primary btn-sm mt-2">Reset Filters</button>' +
        '</div>';
      const resetBtn = document.getElementById('resetCatalogueFiltersBtn');
      if (resetBtn) {
        resetBtn.addEventListener('click', function () {
          subject.value = '';
          keyword.value = '';
          difficulty.value = '';
          sort.value = 'newest';
          loadPage(1, { historyMode: 'push' });
        });
      }
      renderPagination();
      return;
    }

    const startItem = (currentPage - 1) * limit + 1;
    const endItem = startItem + items.length - 1;
    count.textContent = `Showing ${startItem}\u2013${endItem} of ${total} resource${total === 1 ? '' : 's'}`;
    pageIndicator.textContent = `Page ${currentPage} of ${totalPages} \u2022 ${total} total`;
    results.innerHTML = window.ssrResourceCards.renderList(items);
    renderPagination();
  }

  async function loadPage(targetPage, options) {
    const opts = options || {};
    const requestedPage = Math.max(Number.parseInt(targetPage, 10) || 1, 1);
    const currentRequestId = ++requestCounter;

    loading.hidden = false;
    error.hidden = true;

    const apiParams = new URLSearchParams({
      page: String(requestedPage),
      limit: String(PAGE_SIZE),
      sort: sort.value || 'newest'
    });
    if (subject.value) apiParams.set('subject', subject.value);
    if (keyword.value.trim()) apiParams.set('search', keyword.value.trim());
    if (difficulty.value) apiParams.set('difficulty', difficulty.value);

    try {
      const response = await fetch(`/api/resources?${apiParams.toString()}`);
      if (!response.ok) {
        throw new Error(`Catalogue request failed (HTTP ${response.status})`);
      }
      const payload = await response.json();
      if (currentRequestId !== requestCounter) return;

      const items = Array.isArray(payload)
        ? payload.slice(0, PAGE_SIZE)
        : Array.isArray(payload && payload.data)
          ? payload.data
          : [];
      paginationState = (payload && payload.pagination) || {
        page: 1,
        limit: PAGE_SIZE,
        total: items.length,
        totalPages: items.length > 0 ? 1 : 0
      };

      const historyMode =
        opts.historyMode || (paginationState.page !== requestedPage ? 'replace' : null);
      if (historyMode) {
        syncHistoryUrl(paginationState.page, historyMode);
      }

      renderPageResults(items);
      if (opts.scrollTop && root) {
        root.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    } catch (requestError) {
      if (currentRequestId !== requestCounter) return;
      error.hidden = false;
      count.textContent = 'Resources unavailable';
      pageIndicator.textContent = '';
      paginationNav.hidden = true;
    } finally {
      if (currentRequestId === requestCounter) {
        loading.hidden = true;
      }
    }
  }

  if (subject.value || keyword.value || difficulty.value) {
    saveSearchToHistory();
  }

  form.addEventListener('submit', function (event) {
    event.preventDefault();
    saveSearchToHistory();
    loadPage(1, { historyMode: 'push' });
  });

  sort.addEventListener('change', function () {
    loadPage(1, { historyMode: 'push' });
  });

  paginationList.addEventListener('click', function (event) {
    const button = event.target.closest('button[data-page]');
    if (!button || button.disabled) return;
    const nextPage = Number.parseInt(button.getAttribute('data-page') || '', 10);
    if (!Number.isFinite(nextPage) || nextPage < 1 || nextPage === paginationState.page) return;
    loadPage(nextPage, { historyMode: 'push', scrollTop: true });
  });

  window.addEventListener('popstate', function () {
    parseStateFromLocation();
    loadPage(paginationState.page);
  });

  parseStateFromLocation();
  loadPage(paginationState.page, { historyMode: 'replace' });
})();
