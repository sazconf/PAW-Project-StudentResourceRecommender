const db = require('../../config/db');
const app = require('../../app');
const AssessmentJobModel = require('../../models/assessmentJobModel');
const workerService = require('../../services/assessmentWorker.service');
const { loginAsAdmin, createMockPgClient } = require('../setup/helpers');
const {
  cloneResources,
  VALID_NEW_RESOURCE,
  VALID_AI_ANALYSIS_OUTPUT
} = require('../fixtures/resources.fixture');

describe('Integration: Resource Management CRUD, Import/Export & Assessments (Supertest)', () => {
  beforeEach(() => {
    vi.spyOn(AssessmentJobModel, 'claimNext').mockResolvedValue(null);
  });

  afterEach(async () => {
    await workerService.stopAssessmentWorker();
  });

  it('supports POST, PUT, DELETE /api/resources with CSRF validation, input validation, and 404 handling', async () => {
    const { agent, csrfToken } = await loginAsAdmin(app);
    const catalog = cloneResources();

    // Missing CSRF -> 403
    const missingCsrf = await agent.post('/api/resources').send(VALID_NEW_RESOURCE);
    expect(missingCsrf.status).toBe(403);

    // Invalid payload -> 400
    const badPayload = await agent
      .post('/api/resources')
      .set('x-csrf-token', csrfToken)
      .send({ title: '', difficulty: 'Master', url: 'ftp://bad' });
    expect(badPayload.status).toBe(400);
    expect(badPayload.body.status).toBe('error');
    expect(Array.isArray(badPayload.body.errors)).toBe(true);

    // Valid create -> 201
    vi.spyOn(db.pool, 'query').mockResolvedValueOnce({
      rows: [{ id: 101, ...VALID_NEW_RESOURCE, analysis_status: 'none' }]
    });
    const created = await agent
      .post('/api/resources')
      .set('x-csrf-token', csrfToken)
      .send(VALID_NEW_RESOURCE);
    expect(created.status).toBe(201);
    expect(created.body.status).toBe('success');
    expect(created.body.data.id).toBe(101);

    // Update non-existent resource -> 404
    vi.spyOn(db.pool, 'query').mockResolvedValueOnce({ rows: [] });
    const updateMissing = await agent
      .put('/api/resources/9999')
      .set('x-csrf-token', csrfToken)
      .send(VALID_NEW_RESOURCE);
    expect(updateMissing.status).toBe(404);

    // Valid update -> 200
    vi.spyOn(db.pool, 'query')
      .mockResolvedValueOnce({ rows: [catalog[0]] })
      .mockResolvedValueOnce({
        rows: [{ ...catalog[0], title: 'Algebra Foundations Lab Updated' }]
      });
    const updated = await agent
      .put('/api/resources/1')
      .set('x-csrf-token', csrfToken)
      .send({ ...catalog[0], title: 'Algebra Foundations Lab Updated' });
    expect(updated.status).toBe(200);
    expect(updated.body.data.title).toBe('Algebra Foundations Lab Updated');

    // Delete missing -> 404, valid -> 200
    vi.spyOn(db.pool, 'query').mockResolvedValueOnce({ rows: [] });
    const deleteMissing = await agent
      .delete('/api/resources/9999')
      .set('x-csrf-token', csrfToken);
    expect(deleteMissing.status).toBe(404);

    vi.spyOn(db.pool, 'query').mockResolvedValueOnce({ rows: [catalog[0]] });
    const deleted = await agent.delete('/api/resources/1').set('x-csrf-token', csrfToken);
    expect(deleted.status).toBe(200);
    expect(deleted.body.status).toBe('success');
  });

  it('POST /api/resources/analyze runs AI metadata analysis safely and handles errors', async () => {
    const { agent, csrfToken } = await loginAsAdmin(app);
    globalThis.__geminiMock.setReply(JSON.stringify(VALID_AI_ANALYSIS_OUTPUT));

    const okRes = await agent
      .post('/api/resources/analyze')
      .set('x-csrf-token', csrfToken)
      .send({
        title: VALID_NEW_RESOURCE.title,
        description: VALID_NEW_RESOURCE.description,
        url: VALID_NEW_RESOURCE.url
      });
    expect(okRes.status).toBe(200);
    expect(okRes.body.data.topics).toEqual(VALID_AI_ANALYSIS_OUTPUT.topics);

    const invalidRes = await agent
      .post('/api/resources/analyze')
      .set('x-csrf-token', csrfToken)
      .send({ title: '' });
    expect(invalidRes.status).toBe(400);
  });

  it('exports XLSX backup, previews CSV import, confirms transactional import, and supports bulk delete & assessment queueing', async () => {
    const { agent, csrfToken } = await loginAsAdmin(app);
    const catalog = cloneResources();

    // Export XLSX backup
    vi.spyOn(db.pool, 'query').mockResolvedValueOnce({ rows: catalog });
    const exportRes = await agent.get('/api/resources/export');
    expect(exportRes.status).toBe(200);
    expect(exportRes.headers['content-type']).toContain(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    expect(exportRes.headers['cache-control']).toBe('no-store');

    // CSV import preview
    const csvBuffer = Buffer.from(
      'title,subject,keyword,difficulty,resource_type,description,url\n' +
        'Docker Basics Lab,Cloud Computing,"docker, containers",Beginner,Interactive Lab,Learn Docker containers,https://example.edu/docker\n',
      'utf8'
    );
    vi.spyOn(db.pool, 'query').mockResolvedValueOnce({ rows: [] });
    const previewRes = await agent
      .post('/api/resources/import/preview')
      .set('x-csrf-token', csrfToken)
      .attach('file', csvBuffer, 'resources.csv');
    expect(previewRes.status).toBe(200);
    expect(previewRes.body.data.summary.insertable).toBe(1);

    // Import confirm requires explicit confirmation=true
    const unconfirmedImport = await agent
      .post('/api/resources/import/confirm')
      .set('x-csrf-token', csrfToken)
      .attach('file', csvBuffer, 'resources.csv');
    expect(unconfirmedImport.status).toBe(400);

    // Confirmed CSV import transaction
    vi.spyOn(db.pool, 'query').mockResolvedValueOnce({ rows: [] }); // findIdentityMatches
    const importClient = createMockPgClient(async (sql) => {
      if (String(sql).includes('SELECT title, url FROM resources')) {
        return { rows: [] };
      }
      return { rows: [], rowCount: 1 };
    });
    vi.spyOn(db.pool, 'connect').mockResolvedValueOnce(importClient);
    const confirmRes = await agent
      .post('/api/resources/import/confirm')
      .set('x-csrf-token', csrfToken)
      .field('confirmed', 'true')
      .attach('file', csvBuffer, 'resources.csv');
    expect(confirmRes.status).toBe(200);
    expect(confirmRes.body.data.inserted).toBe(1);

    // Selection count & confirmed bulk delete
    vi.spyOn(db.pool, 'query').mockResolvedValueOnce({ rows: [{ id: 1 }, { id: 2 }] });
    const countRes = await agent
      .post('/api/resources/selection/count')
      .set('x-csrf-token', csrfToken)
      .send({ filters: { difficulty: 'Beginner' } });
    expect(countRes.status).toBe(200);
    expect(countRes.body.count).toBe(2);

    const bulkClient = createMockPgClient(async (sql) => {
      if (String(sql).includes('DELETE FROM resources')) {
        return { rows: [{ id: 1 }, { id: 2 }] };
      }
      return { rows: [] };
    });
    vi.spyOn(db.pool, 'connect').mockResolvedValueOnce(bulkClient);
    const bulkDeleteRes = await agent
      .post('/api/resources/bulk-delete')
      .set('x-csrf-token', csrfToken)
      .send({ confirmed: true, selection: { mode: 'explicit', ids: [1, 2] } });
    expect(bulkDeleteRes.status).toBe(200);
    expect(bulkDeleteRes.body.data.deleted).toBe(2);

    // Assessment queue & dashboard
    vi.spyOn(db.pool, 'query').mockResolvedValueOnce({ rows: [{ id: 1 }, { id: 2 }] }); // findAssessmentIds
    const queueClient = createMockPgClient(async (sql) => {
      if (String(sql).includes('INSERT INTO resource_assessment_jobs')) {
        return { rowCount: 1, rows: [{ id: 50 }] };
      }
      return { rows: [], rowCount: 1 };
    });
    vi.spyOn(db.pool, 'connect').mockResolvedValueOnce(queueClient);
    const queueRes = await agent
      .post('/api/assessments/queue')
      .set('x-csrf-token', csrfToken)
      .send({ mode: 'all', confirmed: true });
    expect(queueRes.status).toBe(202);
    expect(queueRes.body.data.queued).toBe(2);

    vi.spyOn(db.pool, 'query')
      .mockResolvedValueOnce({
        rows: [
          {
            total: 2,
            pending: 2,
            processing: 0,
            completed: 0,
            failed: 0,
            cancelled: 0,
            cancelling: 0,
            finished: 0,
            rate_limit_failed: 0,
            queue_paused: false,
            queue_stop_reason: null
          }
        ]
      })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });
    const dashboardRes = await agent.get('/api/assessments/dashboard');
    expect(dashboardRes.status).toBe(200);
    expect(dashboardRes.body.data.stats.pending).toBe(2);

    // Retry, cancel, and stop-all assessment jobs
    vi.spyOn(db.pool, 'query').mockResolvedValueOnce({ rowCount: 1, rows: [{ id: 50 }] });
    const retryRes = await agent
      .post('/api/assessments/jobs/50/retry')
      .set('x-csrf-token', csrfToken)
      .send({});
    expect(retryRes.status).toBe(200);

    vi.spyOn(db.pool, 'query').mockResolvedValueOnce({ rows: [{ id: 50 }] });
    const cancelRes = await agent
      .post('/api/assessments/jobs/cancel')
      .set('x-csrf-token', csrfToken)
      .send({ jobIds: [50] });
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.data.cancelled).toBe(1);

    const stopClient = createMockPgClient(async (sql) => {
      if (String(sql).includes('UPDATE resource_assessment_jobs')) {
        return { rows: [{ id: 50, status: 'cancelled' }] };
      }
      return { rows: [], rowCount: 1 };
    });
    vi.spyOn(db.pool, 'connect').mockResolvedValueOnce(stopClient);
    const stopAllRes = await agent
      .post('/api/assessments/jobs/cancel-all')
      .set('x-csrf-token', csrfToken)
      .send({ confirmed: true });
    expect(stopAllRes.status).toBe(200);
    expect(stopAllRes.body.data.pendingCancelled).toBe(1);
  });
});
