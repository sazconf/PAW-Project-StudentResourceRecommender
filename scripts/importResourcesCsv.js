require('dotenv').config();

const fs = require('fs');
const path = require('path');
const { query, pool } = require('../config/db');

const REQUIRED_HEADERS = [
  'title',
  'platform',
  'url',
  'description',
  'subject',
  'topics',
  'difficulty',
  'resource_type',
  'keyword',
  'source_verification',
  'admin_review_note'
];
const ALLOWED_DIFFICULTIES = ['Beginner', 'Intermediate', 'Advanced', 'Unknown'];
const ALLOWED_RESOURCE_TYPES = [
  'Course',
  'Tutorial',
  'Article',
  'Documentation',
  'Video',
  'Book',
  'Other'
];
const MAX_LENGTHS = {
  title: 255,
  subject: 100,
  keyword: 255,
  difficulty: 30,
  resource_type: 50,
  url: 2048
};

function parseCsv(text) {
  if (typeof text !== 'string') throw new Error('CSV content must be a string.');

  const rows = [];
  let fields = [];
  let field = '';
  let inQuotes = false;
  let line = 1;
  let rowStartLine = 1;
  let sawValue = false;

  const finishRow = () => {
    if (fields.length === 0 && field === '' && !sawValue) return;
    fields.push(field);
    rows.push({ values: fields, rowNumber: rowStartLine });
    fields = [];
    field = '';
    sawValue = false;
    rowStartLine = line;
  };

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (inQuotes) {
      if (character === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += character;
        if (character === '\n') line += 1;
      }
      sawValue = true;
      continue;
    }

    if (character === '"' && field === '') {
      inQuotes = true;
      sawValue = true;
    } else if (character === '"') {
      throw new Error(`Malformed quote on CSV row ${rowStartLine}.`);
    } else if (character === ',') {
      fields.push(field);
      field = '';
      sawValue = true;
    } else if (character === '\r') {
      if (text[index + 1] !== '\n') finishRow();
    } else if (character === '\n') {
      line += 1;
      finishRow();
    } else {
      field += character;
      sawValue = true;
    }
  }

  if (inQuotes) {
    throw new Error(`Unterminated quoted field starting on CSV row ${rowStartLine}.`);
  }
  if (fields.length > 0 || field !== '' || sawValue) finishRow();
  if (rows.length === 0) throw new Error('CSV is empty.');

  const headers = rows[0].values.map((header) => header.replace(/^\uFEFF/, '').trim());
  if (headers.length !== REQUIRED_HEADERS.length ||
      headers.some((header, index) => header !== REQUIRED_HEADERS[index])) {
    throw new Error(`CSV headers must be: ${REQUIRED_HEADERS.join(', ')}.`);
  }

  const records = [];
  rows.slice(1).forEach((row) => {
    if (row.values.length === 1 && row.values[0].trim() === '') return;
    if (row.values.length !== headers.length) {
      records.push({
        rowNumber: row.rowNumber,
        error: `Expected ${headers.length} fields but found ${row.values.length}.`
      });
      return;
    }
    const record = {};
    headers.forEach((header, index) => {
      record[header] = row.values[index];
    });
    records.push({ rowNumber: row.rowNumber, record });
  });
  return { headers, records };
}

