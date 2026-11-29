const db = require('../../../config/db');
const ResourceModel = require('../../../models/resourceModel');
const AssessmentJobModel = require('../../../models/assessmentJobModel');
const worker = require('../../../services/assessmentWorker.service');
const { cloneResources, VALID_AI_ANALYSIS_OUTPUT } = require('../../fixtures/resources.fixture');

describe('Assessment Worker & PostgreSQL Models (Mocked)', () => {
  afterEach(async () => {
    await worker.stopAssessmentWorker();
  });

  describe('assessmentWorker.service', () => {
    it('recovers abandoned jobs and pauses queue on startup', async () => {
      const recoverSpy = vi.spyOn(AssessmentJobModel, 'recoverAbandoned').mockResolvedValueOnce(2);
      const pauseSpy = vi.spyOn(AssessmentJobModel, 'pauseOnStartup').mockResolvedValueOnce();

      await worker.startAssessmentWorker();
      expect(recoverSpy).toHaveBeenCalledTimes(1);
      expect(pauseSpy).toHaveBeenCalledTimes(1);
    });

    it('processes a claimed job end-to-end and skips stale version mismatches', async () => {
      vi.spyOn(console, 'info').mockImplementation(() => {});
      vi.spyOn(AssessmentJobModel, 'recoverAbandoned').mockResolvedValueOnce(0);
      vi.spyOn(AssessmentJobModel, 'pauseOnStartup').mockResolvedValueOnce();
      await worker.startAssessmentWorker();

      vi.spyOn(AssessmentJobModel, 'claimNext').mockResolvedValueOnce({
        id: 10,
        resource_id: 2,
        resource_version: 1
      });
      vi.spyOn(AssessmentJobModel, 'isCancellationRequested').mockResolvedValueOnce(false);
      vi.spyOn(ResourceModel, 'findById').mockResolvedValueOnce({
        ...cloneResources()[1],
        assessment_version: 1
      });
      globalThis.__geminiMock.setReply(JSON.stringify(VALID_AI_ANALYSIS_OUTPUT));
      vi.spyOn(AssessmentJobModel, 'runIfQueueActive').mockImplementationOnce(
        async (_id, _wid, starter) => ({ started: true, result: starter() })
      );
      const completeSpy = vi
        .spyOn(AssessmentJobModel, 'complete')
        .mockResolvedValueOnce({ status: 'completed' });

      const processed = await worker.processOne('worker-unit-1');
      expect(processed).toBe(true);
      expect(completeSpy).toHaveBeenCalledWith(
        expect.objectContaining({ id: 10 }),
        expect.objectContaining({ difficulty: 'Intermediate' }),
        'worker-unit-1'
      );

      // Resource version changed before processing -> cancel/complete skipped
      vi.spyOn(AssessmentJobModel, 'claimNext').mockResolvedValueOnce({
        id: 11,
        resource_id: 2,
        resource_version: 1
      });
      vi.spyOn(AssessmentJobModel, 'isCancellationRequested').mockResolvedValueOnce(false);
      vi.spyOn(ResourceModel, 'findById').mockResolvedValueOnce({
        ...cloneResources()[1],
        assessment_version: 2
      });
      const cancelSpy = vi.spyOn(AssessmentJobModel, 'cancel').mockResolvedValueOnce([{ id: 11 }]);
      const completeStaleSpy = vi
        .spyOn(AssessmentJobModel, 'complete')
        .mockResolvedValueOnce({ status: 'cancelled' });

      expect(await worker.processOne('worker-unit-2')).toBe(true);
      expect(cancelSpy).toHaveBeenCalledWith([11]);
      expect(completeStaleSpy).toHaveBeenCalledWith(
        expect.objectContaining({ id: 11 }),
        null,
        'worker-unit-2'
      );
    });

    it('activates global rate-limit fail-stop on HTTP 429 and computes bounded retry delays', async () => {
      vi.spyOn(console, 'info').mockImplementation(() => {});
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      vi.spyOn(AssessmentJobModel, 'recoverAbandoned').mockResolvedValueOnce(0);
      vi.spyOn(AssessmentJobModel, 'pauseOnStartup').mockResolvedValueOnce();
      await worker.startAssessmentWorker();

      vi.spyOn(AssessmentJobModel, 'claimNext').mockResolvedValueOnce({
        id: 22,
        resource_id: 1,
        resource_version: 1
      });
      vi.spyOn(AssessmentJobModel, 'isCancellationRequested').mockResolvedValueOnce(false);
      vi.spyOn(ResourceModel, 'findById').mockResolvedValueOnce(cloneResources()[0]);
      globalThis.__geminiMock.setImpl(async () => {
        throw Object.assign(new Error('429 quota'), { status: 429 });
      });
      vi.spyOn(AssessmentJobModel, 'runIfQueueActive').mockImplementationOnce(
        async (_id, _wid, starter) => ({ started: true, result: starter() })
      );
      const failStopSpy = vi
        .spyOn(AssessmentJobModel, 'failStopRateLimit')
        .mockResolvedValueOnce({ status: 'failed' });

      await worker.processOne('worker-429');
      expect(failStopSpy).toHaveBeenCalledWith(expect.objectContaining({ id: 22 }), 'worker-429');

      expect(worker.retryDelayMs({ type: 'RATE_LIMIT_ERROR', retryAfterMs: 45000 }, 1)).toBe(45000);
      expect(worker.retryDelayMs({ type: 'RATE_LIMIT_ERROR', retryAfterMs: 200 }, 1)).toBe(1000);
      expect(worker.retryDelayMs(new Error('network'), 2)).toBeGreaterThanOrEqual(10000);
    });
  });

  describe('ResourceModel & AssessmentJobModel parameterized queries', () => {
    it('builds paginated SQL queries and clamps page/limit bounds in ResourceModel.findPage', async () => {
      const querySpy = vi
        .spyOn(db.pool, 'query')
        .mockResolvedValueOnce({ rows: [{ total: '24' }] })
        .mockResolvedValueOnce({ rows: cloneResources().slice(0, 2) });

      const result = await ResourceModel.findPage({
        page: 2,
        limit: 12,
        search: 'python',
        subject: 'Programming',
        difficulty: 'Beginner',
        resourceType: 'Course',
        analysisStatus: 'approved',
        sort: 'newest'
      });

      expect(result.total).toBe(24);
      expect(result.rows).toHaveLength(2);
      expect(querySpy).toHaveBeenCalledTimes(2);
      const [selectSql, selectParams] = querySpy.mock.calls[1];
      expect(selectSql).toContain('ORDER BY created_at DESC, id DESC LIMIT');
      expect(selectParams.slice(-2)).toEqual([12, 12]);
    });

    it('computes AssessmentJobModel stats and prevents claiming when paused', async () => {
      vi.spyOn(db.pool, 'query').mockResolvedValueOnce({
        rows: [
          {
            total: 4,
            pending: 1,
            processing: 0,
            completed: 2,
            failed: 1,
            cancelled: 0,
            cancelling: 0,
            finished: 3,
            rate_limit_failed: 1,
            queue_paused: true,
            queue_stop_reason: 'rate_limit'
          }
        ]
      });

      const stats = await AssessmentJobModel.getStats();
      expect(stats).toMatchObject({
        total: 4,
        completed: 2,
        progress: 75,
        queuePaused: true,
        queueStopReason: 'rate_limit',
        rateLimitFailed: 1
      });

      const client = {
        query: vi
          .fn()
          .mockResolvedValueOnce({}) // BEGIN
          .mockResolvedValueOnce({ rowCount: 1, rows: [{ paused: true }] }) // SELECT paused
          .mockResolvedValueOnce({}), // ROLLBACK
        release: vi.fn()
      };
      vi.spyOn(db.pool, 'connect').mockResolvedValueOnce(client);

      expect(await AssessmentJobModel.claimNext('w-paused')).toBeNull();
      expect(client.release).toHaveBeenCalledTimes(1);
    });

    it('supports ResourceModel import/assessment/lookup queries and count()', async () => {
      vi.spyOn(db.pool, 'query')
        .mockResolvedValueOnce({ rows: [{ id: 1 }, { id: 3 }] })
        .mockResolvedValueOnce({ rows: [{ id: 1 }] })
        .mockResolvedValueOnce({ rows: [{ id: 1, title: 'A', url: 'https://example.edu' }] })
        .mockResolvedValueOnce({ rows: [{ id: 1 }, { id: 2 }] })
        .mockResolvedValueOnce({ rows: [{ total: '12' }] });

      expect(await ResourceModel.findAssessmentIds('unassessed')).toEqual([1, 3]);
      expect(await ResourceModel.findExistingIds([1, 2])).toEqual([1]);
      expect(await ResourceModel.findExistingIds([])).toEqual([]);
      expect(await ResourceModel.findIdentityMatches(['a'], ['https://example.edu'])).toHaveLength(1);
      expect(await ResourceModel.findIds({ search: 'sql', subject: 'CS', difficulty: 'Beginner', resourceType: 'Course', analysisStatus: 'approved' })).toEqual([1, 2]);
      expect(await ResourceModel.count()).toBe(12);

      const client = {
        query: vi.fn().mockResolvedValue({ rowCount: 1 }),
        release: vi.fn()
      };
      const inserted = await ResourceModel.insertImportRows(client, [
        { ...cloneResources()[0], analysis_status: 'approved' },
        { ...cloneResources()[4], analysis_status: 'none' }
      ]);
      expect(inserted).toBe(2);
      expect(
        await ResourceModel.updateAnalysisMetadata(client, 1, 1, VALID_AI_ANALYSIS_OUTPUT)
      ).toBe(true);
    });

    it('handles AssessmentJobModel transactional enqueue, complete, fail, and rate-limit fail-stop', async () => {
      const enqueueClient = {
        query: vi
          .fn()
          .mockResolvedValueOnce({}) // BEGIN
          .mockResolvedValueOnce({}) // queue_control
          .mockResolvedValueOnce({ rowCount: 1 }) // insert id 1
          .mockResolvedValueOnce({ rowCount: 0 }) // conflict id 2
          .mockResolvedValueOnce({}), // COMMIT
        release: vi.fn()
      };
      vi.spyOn(db.pool, 'connect').mockResolvedValueOnce(enqueueClient);
      expect(await AssessmentJobModel.enqueue([1, 2], 'resource_metadata', 'admin')).toEqual({
        queued: 1,
        skipped: 1
      });
      expect(await AssessmentJobModel.enqueue([])).toEqual({ queued: 0, skipped: 0 });

      const claimOkClient = {
        query: vi
          .fn()
          .mockResolvedValueOnce({}) // BEGIN
          .mockResolvedValueOnce({ rowCount: 1, rows: [{ paused: false }] }) // active queue
          .mockResolvedValueOnce({}) // recover expired locks
          .mockResolvedValueOnce({ rows: [{ id: 33, resource_id: 1, resource_version: 1 }] }) // claimed row
          .mockResolvedValueOnce({}), // COMMIT
        release: vi.fn()
      };
      vi.spyOn(db.pool, 'connect').mockResolvedValueOnce(claimOkClient);
      expect(await AssessmentJobModel.claimNext('w-active')).toMatchObject({ id: 33 });

      const completeClient = {
        query: vi
          .fn()
          .mockResolvedValueOnce({}) // BEGIN
          .mockResolvedValueOnce({ rows: [{ paused: false, stop_reason: null }] })
          .mockResolvedValueOnce({
            rowCount: 1,
            rows: [{ id: 33, resource_id: 1, resource_version: 1, cancellation_requested: false }]
          })
          .mockResolvedValueOnce({ rowCount: 1 }) // updateAnalysisMetadata
          .mockResolvedValueOnce({}) // UPDATE job completed
          .mockResolvedValueOnce({}), // COMMIT
        release: vi.fn()
      };
      vi.spyOn(db.pool, 'connect').mockResolvedValueOnce(completeClient);
      expect(
        await AssessmentJobModel.complete(
          { id: 33, resource_id: 1, resource_version: 1 },
          VALID_AI_ANALYSIS_OUTPUT,
          'w-active'
        )
      ).toEqual({ status: 'completed' });

      const failClient = {
        query: vi
          .fn()
          .mockResolvedValueOnce({}) // BEGIN
          .mockResolvedValueOnce({ rowCount: 1, rows: [{ paused: false, stop_reason: null }] }) // queue_control
          .mockResolvedValueOnce({ rowCount: 1, rows: [{ cancellation_requested: false }] }) // current job
          .mockResolvedValueOnce({}) // UPDATE pending
          .mockResolvedValueOnce({}), // COMMIT
        release: vi.fn()
      };
      vi.spyOn(db.pool, 'connect').mockResolvedValueOnce(failClient);
      expect(
        await AssessmentJobModel.fail(
          { id: 34, attempt_count: 1, max_attempts: 3 },
          new Error('transient'),
          'w-active',
          true,
          5000
        )
      ).toBe('pending');

      const rateLimitClient = {
        query: vi
          .fn()
          .mockResolvedValueOnce({}) // BEGIN
          .mockResolvedValueOnce({}) // UPDATE queue control paused + rate_limit
          .mockResolvedValueOnce({ rowCount: 1, rows: [{ cancellation_requested: false }] }) // current job
          .mockResolvedValueOnce({ rowCount: 1 }) // UPDATE triggering job failed
          .mockResolvedValueOnce({ rowCount: 2 }) // pending -> failed
          .mockResolvedValueOnce({}), // COMMIT
        release: vi.fn()
      };
      vi.spyOn(db.pool, 'connect').mockResolvedValueOnce(rateLimitClient);
      expect(await AssessmentJobModel.failStopRateLimit({ id: 35 }, 'w-active')).toEqual({
        status: 'failed',
        pendingFailed: 2
      });
    });
  });
});
