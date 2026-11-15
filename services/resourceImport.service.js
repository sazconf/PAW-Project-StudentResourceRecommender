const path = require('path');
const readXlsxFile = require('read-excel-file/node');

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_ROWS = 2000;
const PREVIEW_ROWS = 100;
const ALLOWED_EXTENSIONS = new Set(['.csv', '.xlsx']);
const ALLOWED_DIFFICULTIES = ['Beginner', 'Intermediate', 'Advanced', 'Unknown'];
const ALLOWED_RESOURCE_TYPES = [
  'Video Tutorial',
  'Article / Guide',
  'Interactive Lab',
  'Documentation',
  'Book / eBook',
  'Course',
  'Tutorial',
  'Article',
  'Video',
  'Book',
  'Other'
];
const MAX_LENGTHS = {
  title: 255,
  subject: 100,
  keyword: 255,
  difficulty: 30,
  resource_type: 50
};
const IMPORT_FIELDS = [
  'title',
  'subject',
  'keyword',
  'difficulty',
  'resource_type',
  'description',
  'url',
  'topics',
  'prerequisites'
];
const HEADER_ALIASES = {
  title: ['title', 'name', 'resource title'],
  subject: ['subject', 'category', 'course'],
  keyword: ['keyword', 'keywords', 'tags', 'topics'],
  difficulty: ['difficulty', 'level'],
  resource_type: ['resource type', 'resource_type', 'type', 'format'],
  description: ['description', 'summary', 'details'],
  url: ['url', 'link', 'resource url', 'website'],
  topics: ['topics', 'topic'],
  prerequisites: ['prerequisites', 'prerequisite', 'prior knowledge']
};

function normalizeHeader(value) {
  return String(value || '').trim().toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
}

