const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const readXlsxFile = require('read-excel-file/node');
const writeXlsxFile = require('write-excel-file/node');
const db = require('../../config/db');
const ResourceModel = require('../../models/resourceModel');
const { requireAdmin } = require('../../middlewares/auth');
const { exportResourcesBackup, confirmResourceImport } = require('../../controllers/apiController');
const {
  MAX_FILE_BYTES,
  MAX_ROWS,
  MAX_BACKUP_FILE_BYTES,
  MAX_BACKUP_ROWS,
  BACKUP_FORMAT_ID,
  BACKUP_FORMAT_VERSION,
  BACKUP_EXPORT_COLUMNS,
  exportResourcesToXlsx,
  parseCsv,
  parseXlsx,
  parseUpload,
  mapRows,
  prepareImport,
  normalizeUrl
} = require('../../services/resourceImport.service');

function file(name, buffer) {
  return { originalname: name, buffer, size: buffer.length };
}

function createMockResponse() {
  const headers = {};
  return {
    statusCode: 200,
    headers,
    body: null,
    setHeader(name, value) {
      headers[String(name).toLowerCase()] = value;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
    send(payload) {
      this.body = payload;
      return this;
    }
  };
}

async function runTests() {
  const originalFindAll = ResourceModel.findAll;
  const originalFindIdentityMatches = ResourceModel.findIdentityMatches;
  const originalPoolConnect = db.pool.connect;

  try {
    // Existing Phase 6B CSV/XLSX import tests
    const csv = Buffer.from(
      'name,category,level,format,summary,link,tags\n' +
      'Intro to SQL,Databases,Beginner,Course,Learn SQL,https://example.com/sql,"sql; databases"\n' +
      ',,,,,,\n'
    );
    const parsedCsv = parseCsv(csv);
    assert.deepStrictEqual(parsedCsv.headers.slice(0, 3), ['name', 'category', 'level']);
    assert.strictEqual(parsedCsv.rows.length, 2);

    const xlsx = await writeXlsxFile([
      ['title', 'subject', 'keyword', 'difficulty', 'resource_type', 'description', 'url']
        .map((value) => ({ value, type: String })),
      ['XLSX Resource', 'Programming', 'javascript', 'Intermediate', 'Course', 'A course', 'https://example.com/xlsx']
        .map((value) => ({ value, type: String }))
    ]).toBuffer();
    assert.strictEqual((await parseXlsx(xlsx)).rows.length, 1);
    assert.strictEqual((await parseUpload(file('resources.xlsx', xlsx))).headers[0], 'title');
    await assert.rejects(() => parseUpload(file('resources.txt', Buffer.from('data'))), /Only \.csv and \.xlsx/);
    await assert.rejects(() => parseUpload(file('resources.xlsx', Buffer.from('not xlsx'))), /signature/);

    const mapped = mapRows(
      {
        headers: ['title', 'subject', 'keyword', 'difficulty', 'resource_type', 'description', 'url'],
        rows: [
          { rowNumber: 2, values: ['A', 'Programming', 'js', 'Beginner', 'Course', 'One', 'https://example.com/a'] },
          { rowNumber: 3, values: ['a', 'Programming', 'js', 'Beginner', 'Course', 'Duplicate', 'https://example.com/a/'] },
          { rowNumber: 4, values: ['Bad', 'Programming', 'js', 'Expert', 'Course', 'Bad level', 'https://example.com/b'] }
        ]
      },
      { title: 0, subject: 1, keyword: 2, difficulty: 3, resource_type: 4, description: 5, url: 6 }
    );
    assert.strictEqual(mapped.summary.duplicates, 1);
    assert.strictEqual(mapped.summary.invalid, 1);
    assert.strictEqual(normalizeUrl('HTTPS://EXAMPLE.COM/a/#part'), 'https://example.com/a');

    const database = {
      findIdentityMatches: async () => [{ title: 'Existing', url: 'https://example.com/existing/' }]
    };
    const report = await prepareImport(
      file(
        'resources.csv',
        Buffer.from('title,subject,keyword,difficulty,resource_type,description,url\n' +
          'Existing,Programming,js,Beginner,Course,Existing,https://example.com/existing\n' +
          'New,Programming,js,Beginner,Course,New,https://example.com/new\n')
      ),
      undefined,
      database
    );
    assert.strictEqual(report.summary.existingDuplicates, 1);
    assert.strictEqual(report.summary.insertable, 1);
    assert.strictEqual(report.candidates[0].mapped.analysis_status, 'none');

    // 1. Export all resources across pagination & 2. Export approved AI metadata
    const sampleCatalog = Array.from({ length: 25 }, (_, i) => ({
      id: i + 1,
      title: `Resource ${i + 1}`,
      subject: i === 0 ? 'Admin Networking' : 'Computer Science',
      keyword: i === 0 ? 'admin-net, protocols' : `topic-${i + 1}`,
      difficulty: i === 0 ? 'Intermediate' : 'Beginner',
      resource_type: i === 0 ? 'Article / Guide' : 'Course',
      description: i === 0 ? 'Administrator maintained summary.' : `Description ${i + 1}`,
      url: `https://example.com/r/${i + 1}`,
      topics: i === 0 ? ['Routing, Switching', 'TCP/IP'] : ['Basics'],
      prerequisites: i === 0 ? ['Binary math; Logic', 'OSI Model'] : [],
      difficulty_reason: i === 0 ? 'Covers subnetting and routing concepts.' : null,
      analysis_confidence: i === 0 ? 0.91 : null,
      analysis_status: i === 0 ? 'approved' : 'none',
      analysis_timestamp: i === 0 ? new Date('2026-11-15T12:00:00.000Z') : null,
      assessment_version: i + 1,
      analysis_description: i === 0 ? 'AI improved guide description.' : null,
      analysis_subject: i === 0 ? 'Computer Networks' : null,
      analysis_keyword: i === 0 ? 'subnetting, ospf, routing' : null,
      analysis_difficulty: i === 0 ? 'Beginner' : null,
      analysis_resource_type: i === 0 ? 'Article' : null
    }));

    ResourceModel.findAll = async () => sampleCatalog;
    const exportRes = createMockResponse();
    await exportResourcesBackup({ user: { role: 'admin' } }, exportRes, (err) => { throw err; });

    assert.strictEqual(exportRes.statusCode, 200);
    assert.strictEqual(
      exportRes.headers['content-type'],
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    assert(exportRes.headers['content-disposition'].includes('.xlsx'));
    assert(Buffer.isBuffer(exportRes.body));

    // 4. Export workbook format and metadata (2 sheets, no DB IDs or secrets)
    const exportedSheets = await readXlsxFile(exportRes.body);
    assert.strictEqual(exportedSheets.length, 2);
    assert.strictEqual(exportedSheets[0].sheet, 'Resources');
    assert.strictEqual(exportedSheets[1].sheet, 'BackupMetadata');
    assert.deepStrictEqual(exportedSheets[0].data[0], BACKUP_EXPORT_COLUMNS);
    assert(!exportedSheets[0].data[0].includes('id'));
    assert(!exportedSheets[0].data[0].includes('assessment_version'));
    // Header + 25 rows exported (not paginated at 10 or 20)
    assert.strictEqual(exportedSheets[0].data.length, 26);

    const metadataPairs = Object.fromEntries(exportedSheets[1].data.slice(1));
    assert.strictEqual(metadataPairs.format, BACKUP_FORMAT_ID);
    assert.strictEqual(metadataPairs.version, BACKUP_FORMAT_VERSION);
    assert.strictEqual(String(metadataPairs.record_count), '25');
    assert(!Number.isNaN(Date.parse(metadataPairs.exported_at)));

    // Unsupported backup version is rejected cleanly
    const badVersionBuf = await writeXlsxFile([
      {
        sheet: 'Resources',
        data: [
          BACKUP_EXPORT_COLUMNS.map((c) => ({ value: c, type: String })),
          BACKUP_EXPORT_COLUMNS.map((c) => ({ value: c === 'url' ? 'https://example.com/1' : 'x', type: String }))
        ]
      },
      {
        sheet: 'BackupMetadata',
        data: [
          [{ value: 'key', type: String }, { value: 'value', type: String }],
          [{ value: 'format', type: String }, { value: BACKUP_FORMAT_ID, type: String }],
          [{ value: 'version', type: String }, { value: '99.0', type: String }]
        ]
      }
    ]).toBuffer();
    await assert.rejects(() => parseXlsx(badVersionBuf), /Unsupported SSR backup XLSX version/);

    // 3. Export empty catalogue
    ResourceModel.findAll = async () => [];
    const emptyRes = createMockResponse();
    await exportResourcesBackup({ user: { role: 'admin' } }, emptyRes, (err) => { throw err; });
    const emptySheets = await readXlsxFile(emptyRes.body);
    assert.strictEqual(emptySheets[0].data.length, 1);
    assert.strictEqual(Object.fromEntries(emptySheets[1].data.slice(1)).record_count, '0');
    const emptyImportReport = await prepareImport(
      file('empty-backup.xlsx', emptyRes.body),
      undefined,
      { findIdentityMatches: async () => [] }
    );
    assert.strictEqual(emptyImportReport.isBackup, true);
    assert.strictEqual(emptyImportReport.summary.total, 0);

    // 5. Exported workbook parsed by existing importer & 6. Approved AI metadata survives export and restore
    ResourceModel.findAll = async () => [sampleCatalog[0], sampleCatalog[1]];
    const twoRowBackup = await exportResourcesToXlsx([sampleCatalog[0], sampleCatalog[1]]);
    ResourceModel.findIdentityMatches = async () => [];

    const backupPreview = await prepareImport(
      file(twoRowBackup.filename, twoRowBackup.buffer),
      undefined,
      ResourceModel
    );
    assert.strictEqual(backupPreview.isBackup, true);
    assert.strictEqual(backupPreview.backupMetadata.version, BACKUP_FORMAT_VERSION);
    assert.strictEqual(backupPreview.summary.insertable, 2);

    const restoredApproved = backupPreview.candidates[0].mapped;
    // Admin-maintained fields preserved without overwriting with analysis_* values
    assert.strictEqual(restoredApproved.title, 'Resource 1');
    assert.strictEqual(restoredApproved.subject, 'Admin Networking');
    assert.strictEqual(restoredApproved.keyword, 'admin-net, protocols');
    assert.strictEqual(restoredApproved.difficulty, 'Intermediate');
    assert.strictEqual(restoredApproved.resource_type, 'Article / Guide');
    assert.strictEqual(restoredApproved.description, 'Administrator maintained summary.');
    // Reversible arrays & approved AI metadata preserved
    assert.deepStrictEqual(restoredApproved.topics, ['Routing, Switching', 'TCP/IP']);
    assert.deepStrictEqual(restoredApproved.prerequisites, ['Binary math; Logic', 'OSI Model']);
    assert.strictEqual(restoredApproved.analysis_status, 'approved');
    assert.strictEqual(restoredApproved.analysis_description, 'AI improved guide description.');
    assert.strictEqual(restoredApproved.analysis_subject, 'Computer Networks');
    assert.strictEqual(restoredApproved.analysis_keyword, 'subnetting, ospf, routing');
    assert.strictEqual(restoredApproved.analysis_difficulty, 'Beginner');
    assert.strictEqual(restoredApproved.analysis_resource_type, 'Article');
    assert.strictEqual(restoredApproved.difficulty_reason, 'Covers subnetting and routing concepts.');
    assert.strictEqual(restoredApproved.analysis_confidence, 0.91);
    assert.strictEqual(restoredApproved.analysis_timestamp, '2026-11-15T12:00:00.000Z');

    // 8. Missing AI metadata imports as unassessed
    const restoredUnassessed = backupPreview.candidates[1].mapped;
    assert.strictEqual(restoredUnassessed.analysis_status, 'none');
    assert.strictEqual(restoredUnassessed.analysis_confidence, null);
    assert.strictEqual(restoredUnassessed.difficulty_reason, null);
    assert.strictEqual(restoredUnassessed.analysis_description, null);

    // Confirm transactional DB insert via confirmResourceImport
    const executedQueries = [];
    let released = false;
    db.pool.connect = async () => ({
      async query(sql, params) {
        executedQueries.push({ sql, params });
        if (sql.includes('SELECT title, url FROM resources FOR UPDATE')) {
          return { rows: [{ title: 'Already There', url: 'https://example.com/exists' }] };
        }
        return { rows: [], rowCount: 1 };
      },
      release() {
        released = true;
      }
    });

    const confirmRes = createMockResponse();
    await confirmResourceImport(
      {
        file: file(twoRowBackup.filename, twoRowBackup.buffer),
        body: { confirmed: 'true' }
      },
      confirmRes,
      (err) => { throw err; }
    );
    assert.strictEqual(confirmRes.statusCode, 200);
    assert.strictEqual(confirmRes.body.data.inserted, 2);
    assert.strictEqual(released, true);
    assert.strictEqual(executedQueries[0].sql, 'BEGIN');
    assert(executedQueries[executedQueries.length - 1].sql === 'COMMIT');
    const insertCalls = executedQueries.filter((q) => q.sql.includes('INSERT INTO resources'));
    assert.strictEqual(insertCalls.length, 2);
    assert.strictEqual(insertCalls[0].params[11], 'approved');
    assert.strictEqual(insertCalls[0].params[13], 'AI improved guide description.');
    assert.strictEqual(insertCalls[1].params[11], 'none');
    assert.strictEqual(insertCalls[1].params[13], null);

    // 7. Ordinary XLSX import remains backward compatible (analysis_status = 'none')
    const plainReport = await prepareImport(
      file('plain.xlsx', xlsx),
      undefined,
      { findIdentityMatches: async () => [] }
    );
    assert.strictEqual(plainReport.isBackup, false);
    assert.strictEqual(plainReport.candidates[0].mapped.analysis_status, 'none');
    assert.strictEqual(plainReport.candidates[0].mapped.analysis_description, null);

    // 9. Invalid AI metadata is never approved (out-of-range confidence, missing reason, invalid resource_type, bad JSON)
    const invalidAiSheet = await writeXlsxFile([
      {
        sheet: 'Resources',
        data: [
          BACKUP_EXPORT_COLUMNS.map((c) => ({ value: c, type: String })),
          [
            'Bad Confidence', 'CS', 'sql', 'Beginner', 'Course', 'Valid desc', 'https://example.com/bad-conf',
            '["SQL"]', '[]', 'approved', 'AI desc', 'CS', 'sql', 'Beginner', 'Course', 'Reason', '1.5', ''
          ].map((v) => ({ value: v, type: String })),
          [
            'Empty Confidence', 'CS', 'sql', 'Beginner', 'Course', 'Valid desc', 'https://example.com/empty-conf',
            '["SQL"]', '[]', 'approved', 'AI desc', 'CS', 'sql', 'Beginner', 'Course', 'Reason', '', ''
          ].map((v) => ({ value: v, type: String })),
          [
            'Missing Reason', 'CS', 'sql', 'Beginner', 'Course', 'Valid desc', 'https://example.com/no-reason',
            '["SQL"]', '[]', 'approved', 'AI desc', 'CS', 'sql', 'Beginner', 'Course', '', '0.85', ''
          ].map((v) => ({ value: v, type: String })),
          [
            'Bad Topics JSON', 'CS', 'sql', 'Beginner', 'Course', 'Valid desc', 'https://example.com/bad-json',
            '["unclosed', '[]', 'approved', 'AI desc', 'CS', 'sql', 'Beginner', 'Course', 'Reason', '0.85', ''
          ].map((v) => ({ value: v, type: String }))
        ]
      }
    ]).toBuffer();

    const invalidAiReport = await prepareImport(
      file('invalid-ai.xlsx', invalidAiSheet),
      undefined,
      { findIdentityMatches: async () => [] }
    );
    assert.strictEqual(invalidAiReport.candidates.length, 4);
    invalidAiReport.candidates.forEach((c, idx) => {
      assert.strictEqual(c.mapped.analysis_status, 'none', `Invalid AI row ${idx + 1} must not be approved`);
      assert.strictEqual(c.mapped.analysis_confidence, null);
      assert.strictEqual(c.mapped.difficulty_reason, null);
      assert.strictEqual(c.mapped.analysis_description, null);
      assert(Array.isArray(invalidAiReport.rows[idx].warnings) && invalidAiReport.rows[idx].warnings.length > 0);
    });

    // 10. Duplicate behavior remains unchanged during backup restore (existing resources never overwritten)
    ResourceModel.findIdentityMatches = async () => [{ title: 'Resource 1', url: 'https://example.com/r/1' }];
    const dupBackupReport = await prepareImport(
      file(twoRowBackup.filename, twoRowBackup.buffer),
      undefined,
      ResourceModel
    );
    assert.strictEqual(dupBackupReport.summary.existingDuplicates, 1);
    assert.strictEqual(dupBackupReport.summary.insertable, 1);
    assert.strictEqual(dupBackupReport.candidates[0].mapped.title, 'Resource 2');

    // 11. Database transaction rollback on failure
    ResourceModel.findIdentityMatches = async () => [];
    const rollbackQueries = [];
    let rollbackReleased = false;
    db.pool.connect = async () => ({
      async query(sql) {
        rollbackQueries.push(sql);
        if (sql.includes('SELECT title, url FROM resources FOR UPDATE')) {
          return { rows: [] };
        }
        if (sql.includes('INSERT INTO resources')) {
          throw new Error('Simulated DB constraint failure');
        }
        return { rows: [], rowCount: 0 };
      },
      release() {
        rollbackReleased = true;
      }
    });
    await assert.rejects(
      () =>
        confirmResourceImport(
          {
            file: file(twoRowBackup.filename, twoRowBackup.buffer),
            body: { confirmed: 'true' }
          },
          createMockResponse(),
          (err) => { throw err; }
        ),
      /Simulated DB constraint failure/
    );
    assert.strictEqual(rollbackReleased, true);
    assert.strictEqual(rollbackQueries[0], 'BEGIN');
    assert(rollbackQueries.includes('ROLLBACK'));
    assert(!rollbackQueries.includes('COMMIT'));

    // 12. Unauthorized export access is rejected
    let nextCalled = false;
    const unauthRes = {
      statusCode: 200,
      body: null,
      status(code) { this.statusCode = code; return this; },
      json(payload) { this.body = payload; return this; },
      redirect() { throw new Error('API request should receive 401 JSON, not redirect'); }
    };
    requireAdmin(
      { originalUrl: '/api/resources/export', session: {} },
      unauthRes,
      () => { nextCalled = true; }
    );
    assert.strictEqual(unauthRes.statusCode, 401);
    assert.strictEqual(nextCalled, false);

    // 13. Package-lock dependency consistency
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '../../package.json'), 'utf8'));
    const lock = JSON.parse(fs.readFileSync(path.join(__dirname, '../../package-lock.json'), 'utf8'));
    assert(pkg.dependencies && pkg.dependencies['write-excel-file']);
    assert(!pkg.devDependencies || !pkg.devDependencies['write-excel-file']);
    assert.strictEqual(
      lock.packages[''].dependencies['write-excel-file'],
      pkg.dependencies['write-excel-file']
    );
    assert(
      !lock.packages[''].devDependencies ||
      !lock.packages[''].devDependencies['write-excel-file']
    );
    assert(lock.packages['node_modules/write-excel-file']);
    assert.strictEqual(lock.packages['node_modules/write-excel-file'].dev, undefined);

    // 14. Large backup (> 2,000 resources) & row boundaries
    const largeCatalog = Array.from({ length: 2100 }, (_, i) => ({
      id: i + 1,
      title: `Large Catalogue Resource ${i + 1}`,
      subject: i === 0 ? 'Admin Databases' : 'Computer Science',
      keyword: `scale-key-${i + 1}`,
      difficulty: 'Intermediate',
      resource_type: 'Course',
      description: `Detailed description for resource ${i + 1}`,
      url: `https://example.com/large/${i + 1}`,
      topics: i === 0 ? ['SQL, Indexing', 'Transactions'] : ['Fundamentals'],
      prerequisites: i === 0 ? ['Algebra; Logic'] : [],
      difficulty_reason: i % 2 === 0 ? 'Covers multi-step architectural reasoning.' : null,
      analysis_confidence: i % 2 === 0 ? 0.88 : null,
      analysis_status: i % 2 === 0 ? 'approved' : 'none',
      analysis_timestamp: i % 2 === 0 ? '2026-11-15T12:00:00.000Z' : null,
      analysis_description: i % 2 === 0 ? `AI verified summary for ${i + 1}` : null,
      analysis_subject: i % 2 === 0 ? 'Database Systems' : null,
      analysis_keyword: i % 2 === 0 ? 'sql, btree, acid' : null,
      analysis_difficulty: i % 2 === 0 ? 'Advanced' : null,
      analysis_resource_type: i % 2 === 0 ? 'Documentation' : null
    }));

    const largeBackup = await exportResourcesToXlsx(largeCatalog);
    assert.strictEqual(largeBackup.metadata.recordCount, 2100);

    const largeReport = await prepareImport(
      file(largeBackup.filename, largeBackup.buffer),
      undefined,
      { findIdentityMatches: async () => [] }
    );
    assert.strictEqual(largeReport.isBackup, true);
    assert.strictEqual(largeReport.summary.total, 2100);
    assert.strictEqual(largeReport.summary.insertable, 2100);

    const largeApproved = largeReport.candidates[0].mapped;
    assert.strictEqual(largeApproved.subject, 'Admin Databases');
    assert.strictEqual(largeApproved.analysis_status, 'approved');
    assert.strictEqual(largeApproved.analysis_description, 'AI verified summary for 1');
    assert.strictEqual(largeApproved.analysis_subject, 'Database Systems');
    assert.strictEqual(largeApproved.analysis_keyword, 'sql, btree, acid');
    assert.strictEqual(largeApproved.analysis_difficulty, 'Advanced');
    assert.strictEqual(largeApproved.analysis_resource_type, 'Documentation');
    assert.strictEqual(largeApproved.difficulty_reason, 'Covers multi-step architectural reasoning.');
    assert.strictEqual(largeApproved.analysis_confidence, 0.88);
    assert.strictEqual(largeApproved.analysis_timestamp, '2026-11-15T12:00:00.000Z');
    assert.deepStrictEqual(largeApproved.topics, ['SQL, Indexing', 'Transactions']);
    assert.deepStrictEqual(largeApproved.prerequisites, ['Algebra; Logic']);
    assert.strictEqual(largeReport.candidates[1].mapped.analysis_status, 'none');

    const largeQueries = [];
    db.pool.connect = async () => ({
      async query(sql, params) {
        largeQueries.push({ sql, params });
        if (sql.includes('SELECT title, url FROM resources FOR UPDATE')) {
          return { rows: [] };
        }
        return { rows: [], rowCount: 1 };
      },
      release() {}
    });
    const confirmLargeRes = createMockResponse();
    await confirmResourceImport(
      {
        file: file(largeBackup.filename, largeBackup.buffer),
        body: { confirmed: 'true' }
      },
      confirmLargeRes,
      (err) => { throw err; }
    );
    assert.strictEqual(confirmLargeRes.statusCode, 200);
    assert.strictEqual(confirmLargeRes.body.data.inserted, 2100);
    const largeInsertCalls = largeQueries.filter((q) => q.sql.includes('INSERT INTO resources'));
    assert.strictEqual(largeInsertCalls.length, 2100);
    assert.strictEqual(largeInsertCalls[0].params[11], 'approved');
    assert.strictEqual(largeInsertCalls[0].params[13], 'AI verified summary for 1');

    // Ordinary non-backup XLSX stays bounded to MAX_ROWS (2,000)
    const plain2001Rows = [
      ['title', 'subject', 'keyword', 'difficulty', 'resource_type', 'description', 'url'].map((v) => ({ value: v, type: String })),
      ...Array.from({ length: MAX_ROWS + 1 }, (_, i) =>
        [`Plain ${i + 1}`, 'CS', 'js', 'Beginner', 'Course', 'Desc', `https://example.com/p/${i + 1}`]
          .map((v) => ({ value: v, type: String }))
      )
    ];
    const plain2001Buf = await writeXlsxFile(plain2001Rows).toBuffer();
    await assert.rejects(
      () => prepareImport(file('plain-2001.xlsx', plain2001Buf), undefined, { findIdentityMatches: async () => [] }),
      /at most 2000 data rows/
    );

    // Export rejects > MAX_BACKUP_ROWS (10,000)
    await assert.rejects(
      () => exportResourcesToXlsx(Array.from({ length: MAX_BACKUP_ROWS + 1 }, () => ({}))),
      /at most 10000 data rows/
    );

    // 15. File-size limit & > 5 MB backup restore verification
    const multiMbCatalog = Array.from({ length: 800 }, (_, i) => ({
      id: i + 1,
      title: `MultiMB Backup Resource ${i + 1}`,
      subject: 'Systems Engineering',
      keyword: 'storage, compression',
      difficulty: 'Advanced',
      resource_type: 'Documentation',
      description: crypto.randomBytes(3200).toString('base64'),
      url: `https://example.com/mb/${i + 1}`,
      topics: ['Performance', 'Architecture'],
      prerequisites: ['Systems Basics'],
      difficulty_reason: 'Evaluates large-scale systems tradeoffs.',
      analysis_confidence: 0.94,
      analysis_status: 'approved',
      analysis_timestamp: '2026-11-15T12:00:00.000Z',
      analysis_description: crypto.randomBytes(3200).toString('base64'),
      analysis_subject: 'Systems Engineering',
      analysis_keyword: 'performance, architecture',
      analysis_difficulty: 'Advanced',
      analysis_resource_type: 'Documentation'
    }));
    const multiMbBackup = await exportResourcesToXlsx(multiMbCatalog);
    assert(
      multiMbBackup.buffer.length > MAX_FILE_BYTES && multiMbBackup.buffer.length <= MAX_BACKUP_FILE_BYTES,
      `Expected >5 MB and <=15 MB backup buffer, got ${multiMbBackup.buffer.length} bytes`
    );
    const multiMbReport = await prepareImport(
      file(multiMbBackup.filename, multiMbBackup.buffer),
      undefined,
      { findIdentityMatches: async () => [] }
    );
    assert.strictEqual(multiMbReport.isBackup, true);
    assert.strictEqual(multiMbReport.summary.insertable, 800);
    assert.strictEqual(multiMbReport.candidates[0].mapped.analysis_status, 'approved');
    assert.strictEqual(multiMbReport.candidates[0].mapped.analysis_confidence, 0.94);

    // File-size boundaries (exact MAX_BACKUP_FILE_BYTES allowed for backup; +1 rejected; >5 MB ordinary rejected)
    const parsedBoundaryBackup = await parseUpload({
      originalname: twoRowBackup.filename,
      buffer: twoRowBackup.buffer,
      size: MAX_BACKUP_FILE_BYTES
    });
    assert.strictEqual(parsedBoundaryBackup.backupMetadata.isBackup, true);
    await assert.rejects(
      () => parseUpload({
        originalname: twoRowBackup.filename,
        buffer: twoRowBackup.buffer,
        size: MAX_BACKUP_FILE_BYTES + 1
      }),
      /15 MB or smaller/
    );
    await assert.rejects(
      () => parseUpload({
        originalname: 'plain.xlsx',
        buffer: xlsx,
        size: MAX_FILE_BYTES + 1
      }),
      /5 MB or smaller/
    );
    await assert.rejects(
      () => parseUpload({
        originalname: 'plain.csv',
        buffer: csv,
        size: MAX_FILE_BYTES + 1
      }),
      /5 MB or smaller/
    );

    // Frontend & UI check (including non-empty restore semantics)
    const manageView = fs.readFileSync(path.join(__dirname, '../../views/manage.ejs'), 'utf8');
    const manageScript = fs.readFileSync(path.join(__dirname, '../../public/js/manage.js'), 'utf8');
    assert(manageView.includes('id="exportBackupBtn"'));
    assert(manageView.includes('skip policy'));
    assert(manageView.includes('does not update'));
    assert(/clean destination database is recommended/i.test(manageView));
    assert(manageScript.includes('/api/resources/export'));
    assert(manageScript.includes('without updating existing records'));
    assert(/clean destination database is recommended/i.test(manageScript));
    assert(manageScript.includes('existing resources were not updated'));

    console.log('Resource Phase 6B import & backup tests: all 15 suites passed');
  } finally {
    ResourceModel.findAll = originalFindAll;
    ResourceModel.findIdentityMatches = originalFindIdentityMatches;
    db.pool.connect = originalPoolConnect;
  }
}

runTests().catch((error) => {
  console.error('Resource Phase 6B import & backup tests: failed', error);
  process.exitCode = 1;
});
