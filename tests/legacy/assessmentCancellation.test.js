const assert = require('assert');

const dbPath = require.resolve('../../config/db');
const jobPath = require.resolve('../../models/assessmentJobModel');
const originalDb = require.cache[dbPath];
const originalJob = require.cache[jobPath];
const calls = [];

const client = {
  async query(sql) {
    calls.push(sql);
    if (sql.includes('SELECT paused')) {
      return { rows: [{ paused: false }], rowCount: 1 };
    }
    if (sql.includes('RETURNING id, status')) {
      return {
        rows: [
          { id: 1, status: 'cancelled' },
          { id: 2, status: 'processing' }
        ],
        rowCount: 2
      };
    }
    return { rows: [], rowCount: 0 };
  },
  release() {}
};

require.cache[dbPath] = {
  id: dbPath,
  filename: dbPath,
  loaded: true,
  exports: {
    query: async (sql) => {
      calls.push(sql);
      if (sql.includes('SELECT cancellation_requested')) {
        return { rows: [{ cancellation_requested: true }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
    pool: { connect: async () => client }
  }
};
delete require.cache[jobPath];
const AssessmentJobModel = require('../../models/assessmentJobModel');

async function runTests() {
  const cancelled = await AssessmentJobModel.cancel([10, 11]);
  assert.deepStrictEqual(cancelled, []);
  assert(calls.some((sql) => sql.includes("status IN ('pending', 'processing')")));
  assert(calls.some((sql) => sql.includes('cancellation_requested = TRUE')));

  const stopped = await AssessmentJobModel.cancelAll();
  assert.strictEqual(stopped.length, 2);
  assert(calls.some((sql) => sql.includes('paused = TRUE')));
  assert(calls.some((sql) => sql.includes("CASE WHEN status = 'pending' THEN 'cancelled'")));

  assert.strictEqual(await AssessmentJobModel.isCancellationRequested(2), true);

  const claimSql = calls.find((sql) => sql.includes('FOR UPDATE SKIP LOCKED'));
  if (!claimSql) {
    await AssessmentJobModel.claimNext('worker-test');
  }
  const latestClaimSql = calls.find((sql) => sql.includes('FOR UPDATE SKIP LOCKED'));
  assert(latestClaimSql.includes('cancellation_requested = FALSE'));
  assert(calls.some((sql) => sql.includes('SELECT paused') && sql.includes('FOR UPDATE')));

  if (originalDb) require.cache[dbPath] = originalDb;
  else delete require.cache[dbPath];
  if (originalJob) require.cache[jobPath] = originalJob;
  else delete require.cache[jobPath];
  console.log('Assessment cancellation tests: passed');
}

runTests().catch((error) => {
  console.error('Assessment cancellation tests: failed', error);
  process.exitCode = 1;
});
