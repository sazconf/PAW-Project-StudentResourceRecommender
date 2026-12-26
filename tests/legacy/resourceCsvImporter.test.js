/**
 * CSV importer tests use an in-memory mock database and never touch PostgreSQL.
 *
 * Run with: node tests/legacy/resourceCsvImporter.test.js
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  parseCsv,
  mapRecord,
  validateRecord,
  prepareImport,
  insertRecords,
  runImport
} = require('../../scripts/importResourcesCsv');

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

function makeDatabase({ existing = [], failInsert = false } = {}) {
  const calls = [];
  let inTransaction = false;
  const client = {
    query: async (sql) => {
      calls.push(sql);
      if (sql === 'BEGIN') inTransaction = true;
      if (sql.startsWith('SELECT id, title, url')) return { rows: existing };
      if (sql.startsWith('INSERT') && failInsert) throw new Error('simulated insert failure');
      if (sql === 'COMMIT') inTransaction = false;
      if (sql === 'ROLLBACK') inTransaction = false;
      return { rows: [] };
    },
    release: () => calls.push('RELEASE')
  };
  return {
    calls,
    get inTransaction() {
      return inTransaction;
    },
    query: async (sql) => {
      calls.push(sql);
      return { rows: existing };
    },
    pool: {
      connect: async () => client
    }
  };
}

function csvText(rows) {
  return [
    'title,platform,url,description,subject,topics,difficulty,resource_type,keyword,source_verification,admin_review_note',
    ...rows
  ].join('\n');
}

function validRow(title = 'Python Basics') {
  return `${title},Coursera,https://example.com/${title.toLowerCase().replace(/ /g, '-')},Intro course,Programming,Python; syntax,Beginner,Course,Python; syntax,Checked,Review`;
}

async function runTests() {
  console.log('=== Resource CSV Importer Tests ===\n');

  const parsed = parseCsv(csvText([
    '"Quoted, title",Platform,https://example.com/a,"Description, with comma",Subject,topic; second,Beginner,Course,one; two,Checked,Review'
  ]));
  assertTest(parsed.records.length === 1, 'Parses one CSV record');
  assertTest(parsed.records[0].record.title === 'Quoted, title', 'Preserves quoted commas');
  assertTest(parsed.records[0].record.description === 'Description, with comma', 'Preserves quoted description');

  const mapped = mapRecord(parsed.records[0].record);
  assertTest(mapped.topics.length === 2, 'Maps semicolon topics to an array');
  assertTest(mapped.keyword === 'one, two', 'Normalizes semicolon keywords');
  assertTest(mapped.analysis_status === 'none' && mapped.analysis_confidence === null, 'Uses safe AI metadata defaults');
  assertTest(mapped.sourceMetadata.platform === 'Platform', 'Retains CSV-only metadata in the report model');

  assertTest(!validateRecord({ ...parsed.records[0].record, difficulty: 'Expert' }, 2).valid, 'Rejects invalid difficulty');
  assertTest(!validateRecord({ ...parsed.records[0].record, resource_type: 'Podcast' }, 2).valid, 'Rejects invalid resource type');
  assertTest(!validateRecord({ ...parsed.records[0].record, title: '' }, 2).valid, 'Rejects missing required fields');
  assertTest(parseCsv(csvText(['malformed,row'])).records[0].error, 'Reports malformed field counts');
  let malformedQuoteRejected = false;
  try {
    parseCsv(csvText(['bad"quote,Platform,https://example.com/a,Description,Subject,topic,Beginner,Course,keyword,Checked,Review']));
  } catch (error) {
    malformedQuoteRejected = error.message.includes('Malformed quote');
  }
  assertTest(malformedQuoteRejected, 'Rejects malformed quotes');

  const tempFile = path.join(os.tmpdir(), `ssr-importer-${Date.now()}.csv`);
  fs.writeFileSync(tempFile, csvText([validRow(), validRow('Second Resource'), validRow('second resource')]));
  const dryDb = makeDatabase();
  const dryRun = await runImport({ filePath: tempFile, database: dryDb });
  assertTest(dryRun.dryRun && dryRun.wouldInsert === 2, 'Dry-run reports insertable and duplicate rows');
  assertTest(!dryDb.calls.some((call) => String(call).startsWith('INSERT')), 'Dry-run performs no inserts');
  assertTest(
    dryRun.records.some((record) => record.reasons && record.reasons.includes('duplicate title in CSV')),
    'Reports duplicate titles'
  );
  assertTest(
    dryRun.records.some((record) => record.reasons && record.reasons.includes('duplicate URL in CSV')),
    'Reports duplicate URLs'
  );

  const existingDb = makeDatabase({ existing: [{ id: 1, title: 'Python Basics', url: 'https://example.com/python-basics' }] });
  const existingReport = await prepareImport(tempFile, existingDb);
  assertTest(existingReport.skipped >= 1, 'Detects existing database duplicates');

  const successfulDb = makeDatabase();
  const successfulReport = await runImport({
    filePath: tempFile,
    dryRun: false,
    confirmed: true,
    database: successfulDb
  });
  assertTest(successfulReport.inserted === 2, 'Imports valid nonduplicate records');
  assertTest(successfulDb.calls.includes('BEGIN') && successfulDb.calls.includes('COMMIT'), 'Uses a transaction');

  const rollbackDb = makeDatabase({ failInsert: true });
  let rolledBack = false;
  try {
    await insertRecords(await prepareImport(tempFile, rollbackDb), rollbackDb);
  } catch (error) {
    rolledBack = rollbackDb.calls.includes('ROLLBACK');
  }
  assertTest(rolledBack, 'Rolls back when an insert fails');

  let confirmationRejected = false;
  try {
    await runImport({ filePath: tempFile, dryRun: false, database: makeDatabase() });
  } catch (error) {
    confirmationRejected = error.message.includes('confirm-import');
  }
  assertTest(confirmationRejected, 'Requires explicit import confirmation');

  fs.unlinkSync(tempFile);
  console.log('\n========================================');
  console.log(` Resource CSV Importer Tests: ${passCount} passed, ${failCount} failed`);
  console.log('========================================');
  if (failCount > 0) process.exitCode = 1;
}

runTests().catch((error) => {
  console.error('Test runner error:', error);
  process.exitCode = 1;
});
