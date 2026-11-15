const assert = require('assert');
const writeXlsxFile = require('write-excel-file/node');
const {
  parseCsv,
  parseXlsx,
  parseUpload,
  mapRows,
  prepareImport,
  normalizeUrl
} = require('../services/resourceImport.service');

function file(name, buffer) {
  return { originalname: name, buffer, size: buffer.length };
}

async function runTests() {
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

  console.log('Resource Phase 6B import tests: passed');
}

runTests().catch((error) => {
  console.error('Resource Phase 6B import tests: failed', error);
  process.exitCode = 1;
});