function normalizeTitle(value) {
  return String(value || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

function normalizeUrl(value) {
  const parsed = new URL(String(value || '').trim());
  parsed.hash = '';
  return parsed.toString().replace(/\/$/, '').toLowerCase();
}

function splitList(value) {
  return String(value || '')
    .split(/[;,]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function parseCsv(content) {
  if (!Buffer.isBuffer(content)) throw new Error('CSV content must be a buffer.');
  const text = content.toString('utf8');
  if (text.includes('\u0000')) throw new Error('The CSV file contains invalid binary content.');
  const rows = [];
  let fields = [];
  let field = '';
  let inQuotes = false;
  let line = 1;
  let rowStartLine = 1;

  const finishRow = () => {
    if (fields.length === 0 && field === '') return;
    fields.push(field);
    rows.push({ values: fields, rowNumber: rowStartLine });
    fields = [];
    field = '';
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
      continue;
    }
    if (character === '"' && field === '') {
      inQuotes = true;
    } else if (character === '"') {
      throw new Error(`Malformed quote on CSV row ${rowStartLine}.`);
    } else if (character === ',') {
      fields.push(field);
      field = '';
    } else if (character === '\r') {
      if (text[index + 1] !== '\n') finishRow();
    } else if (character === '\n') {
      line += 1;
      finishRow();
    } else {
      field += character;
    }
  }
  if (inQuotes) throw new Error(`Unterminated quoted field starting on CSV row ${rowStartLine}.`);
  if (fields.length > 0 || field !== '') finishRow();
  if (rows.length === 0) throw new Error('The CSV file is empty.');
  const headers = rows[0].values.map((value) => String(value).replace(/^\uFEFF/, '').trim());
  return {
    headers,
    rows: rows.slice(1).map((row) => ({
      rowNumber: row.rowNumber,
      values: row.values
    }))
  };
}

async function parseXlsx(content) {
  if (!Buffer.isBuffer(content) || content.length < 4 || content.subarray(0, 2).toString() !== 'PK') {
    throw new Error('The XLSX file signature is invalid.');
  }
  let values;
  try {
    const sheets = await readXlsxFile(content);
    values = sheets[0] && sheets[0].data;
  } catch (error) {
    throw new Error('The XLSX file could not be parsed.');
  }
  if (!values.length) throw new Error('The XLSX worksheet is empty.');
  return {
    headers: values[0].map((value) => String(value).trim()),
    rows: values.slice(1).map((row, index) => ({
      rowNumber: index + 2,
      values: Array.isArray(row) ? row.map((value) => String(value)) : []
    }))
  };
}

async function parseUpload(file) {
  if (!file || !file.originalname || !Buffer.isBuffer(file.buffer)) {
    throw new Error('A CSV or XLSX file is required.');
  }
  if (file.size > MAX_FILE_BYTES) throw new Error('The import file must be 5 MB or smaller.');
  const extension = path.extname(file.originalname).toLowerCase();
  if (!ALLOWED_EXTENSIONS.has(extension)) throw new Error('Only .csv and .xlsx files are supported.');
  return extension === '.csv' ? parseCsv(file.buffer) : parseXlsx(file.buffer);
}

function suggestMapping(headers) {
  const mapping = {};
  IMPORT_FIELDS.forEach((field) => {
    const index = headers.findIndex((header) => HEADER_ALIASES[field].includes(normalizeHeader(header)));
    if (index >= 0) mapping[field] = index;
  });
  return mapping;
}

function resolveMapping(headers, suppliedMapping) {
  const suggested = suggestMapping(headers);
  const mapping = { ...suggested };
  if (suppliedMapping && typeof suppliedMapping === 'object' && !Array.isArray(suppliedMapping)) {
    Object.entries(suppliedMapping).forEach(([field, value]) => {
      if (IMPORT_FIELDS.includes(field) && Number.isInteger(Number(value)) &&
          Number(value) >= 0 && Number(value) < headers.length) {
        mapping[field] = Number(value);
      }
    });
  }
  return mapping;
}

function isEmptyRow(values) {
  return !values.some((value) => String(value || '').trim());
}

function validateMappedRow(record, rowNumber) {
  const errors = [];
  ['title', 'subject', 'keyword', 'difficulty', 'resource_type', 'url'].forEach((field) => {
    if (!record[field]) errors.push(`${field} is required.`);
  });
  Object.entries(MAX_LENGTHS).forEach(([field, max]) => {
    if (record[field].length > max) errors.push(`${field} must be at most ${max} characters.`);
  });
  if (record.difficulty && !ALLOWED_DIFFICULTIES.includes(record.difficulty)) {
    errors.push(`difficulty must be one of: ${ALLOWED_DIFFICULTIES.join(', ')}.`);
  }
  if (record.resource_type && !ALLOWED_RESOURCE_TYPES.includes(record.resource_type)) {
    errors.push(`resource_type must be one of: ${ALLOWED_RESOURCE_TYPES.join(', ')}.`);
  }
  if (record.url) {
    try {
      const parsed = new URL(record.url);
      if (!['http:', 'https:'].includes(parsed.protocol)) errors.push('url must use HTTP or HTTPS.');
    } catch (error) {
      errors.push('url must be a valid HTTP or HTTPS URL.');
    }
  }
  return { rowNumber, errors, valid: errors.length === 0 };
}

function mapRows(parsed, mapping) {
  const report = {
    headers: parsed.headers,
    mapping,
    rows: [],
    candidates: [],
    summary: { total: parsed.rows.length, valid: 0, invalid: 0, duplicates: 0, existingDuplicates: 0, empty: 0 }
  };
  const titles = new Set();
  const urls = new Set();
  parsed.rows.forEach(({ values, rowNumber }) => {
    if (isEmptyRow(values)) {
      report.summary.empty += 1;
      report.rows.push({ rowNumber, status: 'empty' });
      return;
    }
    const record = {};
    IMPORT_FIELDS.forEach((field) => {
      const index = mapping[field];
      record[field] = index === undefined ? '' : String(values[index] || '').trim();
    });
    record.topics = splitList(record.topics);
    record.prerequisites = splitList(record.prerequisites);
    const validation = validateMappedRow(record, rowNumber);
    if (!validation.valid) {
      report.summary.invalid += 1;
      report.rows.push({ rowNumber, status: 'invalid', record, errors: validation.errors });
      return;
    }
    const titleKey = normalizeTitle(record.title);
    const urlKey = normalizeUrl(record.url);
    const duplicateReasons = [];
    if (titles.has(titleKey)) duplicateReasons.push('duplicate title in uploaded file');
    if (urls.has(urlKey)) duplicateReasons.push('duplicate URL in uploaded file');
    titles.add(titleKey);
    urls.add(urlKey);
    const mapped = {
      ...record,
      analysis_status: 'none',
      analysis_confidence: null,
      difficulty_reason: null,
      analysis_timestamp: null
    };
    const row = { rowNumber, status: duplicateReasons.length ? 'duplicate' : 'valid', record: mapped };
    if (duplicateReasons.length) {
      report.summary.duplicates += 1;
      row.errors = duplicateReasons;
    } else {
      report.summary.valid += 1;
      report.candidates.push({ rowNumber, mapped, titleKey, urlKey });
    }
    report.rows.push(row);
  });
  return report;
}

async function applyExistingDuplicates(report, resourceModel) {
  const matches = await resourceModel.findIdentityMatches(
    report.candidates.map((candidate) => candidate.titleKey),
    report.candidates.map((candidate) => candidate.urlKey)
  );
  const titles = new Set(matches.map((row) => normalizeTitle(row.title)));
  const urls = new Set(matches.map((row) => {
    try {
      return normalizeUrl(row.url);
    } catch (error) {
      return '';
    }
  }));
  report.candidates = report.candidates.filter((candidate) => {
    const duplicate = titles.has(candidate.titleKey) || urls.has(candidate.urlKey);
    const row = report.rows.find((item) => item.rowNumber === candidate.rowNumber);
    if (duplicate) {
      report.summary.existingDuplicates += 1;
      report.summary.valid -= 1;
      report.summary.duplicates += 1;
      row.status = 'existing-duplicate';
      row.errors = ['duplicate title or URL already exists in the database'];
    }
    return !duplicate;
  });
  report.summary.insertable = report.candidates.length;
  return report;
}

async function prepareImport(file, suppliedMapping, resourceModel) {
  const parsed = await parseUpload(file);
  if (parsed.rows.length > MAX_ROWS) throw new Error(`The import file may contain at most ${MAX_ROWS} data rows.`);
  const mapping = resolveMapping(parsed.headers, suppliedMapping);
  const report = mapRows(parsed, mapping);
  const missing = ['title', 'subject', 'keyword', 'difficulty', 'resource_type', 'url']
    .filter((field) => mapping[field] === undefined);
  if (missing.length) {
    report.mappingErrors = missing.map((field) => `Map a column to ${field}.`);
    report.summary.invalid += report.summary.valid;
    report.summary.valid = 0;
    report.summary.insertable = 0;
    report.previewRows = report.rows.slice(0, PREVIEW_ROWS);
    return report;
  }
  await applyExistingDuplicates(report, resourceModel);
  report.previewRows = report.rows.slice(0, PREVIEW_ROWS);
  return report;
}

module.exports = {
  MAX_FILE_BYTES,
  MAX_ROWS,
  PREVIEW_ROWS,
  IMPORT_FIELDS,
  ALLOWED_DIFFICULTIES,
  ALLOWED_RESOURCE_TYPES,
  parseCsv,
  parseXlsx,
  parseUpload,
  suggestMapping,
  resolveMapping,
  validateMappedRow,
  mapRows,
  prepareImport,
  normalizeTitle,
  normalizeUrl
};