function normalizeTitle(title) {
  return String(title || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

function normalizeUrl(value) {
  const parsed = new URL(String(value || '').trim());
  parsed.hash = '';
  return parsed.toString().replace(/\/$/, '').toLowerCase();
}

function splitList(value) {
  return String(value || '')
    .split(';')
    .map((item) => item.trim())
    .filter(Boolean);
}

function validateRecord(record, rowNumber) {
  const errors = [];
  const required = ['title', 'subject', 'url', 'difficulty', 'resource_type', 'keyword'];
  required.forEach((field) => {
    if (typeof record[field] !== 'string' || record[field].trim() === '') {
      errors.push(`${field} is required.`);
    }
  });

  Object.entries(MAX_LENGTHS).forEach(([field, max]) => {
    if (typeof record[field] === 'string' && record[field].trim().length > max) {
      errors.push(`${field} must be at most ${max} characters.`);
    }
  });

  if (record.difficulty && !ALLOWED_DIFFICULTIES.includes(record.difficulty.trim())) {
    errors.push(`difficulty must be one of: ${ALLOWED_DIFFICULTIES.join(', ')}.`);
  }
  if (record.resource_type && !ALLOWED_RESOURCE_TYPES.includes(record.resource_type.trim())) {
    errors.push(`resource_type must be one of: ${ALLOWED_RESOURCE_TYPES.join(', ')}.`);
  }

  if (record.url) {
    try {
      const parsed = new URL(record.url.trim());
      if (!['http:', 'https:'].includes(parsed.protocol)) {
        errors.push('url must use HTTP or HTTPS.');
      }
    } catch (error) {
      errors.push('url must be a valid HTTP or HTTPS URL.');
    }
  }

  return {
    rowNumber,
    valid: errors.length === 0,
    errors
  };
}

function mapRecord(record) {
  return {
    title: record.title.trim(),
    subject: record.subject.trim(),
    keyword: splitList(record.keyword).join(', '),
    difficulty: record.difficulty.trim(),
    resource_type: record.resource_type.trim(),
    description: String(record.description || '').trim(),
    url: record.url.trim(),
    topics: splitList(record.topics),
    prerequisites: [],
    difficulty_reason: null,
    analysis_confidence: null,
    analysis_status: 'none',
    analysis_timestamp: null,
    sourceMetadata: {
      platform: record.platform,
      source_verification: record.source_verification,
      admin_review_note: record.admin_review_note
    }
  };
}

function buildDuplicateSets(rows) {
  const titles = new Set();
  const urls = new Set();
  const duplicates = [];
  rows.forEach(({ rowNumber, mapped }) => {
    const title = normalizeTitle(mapped.title);
    const url = normalizeUrl(mapped.url);
    const reasons = [];
    if (titles.has(title)) reasons.push('duplicate title in CSV');
    if (urls.has(url)) reasons.push('duplicate URL in CSV');
    if (reasons.length) duplicates.push({ rowNumber, reasons });
    titles.add(title);
    urls.add(url);
  });
  return { titles, urls, duplicates };
}

function existingDuplicateSets(rows) {
  const titles = new Set();
  const urls = new Set();
  rows.forEach((row) => {
    if (row.title) titles.add(normalizeTitle(row.title));
    if (row.url) {
      try {
        urls.add(normalizeUrl(row.url));
      } catch (error) {
        // Existing malformed URLs cannot match a valid import URL.
      }
    }
  });
  return { titles, urls };
}

async function getExistingResources(database) {
  const result = await database.query('SELECT id, title, url FROM resources');
  return result.rows;
}

function makeReport(filePath) {
  return {
    filePath,
    dryRun: true,
    inserted: 0,
    wouldInsert: 0,
    skipped: 0,
    invalid: 0,
    records: [],
    csvOnlyMetadata: []
  };
}

function csvOnlyMetadata(record, rowNumber) {
  return {
    rowNumber,
    title: record.title,
    url: record.url,
    platform: record.platform,
    source_verification: record.source_verification,
    admin_review_note: record.admin_review_note
  };
}

async function prepareImport(filePath, database) {
  const content = fs.readFileSync(filePath, 'utf8');
  const parsed = parseCsv(content);
  const report = makeReport(filePath);
  const candidates = [];

  parsed.records.forEach((entry) => {
    if (entry.error) {
      report.invalid += 1;
      report.records.push({ rowNumber: entry.rowNumber, status: 'invalid', errors: [entry.error] });
      return;
    }
    const validation = validateRecord(entry.record, entry.rowNumber);
    if (!validation.valid) {
      report.invalid += 1;
      report.csvOnlyMetadata.push(csvOnlyMetadata(entry.record, entry.rowNumber));
      report.records.push({
        rowNumber: entry.rowNumber,
        title: entry.record.title,
        url: entry.record.url,
        platform: entry.record.platform,
        source_verification: entry.record.source_verification,
        admin_review_note: entry.record.admin_review_note,
        status: 'invalid',
        errors: validation.errors
      });
      return;
    }
    candidates.push({ rowNumber: entry.rowNumber, mapped: mapRecord(entry.record) });
  });

  const csvDuplicates = buildDuplicateSets(candidates);
  const existing = existingDuplicateSets(await getExistingResources(database));
  const seenTitles = new Set();
  const seenUrls = new Set();

  candidates.forEach(({ rowNumber, mapped }) => {
    const title = normalizeTitle(mapped.title);
    const url = normalizeUrl(mapped.url);
    const reasons = [];
    if (seenTitles.has(title)) reasons.push('duplicate title in CSV');
    if (seenUrls.has(url)) reasons.push('duplicate URL in CSV');
    if (existing.titles.has(title)) reasons.push('duplicate title in database');
    if (existing.urls.has(url)) reasons.push('duplicate URL in database');
    seenTitles.add(title);
    seenUrls.add(url);

    const metadata = csvOnlyMetadata({
      title: mapped.title,
      url: mapped.url,
      platform: mapped.sourceMetadata.platform,
      source_verification: mapped.sourceMetadata.source_verification,
      admin_review_note: mapped.sourceMetadata.admin_review_note
    }, rowNumber);
    report.csvOnlyMetadata.push(metadata);
    if (reasons.length) {
      report.skipped += 1;
      report.records.push({ ...metadata, status: 'skipped', reasons });
    } else {
      report.wouldInsert += 1;
      report.records.push({ ...metadata, status: 'insertable' });
    }
  });

  report.candidates = candidates
    .filter(({ rowNumber }) =>
      report.records.some((record) => record.rowNumber === rowNumber && record.status === 'insertable')
    );
  report.csvDuplicateRows = csvDuplicates.duplicates;
  return report;
}

async function insertRecords(report, database) {
  const client = await database.pool.connect();
  let inserted = 0;
  try {
    await client.query('BEGIN');
    const existing = existingDuplicateSets(
      (await client.query('SELECT id, title, url FROM resources FOR UPDATE')).rows
    );
    const titles = new Set(existing.titles);
    const urls = new Set(existing.urls);

    for (const { rowNumber, mapped } of report.candidates) {
      const title = normalizeTitle(mapped.title);
      const url = normalizeUrl(mapped.url);
      if (titles.has(title) || urls.has(url)) {
        report.skipped += 1;
        report.wouldInsert -= 1;
        const record = report.records.find((item) => item.rowNumber === rowNumber);
        record.status = 'skipped';
        record.reasons = ['duplicate detected during transaction recheck'];
        continue;
      }
      await client.query(
        `INSERT INTO resources (
          title, subject, keyword, difficulty, resource_type, description, url,
          topics, prerequisites, difficulty_reason, analysis_confidence,
          analysis_status, analysis_timestamp
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NULL, NULL, 'none', NULL)`,
        [
          mapped.title,
          mapped.subject,
          mapped.keyword,
          mapped.difficulty,
          mapped.resource_type,
          mapped.description,
          mapped.url,
          mapped.topics,
          mapped.prerequisites
        ]
      );
      titles.add(title);
      urls.add(url);
      inserted += 1;
    }
    await client.query('COMMIT');
    report.inserted = inserted;
    report.dryRun = false;
    report.wouldInsert = 0;
    return report;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function runImport({
  filePath,
  dryRun = true,
  confirmed = false,
  database = { query, pool }
}) {
  if (!filePath) throw new Error('A CSV file path is required.');
  const report = await prepareImport(path.resolve(filePath), database);
  if (dryRun) return report;
  if (!confirmed) {
    throw new Error('Actual import requires the explicit --confirm-import flag.');
  }
  return insertRecords(report, database);
}

function parseArguments(argv) {
  const args = [...argv];
  const importIndex = args.indexOf('--import');
  const confirmIndex = args.indexOf('--confirm-import');
  const fileIndex = args.indexOf('--file');
  return {
    filePath: fileIndex >= 0 ? args[fileIndex + 1] : path.join(process.cwd(), 'ssr_learning_resources_97.csv'),
    dryRun: importIndex < 0,
    confirmed: confirmIndex >= 0
  };
}

async function main() {
  const options = parseArguments(process.argv.slice(2));
  const report = await runImport(options);
  console.log(JSON.stringify({
    mode: report.dryRun ? 'dry-run' : 'import',
    filePath: report.filePath,
    wouldInsert: report.wouldInsert,
    inserted: report.inserted,
    skipped: report.skipped,
    invalid: report.invalid,
    csvOnlyMetadataRecords: report.csvOnlyMetadata.length,
    details: report.records
  }, null, 2));
}

if (require.main === module) {
  main().catch((error) => {
    console.error(`Resource CSV import failed: ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = {
  REQUIRED_HEADERS,
  ALLOWED_DIFFICULTIES,
  ALLOWED_RESOURCE_TYPES,
  parseCsv,
  normalizeTitle,
  normalizeUrl,
  splitList,
  validateRecord,
  mapRecord,
  prepareImport,
  insertRecords,
  runImport
};
