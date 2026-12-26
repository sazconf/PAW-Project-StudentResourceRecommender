const assert = require('assert');

const dbPath = require.resolve('../../config/db');
const modelPath = require.resolve('../../models/resourceModel');
const originalDbModule = require.cache[dbPath];
const originalModelModule = require.cache[modelPath];
const calls = [];

require.cache[dbPath] = {
  id: dbPath,
  filename: dbPath,
  loaded: true,
  exports: {
    query: async (sql, values) => {
      calls.push({ sql, values });
      return { rows: [{ id: 2 }, { id: 4 }] };
    }
  }
};
delete require.cache[modelPath];
const ResourceModel = require('../../models/resourceModel');

async function runTests() {
  const ids = await ResourceModel.findIds({
    search: 'python',
    subject: 'Programming',
    difficulty: 'Beginner',
    resourceType: 'Course',
    analysisStatus: 'none'
  });
  assert.deepStrictEqual(ids, [2, 4]);
  assert(calls[0].sql.includes('ILIKE') && calls[0].sql.includes('analysis_status ='));
  assert.deepStrictEqual(calls[0].values, ['%python%', 'Programming', 'Beginner', 'Course', 'none']);

  const clientCalls = [];
  const deleted = await ResourceModel.deleteMany({
    query: async (sql, values) => {
      clientCalls.push({ sql, values });
      return { rows: [{ id: 2 }] };
    }
  }, [2, 4]);
  assert.deepStrictEqual(deleted, [{ id: 2 }]);
  assert(clientCalls[0].sql.includes('DELETE FROM resources WHERE id = ANY($1::int[])'));
  assert.deepStrictEqual(clientCalls[0].values, [[2, 4]]);
  assert.deepStrictEqual(await ResourceModel.deleteMany({ query: async () => { throw new Error('must not query'); } }, []), []);

  if (originalDbModule) require.cache[dbPath] = originalDbModule;
  else delete require.cache[dbPath];
  if (originalModelModule) require.cache[modelPath] = originalModelModule;
  else delete require.cache[modelPath];
  console.log('Resource Phase 6B selection/deletion tests: passed');
}

runTests().catch((error) => {
  console.error('Resource Phase 6B selection/deletion tests: failed', error);
  process.exitCode = 1;
});
