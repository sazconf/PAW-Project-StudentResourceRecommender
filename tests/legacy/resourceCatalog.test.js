/**
 * Phase 6A catalogue model tests with a mocked database adapter.
 *
 * Run with: node tests/legacy/resourceCatalog.test.js
 */

const dbPath = require.resolve('../../config/db');
const modelPath = require.resolve('../../models/resourceModel');
const originalDbModule = require.cache[dbPath];
const originalModelModule = require.cache[modelPath];

let calls = [];
let passCount = 0;
let failCount = 0;

function assertTest(condition, name) {
  if (condition) {
    console.log(`  ✓ PASS: ${name}`);
    passCount += 1;
  } else {
    console.error(`  ✗ FAIL: ${name}`);
    failCount += 1;
  }
}

function mockDatabase() {
  calls = [];
  require.cache[dbPath] = {
    id: dbPath,
    filename: dbPath,
    loaded: true,
    exports: {
      query: async (sql, values) => {
        calls.push({ sql, values });
        if (sql.includes('COUNT(*) AS total')) return { rows: [{ total: '12' }] };
        if (sql.includes('COUNT(*) FILTER')) {
          return { rows: [{ total: 12, assessed: 7, unassessed: 5 }] };
        }
        return { rows: [{ id: 1, title: 'Result' }] };
      }
    }
  };
  delete require.cache[modelPath];
  return require('../../models/resourceModel');
}

async function runTests() {
  console.log('=== Resource Catalogue Tests ===\n');
  const ResourceModel = mockDatabase();

  const page = await ResourceModel.findPage({
    page: 2,
    limit: 5,
    search: 'python',
    subject: 'Programming',
    difficulty: 'Beginner',
    resourceType: 'Course',
    analysisStatus: 'none',
    sort: 'title'
  });
  assertTest(page.total === 12 && page.rows.length === 1, 'Returns paginated catalogue data');
  assertTest(
    calls[0].sql.includes('title ILIKE') &&
      calls[0].sql.includes('resource_type =') &&
      calls[0].sql.includes('analysis_status ='),
    'Applies catalogue search and filters'
  );
  assertTest(
    calls[1].sql.includes('ORDER BY title ASC') &&
      calls[1].sql.includes('LIMIT') &&
      calls[1].sql.includes('OFFSET'),
    'Uses allowlisted sorting and pagination parameters'
  );

  const stats = await ResourceModel.getStats();
  assertTest(stats.total === 12 && stats.assessed === 7 && stats.unassessed === 5, 'Returns database statistics');
  assertTest(stats.jobTrackingAvailable === false, 'Reports unavailable job tracking explicitly');

  if (originalDbModule) require.cache[dbPath] = originalDbModule;
  else delete require.cache[dbPath];
  if (originalModelModule) require.cache[modelPath] = originalModelModule;
  else delete require.cache[modelPath];

  console.log('\n========================================');
  console.log(` Resource Catalogue Tests: ${passCount} passed, ${failCount} failed`);
  console.log('========================================');
  if (failCount > 0) process.exitCode = 1;
}

runTests().catch((error) => {
  console.error('Test runner error:', error);
  process.exitCode = 1;
});
