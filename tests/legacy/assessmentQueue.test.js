const assert = require('assert');

const dbPath = require.resolve('../../config/db');
const jobPath = require.resolve('../../models/assessmentJobModel');
const originalDb = require.cache[dbPath];
const originalJob = require.cache[jobPath];
const calls = [];
let clientStep = 0;

const client = {
  async query(sql, values) {
    calls.push({ sql, values });
    clientStep += 1;
    if (sql.includes('SELECT cancellation_requested')) {
      return { rows: [{ cancellation_requested: false }], rowCount: 1 };
    }
    if (sql.includes('SELECT paused')) {
      return { rows: [{ paused: false }], rowCount: 1 };
    }
    if (sql.includes('RETURNING j.*')) {
      return { rows: [{ id: 8, resource_id: 3, resource_version: 0, attempt_count: 1, max_attempts: 3 }] };
    }
    if (sql.includes('RETURNING id')) return { rows: [{ id: 8 }], rowCount: 1 };
    return { rows: [], rowCount: 0 };
  },
  release() {}
};

require.cache[dbPath] = {
  id: dbPath,
  filename: dbPath,
  loaded: true,
  exports: {
    query: async (sql, values) => {
      calls.push({ sql, values });
      if (sql.includes('COUNT(*)')) {
        return { rows: [{ total: 4, pending: 1, processing: 1, completed: 1, failed: 1, cancelled: 0, finished: 2 }] };
      }
      return { rows: [{ id: 9 }], rowCount: 1 };
    },
    pool: { connect: async () => client }
  }
};
delete require.cache[jobPath];
const AssessmentJobModel = require('../../models/assessmentJobModel');

async function runTests() {
  const queued = await AssessmentJobModel.enqueue([1, 1, 2], 'resource_metadata', 'admin');
  assert.strictEqual(queued.queued, 2);
  assert(calls.some((call) => call.sql.includes('ON CONFLICT DO NOTHING')));

  const stats = await AssessmentJobModel.getStats();
  assert.strictEqual(stats.total, 4);
  assert.strictEqual(stats.progress, 50);

  const claimed = await AssessmentJobModel.claimNext('worker-1');
  assert.strictEqual(claimed.id, 8);
  assert(calls.some((call) => call.sql.includes('FOR UPDATE SKIP LOCKED')));

  await AssessmentJobModel.fail(
    { id: 8, attempt_count: 1, max_attempts: 3 },
    new Error('temporary Gemini failure'),
    'worker-1',
    true
  );
  assert(calls.some((call) => call.sql.includes("status = $1")));

  assert.strictEqual(await AssessmentJobModel.retry(8), true);
  assert(calls.some((call) => call.sql.includes('cancellation_requested = FALSE')));
  assert.strictEqual((await AssessmentJobModel.cancel([8])).length, 1);
  assert(calls.some((call) => call.sql.includes('WHERE id = ANY($1::bigint[])')));

  if (originalDb) require.cache[dbPath] = originalDb;
  else delete require.cache[dbPath];
  if (originalJob) require.cache[jobPath] = originalJob;
  else delete require.cache[jobPath];
  console.log('Assessment queue tests: passed');
}

runTests().catch((error) => {
  console.error('Assessment queue tests: failed', error);
  process.exitCode = 1;
});
