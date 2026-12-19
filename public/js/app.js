(function () {
  const sidebar = document.getElementById('mainSidebar');
  const menuButton = document.querySelector('.mobile-menu-button');
  const launcher = document.querySelector('.chatbot-launcher');
  const panel = document.getElementById('chatbotPanel');
  const closeButton = document.querySelector('.chatbot-close');

  if (menuButton && sidebar) {
    function closeSidebar() {
      sidebar.classList.remove('open');
      menuButton.setAttribute('aria-expanded', 'false');
    }

    menuButton.addEventListener('click', function () {
      const isOpen = sidebar.classList.toggle('open');
      menuButton.setAttribute('aria-expanded', String(isOpen));
    });

    document.addEventListener('click', function (event) {
      if (!sidebar.classList.contains('open')) return;
      if (!sidebar.contains(event.target) && !menuButton.contains(event.target)) {
        closeSidebar();
      }
    });

    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && sidebar.classList.contains('open')) {
        closeSidebar();
        menuButton.focus();
      }
    });
  }

  if (launcher && panel) {
    launcher.addEventListener('click', function () {
      const isOpen = panel.hasAttribute('hidden');
      if (isOpen) panel.removeAttribute('hidden');
      else panel.setAttribute('hidden', '');
      launcher.setAttribute('aria-expanded', String(isOpen));
      if (isOpen && closeButton) closeButton.focus();
    });
  }

  if (closeButton && panel && launcher) {
    closeButton.addEventListener('click', function () {
      panel.setAttribute('hidden', '');
      launcher.setAttribute('aria-expanded', 'false');
      launcher.focus();
    });
  }

  function escapeHtml(value) {
    return String(value === null || value === undefined ? '' : value).replace(/[&<>"']/g, function (char) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[char];
    });
  }

  function safeExternalUrl(value) {
    try {
      const parsed = new URL(String(value || ''));
      return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.href : '';
    } catch (error) {
      return '';
    }
  }

  function renderResourceCard(resource) {
    const title = resource && resource.title ? resource.title : 'Untitled resource';
    const type =
      (resource && resource.resource_type) ||
      (/video|tutorial/i.test(title) ? 'Video Tutorial' : 'Article / Guide');
    const isVideo = /video|tutorial/i.test(type) || /video|tutorial/i.test(title);
    const showTopics =
      resource &&
      Array.isArray(resource.topics) &&
      (resource.analysis_status === 'approved' || resource.relevanceScore !== undefined);
    const topics = showTopics ? resource.topics.slice(0, 5).filter(Boolean) : [];
    const resourceUrl = safeExternalUrl(resource && resource.url);

    const topicMarkup = topics.length
      ? `<div class="resource-topics">${topics.map((topic) => `<span class="history-tag">${escapeHtml(topic)}</span>`).join('')}</div>`
      : '';
    const explanationMarkup =
      resource && resource.recommendationReason
        ? `<div class="recommendation-explanation"><i class="bi bi-lightbulb me-1" aria-hidden="true"></i>${escapeHtml(resource.recommendationReason)}</div>`
        : '';
    const linkMarkup = resourceUrl
      ? `<a class="btn btn-outline-success btn-sm" href="${escapeHtml(resourceUrl)}" target="_blank" rel="noopener noreferrer">
          <i class="bi bi-box-arrow-up-right me-1" aria-hidden="true"></i>Open Resource
        </a>`
      : '<span class="text-muted small">Link unavailable</span>';
    const scoreMarkup =
      resource && resource.relevanceScore
        ? `<div class="relevance"><i class="bi bi-check-circle me-1" aria-hidden="true"></i>${escapeHtml(resource.relevanceScore)}% match</div>`
        : '';

    const difficulty = (resource && resource.difficulty) || 'Unknown';
    const normalizedDifficulty = String(difficulty).trim().toLowerCase();
    const difficultyClass = ['beginner', 'intermediate', 'advanced'].includes(normalizedDifficulty)
      ? `difficulty-${normalizedDifficulty}`
      : '';

    return `<article class="resource-card">
      <div class="resource-thumb ${isVideo ? 'video' : ''}">
        <i class="bi ${isVideo ? 'bi-play-circle' : 'bi-file-earmark-text'}" aria-hidden="true"></i>
      </div>
      <div class="resource-content">
        <h2>${escapeHtml(title)}</h2>
        <div class="resource-meta">
          <span class="meta-badge"><i class="bi bi-tag me-1" aria-hidden="true"></i>${escapeHtml((resource && resource.subject) || 'General')}</span>
          <span class="meta-badge"><i class="bi bi-file-earmark me-1" aria-hidden="true"></i>${escapeHtml(type)}</span>
          <span class="meta-badge difficulty ${difficultyClass}">${escapeHtml(difficulty)}</span>
        </div>
        <p>${escapeHtml((resource && resource.description) || 'No description available.')}</p>
        ${topicMarkup}
        ${explanationMarkup}
      </div>
      <div class="resource-action">
        ${scoreMarkup}
        ${linkMarkup}
      </div>
    </article>`;
  }

  window.ssrResourceCards = {
    escapeHtml,
    safeExternalUrl,
    renderCard: renderResourceCard,
    renderList: function (resources) {
      if (!Array.isArray(resources)) return '';
      return resources.map(renderResourceCard).join('');
    }
  };
})();
