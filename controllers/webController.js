function renderHomePage(request, response) {
  response.render('home', {
    pageTitle: 'Find Learning Resources',
    activePage: 'home',
    initialQuery: request.query.q || request.query.keyword || ''
  });
}

function renderResourcesPage(request, response) {
  const parsedPage = Number.parseInt(request.query.page, 10);
  const currentPage = Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : 1;
  response.render('resources', {
    pageTitle: 'Browse All Resources',
    activePage: 'resources',
    currentPage,
    filters: {
      subject: request.query.subject || '',
      keyword: request.query.keyword || request.query.search || '',
      difficulty: request.query.difficulty || '',
      sort: request.query.sort || 'newest'
    }
  });
}

function renderHistoryPage(request, response) {
  response.render('history', {
    pageTitle: 'Search History',
    activePage: 'history'
  });
}

function renderManagePage(request, response) {
  response.render('manage', {
    pageTitle: 'Manage Resources',
    activePage: 'manage'
  });
}

function renderAssistantPage(request, response) {
  response.render('assistant', {
    pageTitle: 'AI Assistant',
    activePage: 'assistant'
  });
}

module.exports = {
  renderHomePage,
  renderResourcesPage,
  renderHistoryPage,
  renderManagePage,
  renderAssistantPage
};
