const webController = require('../../../controllers/webController');
const { cleanReplyForCardPresentation } = require('../../../controllers/chatController');
const assessmentController = require('../../../controllers/assessmentController');
const AssessmentJobModel = require('../../../models/assessmentJobModel');
const ResourceModel = require('../../../models/resourceModel');
const workerService = require('../../../services/assessmentWorker.service');

afterEach(async () => {
  await workerService.stopAssessmentWorker();
});

function createMockRes() {
  const res = {
    statusCode: 200,
    headers: {},
    body: null,
    renderedView: null,
    renderedData: null
  };
  res.set = vi.fn((key, val) => {
    res.headers[key] = val;
    return res;
  });
  res.status = vi.fn((code) => {
    res.statusCode = code;
    return res;
  });
  res.json = vi.fn((payload) => {
    res.body = payload;
    return res;
  });
  res.render = vi.fn((view, data) => {
    res.renderedView = view;
    res.renderedData = data;
    return res;
  });
  return res;
}

describe('Controllers Unit Tests', () => {
  describe('webController', () => {
    it('renders home view with initial query parameter from q or keyword', () => {
      const resQ = createMockRes();
      webController.renderHomePage({ query: { q: 'python' } }, resQ);
      expect(resQ.renderedView).toBe('home');
      expect(resQ.renderedData).toEqual({
        pageTitle: 'Find Learning Resources',
        activePage: 'home',
        initialQuery: 'python'
      });

      const resKw = createMockRes();
      webController.renderHomePage({ query: { keyword: 'sql' } }, resKw);
      expect(resKw.renderedData.initialQuery).toBe('sql');
    });

    it('renders resources view with positive integer page and safe fallback on invalid page', () => {
      const resValid = createMockRes();
      webController.renderResourcesPage(
        { query: { page: '3', subject: 'Mathematics', difficulty: 'Beginner', sort: 'title' } },
        resValid
      );
      expect(resValid.renderedView).toBe('resources');
      expect(resValid.renderedData.currentPage).toBe(3);
      expect(resValid.renderedData.filters).toEqual({
        subject: 'Mathematics',
        keyword: '',
        difficulty: 'Beginner',
        sort: 'title'
      });

      const resInvalid = createMockRes();
      webController.renderResourcesPage({ query: { page: '-5' } }, resInvalid);
      expect(resInvalid.renderedData.currentPage).toBe(1);

      const resNan = createMockRes();
      webController.renderResourcesPage({ query: { page: 'abc' } }, resNan);
      expect(resNan.renderedData.currentPage).toBe(1);
    });
  });

  describe('chatController.cleanReplyForCardPresentation', () => {
    it('strips Markdown resource links and URL lines while preserving fenced code blocks', () => {
      const reply = [
        'Use [Python for Beginners](https://example.edu/python) first.',
        '- URL: https://example.edu/python',
        'Inline code `https://example.edu/python` stays intact.',
        '```js\nfetch("https://example.edu/api");\n```'
      ].join('\n');

      const cleaned = cleanReplyForCardPresentation(reply, [
        { title: 'Python for Beginners', url: 'https://example.edu/python' }
      ]);

      expect(cleaned).toContain('Use Python for Beginners first.');
      expect(cleaned).not.toContain('](https://example.edu/python)');
      expect(cleaned).not.toContain('- URL:');
      expect(cleaned).toContain('`https://example.edu/python`');
      expect(cleaned).toContain('fetch("https://example.edu/api");');
    });

    it('strips any hallucinated bare external URLs outside code when no resources are recommended', () => {
      const cleaned = cleanReplyForCardPresentation(
        'Check https://invented.example.com/course (https://invented.example.com/alt) for more.',
        []
      );
      expect(cleaned).not.toContain('https://invented.example.com');
      expect(cleanReplyForCardPresentation(null, [])).toBe('');
    });
  });

  describe('assessmentController', () => {
    it('rejects unconfirmed queueAssessment and invalid modes', async () => {
      const resUnconfirmed = createMockRes();
      await assessmentController.queueAssessment(
        { body: { mode: 'all', confirmed: false }, session: { adminUser: 'admin' } },
        resUnconfirmed,
        vi.fn()
      );
      expect(resUnconfirmed.statusCode).toBe(400);
      expect(resUnconfirmed.body.message).toContain('explicit confirmation');

      const resInvalidMode = createMockRes();
      await assessmentController.queueAssessment(
        { body: { mode: 'invalid', confirmed: true }, session: { adminUser: 'admin' } },
        resInvalidMode,
        vi.fn()
      );
      expect(resInvalidMode.statusCode).toBe(400);
      expect(resInvalidMode.body.message).toContain('Invalid assessment mode');
    });

    it('validates selected resource existence and enqueues valid assessment batches', async () => {
      vi.spyOn(ResourceModel, 'findExistingIds').mockResolvedValueOnce([1]);
      const resMissing = createMockRes();
      await assessmentController.queueAssessment(
        { body: { mode: 'selected', ids: [1, 999], confirmed: true }, session: { adminUser: 'admin' } },
        resMissing,
        vi.fn()
      );
      expect(resMissing.statusCode).toBe(400);
      expect(resMissing.body.message).toContain('do not exist');

      vi.spyOn(ResourceModel, 'findAssessmentIds').mockResolvedValueOnce([1, 2]);
      vi.spyOn(AssessmentJobModel, 'enqueue').mockResolvedValueOnce({ queued: 2, skipped: 0 });
      vi.spyOn(AssessmentJobModel, 'claimNext').mockResolvedValue(null);

      const resOk = createMockRes();
      await assessmentController.queueAssessment(
        { body: { mode: 'unassessed', confirmed: true }, session: { adminUser: 'admin' } },
        resOk,
        vi.fn()
      );
      expect(resOk.statusCode).toBe(202);
      expect(resOk.body.data).toEqual({ requested: 2, queued: 2, skipped: 0 });
    });

    it('sets Cache-Control: no-store on getAssessmentDashboard', async () => {
      vi.spyOn(AssessmentJobModel, 'getStats').mockResolvedValueOnce({ pending: 0, processing: 1 });
      vi.spyOn(AssessmentJobModel, 'getCurrentProcessing').mockResolvedValueOnce([{ id: 7 }]);
      vi.spyOn(AssessmentJobModel, 'getRecent').mockResolvedValueOnce([{ id: 7 }]);

      const res = createMockRes();
      await assessmentController.getAssessmentDashboard({}, res, vi.fn());
      expect(res.headers['Cache-Control']).toBe('no-store');
      expect(res.body.status).toBe('success');
      expect(res.body.data.current).toEqual({ id: 7 });
    });

    it('validates retryAssessmentJob, cancelAssessmentJobs, and cancelAllAssessmentJobs', async () => {
      const resBadId = createMockRes();
      await assessmentController.retryAssessmentJob({ params: { jobId: '0' } }, resBadId, vi.fn());
      expect(resBadId.statusCode).toBe(400);

      vi.spyOn(AssessmentJobModel, 'retry').mockResolvedValueOnce(false);
      const resNotFound = createMockRes();
      await assessmentController.retryAssessmentJob({ params: { jobId: '55' } }, resNotFound, vi.fn());
      expect(resNotFound.statusCode).toBe(404);

      const resBadCancelIds = createMockRes();
      await assessmentController.cancelAssessmentJobs(
        { body: { jobIds: [] } },
        resBadCancelIds,
        vi.fn()
      );
      expect(resBadCancelIds.statusCode).toBe(400);

      const resUnconfirmedStop = createMockRes();
      await assessmentController.cancelAllAssessmentJobs(
        { body: { confirmed: false } },
        resUnconfirmedStop,
        vi.fn()
      );
      expect(resUnconfirmedStop.statusCode).toBe(400);

      vi.spyOn(AssessmentJobModel, 'cancelAll').mockResolvedValueOnce([
        { id: 1, status: 'cancelled' },
        { id: 2, status: 'processing' }
      ]);
      const resStopOk = createMockRes();
      await assessmentController.cancelAllAssessmentJobs(
        { body: { confirmed: true } },
        resStopOk,
        vi.fn()
      );
      expect(resStopOk.body.data).toEqual({ pendingCancelled: 1, processingRequested: 1 });
    });
  });
});
