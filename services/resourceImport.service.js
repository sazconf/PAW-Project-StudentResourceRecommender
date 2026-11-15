const path = require('path');
const readXlsxFile = require('read-excel-file/node');
const writeXlsxFile = require('write-excel-file/node');
const {
  validateAnalysisOutput,
  ALLOWED_RESOURCE_TYPES: ANALYSIS_RESOURCE_TYPES
} = require('./resourceAnalysis.service');

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_ROWS = 2000;
const MAX_BACKUP_FILE_BYTES = 15 * 1024 * 1024;
const MAX_BACKUP_ROWS = 10000;
const PREVIEW_ROWS = 100;
const BACKUP_FORMAT_ID = 'ssr-resource-catalogue-backup';
const BACKUP_FORMAT_VERSION = '1.0';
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
const AI_IMPORT_FIELDS = [
  'analysis_status',
  'analysis_description',
  'analysis_subject',
  'analysis_keyword',
  'analysis_difficulty',
  'analysis_resource_type',
  'difficulty_reason',
  'analysis_confidence',
  'analysis_timestamp'
];
const ALL_IMPORT_FIELDS = [...IMPORT_FIELDS, ...AI_IMPORT_FIELDS];
const BACKUP_EXPORT_COLUMNS = [
  'title',
  'subject',
  'keyword',
  'difficulty',
  'resource_type',
  'description',
  'url',
  'topics',
  'prerequisites',
  'analysis_status',
  'analysis_description',
  'analysis_subject',
  'analysis_keyword',
  'analysis_difficulty',
  'analysis_resource_type',
  'difficulty_reason',
  'analysis_confidence',
  'analysis_timestamp'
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
  prerequisites: ['prerequisites', 'prerequisite', 'prior knowledge'],
  analysis_status: ['analysis status', 'analysis_status', 'ai status'],
  analysis_description: ['analysis description', 'analysis_description', 'improved description', 'ai description'],
  analysis_subject: ['analysis subject', 'analysis_subject', 'ai subject'],
  analysis_keyword: ['analysis keyword', 'analysis_keyword', 'analysis keywords', 'ai keyword', 'ai keywords'],
  analysis_difficulty: ['analysis difficulty', 'analysis_difficulty', 'ai difficulty'],
  analysis_resource_type: ['analysis resource type', 'analysis_resource_type', 'ai resource type'],
  difficulty_reason: ['difficulty reason', 'difficulty_reason', 'difficulty explanation', 'ai difficulty reason'],
  analysis_confidence: ['analysis confidence', 'analysis_confidence', 'confidence', 'ai confidence'],
  analysis_timestamp: ['analysis timestamp', 'analysis_timestamp', 'ai timestamp', 'assessed at']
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

function serializeListField(value) {
  const items = Array.isArray(value)
    ? value.map((item) => String(item === null || item === undefined ? '' : item).trim()).filter(Boolean)
    : [];
  return JSON.stringify(items);
}

function parseListField(value) {
  if (Array.isArray(value)) {
    return {
      items: value.map((item) => String(item === null || item === undefined ? '' : item).trim()).filter(Boolean),
      valid: true
    };
  }
  const text = String(value === null || value === undefined ? '' : value).trim();
  if (!text) return { items: [], valid: true };
  if (text.startsWith('[')) {
    try {
      const parsed = JSON.parse(text);
      if (!Array.isArray(parsed) || parsed.some((item) => typeof item !== 'string')) {
        return { items: [], valid: false };
      }
      return {
        items: parsed.map((item) => item.trim()).filter(Boolean),
        valid: true
      };
    } catch (error) {
      return { items: [], valid: false };
    }
  }
  return { items: splitList(text), valid: true };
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

function stringifyXlsxCell(value) {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? '' : value.toISOString();
  return String(value);
}

function parseBackupMetadataSheet(metadataSheet) {
  if (!metadataSheet || !Array.isArray(metadataSheet.data) || metadataSheet.data.length < 2) {
    return null;
  }
  const map = {};
  metadataSheet.data.slice(1).forEach((row) => {
    if (!Array.isArray(row) || row.length < 2) return;
    const key = stringifyXlsxCell(row[0]).trim().toLowerCase();
    const val = stringifyXlsxCell(row[1]).trim();
    if (key) map[key] = val;
  });
  if (!map.format && !map.version) return null;
  if (map.format && map.format !== BACKUP_FORMAT_ID) {
    throw new Error('The XLSX backup format is not recognized.');
  }
  if (!map.version || map.version !== BACKUP_FORMAT_VERSION) {
    throw new Error(`Unsupported SSR backup XLSX version: ${map.version || 'missing'}.`);
  }
  return {
    isBackup: true,
    format: map.format || BACKUP_FORMAT_ID,
    version: map.version,
    exportedAt: map.exported_at || null,
    recordCount: map.record_count !== undefined && map.record_count !== ''
      ? Number.parseInt(map.record_count, 10)
      : null
  };
}

function normalizeExportedAnalysisResourceType(resource) {
  if (
    resource.analysis_resource_type &&
    ANALYSIS_RESOURCE_TYPES.includes(resource.analysis_resource_type)
  ) {
    return resource.analysis_resource_type;
  }
  if (ANALYSIS_RESOURCE_TYPES.includes(resource.resource_type)) {
    return resource.resource_type;
  }
  const map = {
    'Video Tutorial': 'Video',
    'Article / Guide': 'Article',
    'Book / eBook': 'Book',
    'Interactive Lab': 'Other'
  };
  return map[resource.resource_type] || '';
}

function formatIsoTimestamp(value) {
  if (!value) return '';
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toISOString();
}

async function exportResourcesToXlsx(resources = [], options = {}) {
  if (!Array.isArray(resources)) {
    throw new Error('Resources must be an array.');
  }
  if (resources.length > MAX_BACKUP_ROWS) {
    throw new Error(`The backup XLSX file may contain at most ${MAX_BACKUP_ROWS} data rows.`);
  }

  const exportedAt = formatIsoTimestamp(options.exportedAt || new Date()) || new Date().toISOString();
  const headerRow = BACKUP_EXPORT_COLUMNS.map((column) => ({ value: column, type: String }));

  const resourceRows = resources.map((resource) => {
    const isApproved = resource && resource.analysis_status === 'approved';
    const rawConfidence = isApproved ? resource.analysis_confidence : null;
    const numericConfidence =
      isApproved &&
      rawConfidence !== null &&
      rawConfidence !== undefined &&
      rawConfidence !== '' &&
      Number.isFinite(Number(rawConfidence))
        ? Number(rawConfidence)
        : null;

    const recordValues = {
      title: String(resource?.title || ''),
      subject: String(resource?.subject || ''),
      keyword: String(resource?.keyword || ''),
      difficulty: String(resource?.difficulty || ''),
      resource_type: String(resource?.resource_type || ''),
      description: String(resource?.description || ''),
      url: String(resource?.url || ''),
      topics: serializeListField(resource?.topics),
      prerequisites: serializeListField(resource?.prerequisites),
      analysis_status: isApproved ? 'approved' : 'none',
      analysis_description: isApproved ? String(resource?.analysis_description || resource?.description || '') : '',
      analysis_subject: isApproved ? String(resource?.analysis_subject || resource?.subject || '') : '',
      analysis_keyword: isApproved ? String(resource?.analysis_keyword || resource?.keyword || '') : '',
      analysis_difficulty: isApproved ? String(resource?.analysis_difficulty || resource?.difficulty || '') : '',
      analysis_resource_type: isApproved ? normalizeExportedAnalysisResourceType(resource) : '',
      difficulty_reason: isApproved ? String(resource?.difficulty_reason || '') : '',
      analysis_confidence: numericConfidence,
      analysis_timestamp: isApproved ? formatIsoTimestamp(resource?.analysis_timestamp) : ''
    };

    return BACKUP_EXPORT_COLUMNS.map((column) => {
      if (column === 'analysis_confidence') {
        return numericConfidence === null
          ? { value: '', type: String }
          : { value: numericConfidence, type: Number };
      }
      return { value: recordValues[column], type: String };
    });
  });

  const metadataRows = [
    [
      { value: 'key', type: String },
      { value: 'value', type: String }
    ],
    [
      { value: 'format', type: String },
      { value: BACKUP_FORMAT_ID, type: String }
    ],
    [
      { value: 'version', type: String },
      { value: BACKUP_FORMAT_VERSION, type: String }
    ],
    [
      { value: 'exported_at', type: String },
      { value: exportedAt, type: String }
    ],
    [
      { value: 'record_count', type: String },
      { value: String(resources.length), type: String }
    ]
  ];

  const buffer = await writeXlsxFile([
    {
      sheet: 'Resources',
      data: [headerRow, ...resourceRows]
    },
    {
      sheet: 'BackupMetadata',
      data: metadataRows
    }
  ]).toBuffer();

  if (buffer.length > MAX_BACKUP_FILE_BYTES) {
    throw new Error('The backup XLSX file must be 15 MB or smaller.');
  }

  const dateTag = exportedAt.slice(0, 10);
  return {
    buffer,
    filename: `ssr-resource-backup-${dateTag}.xlsx`,
    metadata: {
      format: BACKUP_FORMAT_ID,
      version: BACKUP_FORMAT_VERSION,
      exportedAt,
      recordCount: resources.length
    }
  };
}

async function parseXlsx(content) {
  if (!Buffer.isBuffer(content) || content.length < 4 || content.subarray(0, 2).toString() !== 'PK') {
    throw new Error('The XLSX file signature is invalid.');
  }
  let sheets;
  try {
    sheets = await readXlsxFile(content);
  } catch (error) {
    throw new Error('The XLSX file could not be parsed.');
  }
  if (!Array.isArray(sheets) || sheets.length === 0) {
    throw new Error('The XLSX worksheet is empty.');
  }

  const metadataSheet = sheets.find(
    (s) => String(s.sheet || '').trim().toLowerCase() === 'backupmetadata'
  );
  const backupMetadata = parseBackupMetadataSheet(metadataSheet);

  const resourceSheet =
    sheets.find((s) => String(s.sheet || '').trim().toLowerCase() === 'resources') || sheets[0];
  const values = resourceSheet && resourceSheet.data;
  if (!values || !values.length) throw new Error('The XLSX worksheet is empty.');

  return {
    headers: values[0].map((value) => stringifyXlsxCell(value).trim()),
    rows: values.slice(1).map((row, index) => ({
      rowNumber: index + 2,
      values: Array.isArray(row) ? row.map((value) => stringifyXlsxCell(value)) : []
    })),
    backupMetadata
  };
}

async function parseUpload(file) {
  if (!file || !file.originalname || !Buffer.isBuffer(file.buffer)) {
    throw new Error('A CSV or XLSX file is required.');
  }
  const fileSize = Math.max(Number(file.size) || 0, file.buffer.length);
  const extension = path.extname(file.originalname).toLowerCase();
  if (!ALLOWED_EXTENSIONS.has(extension)) throw new Error('Only .csv and .xlsx files are supported.');
  if (extension === '.csv') {
    if (fileSize > MAX_FILE_BYTES) throw new Error('The import file must be 5 MB or smaller.');
    return parseCsv(file.buffer);
  }
  if (fileSize > MAX_BACKUP_FILE_BYTES) {
    throw new Error('The backup XLSX file must be 15 MB or smaller.');
  }
  const parsed = await parseXlsx(file.buffer);
  const isBackup = Boolean(parsed.backupMetadata && parsed.backupMetadata.isBackup);
  if (!isBackup && fileSize > MAX_FILE_BYTES) {
    throw new Error('The import file must be 5 MB or smaller.');
  }
  return parsed;
}

function suggestMapping(headers) {
  const mapping = {};
  const normalizedHeaders = headers.map((header) => normalizeHeader(header));
  ALL_IMPORT_FIELDS.forEach((field) => {
    const normalizedField = normalizeHeader(field);
    let index = normalizedHeaders.findIndex((header) => header === normalizedField);
    if (index < 0) {
      index = normalizedHeaders.findIndex((header) => HEADER_ALIASES[field].includes(header));
    }
    if (index >= 0) mapping[field] = index;
  });
  return mapping;
}

function resolveMapping(headers, suppliedMapping) {
  const suggested = suggestMapping(headers);
  const mapping = { ...suggested };
  if (suppliedMapping && typeof suppliedMapping === 'object' && !Array.isArray(suppliedMapping)) {
    Object.entries(suppliedMapping).forEach(([field, value]) => {
      if (ALL_IMPORT_FIELDS.includes(field) && Number.isInteger(Number(value)) &&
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

function unassessedAiFields() {
  return {
    analysis_status: 'none',
    analysis_confidence: null,
    difficulty_reason: null,
    analysis_timestamp: null,
    analysis_description: null,
    analysis_subject: null,
    analysis_keyword: null,
    analysis_difficulty: null,
    analysis_resource_type: null
  };
}

function resolveAiMetadataForRow(record, parsedLists) {
  const rawStatus = String(record.analysis_status || '').trim().toLowerCase();
  if (!rawStatus || rawStatus === 'none') {
    return { metadata: unassessedAiFields(), warning: null };
  }

  if (rawStatus !== 'approved') {
    return {
      metadata: unassessedAiFields(),
      warning: `AI metadata status "${record.analysis_status}" is not approved; imported as unassessed.`
    };
  }

  if (!parsedLists.topicsValid || !parsedLists.prerequisitesValid) {
    return {
      metadata: unassessedAiFields(),
      warning: 'AI metadata was not approved: malformed topics or prerequisites list.'
    };
  }

  const parsedKeywords = parseListField(record.analysis_keyword);
  if (!parsedKeywords.valid) {
    return {
      metadata: unassessedAiFields(),
      warning: 'AI metadata was not approved: malformed analysis_keyword list.'
    };
  }

  const rawConfidence = String(record.analysis_confidence ?? '').trim();
  const numericConfidence =
    rawConfidence !== '' && Number.isFinite(Number(rawConfidence)) ? Number(rawConfidence) : NaN;

  const rawTimestamp = String(record.analysis_timestamp || '').trim();
  let parsedTimestamp = null;
  if (rawTimestamp) {
    const parsedDate = new Date(rawTimestamp);
    if (Number.isNaN(parsedDate.getTime())) {
      return {
        metadata: unassessedAiFields(),
        warning: 'AI metadata was not approved: invalid analysis_timestamp.'
      };
    }
    parsedTimestamp = parsedDate.toISOString();
  }

  try {
    const validated = validateAnalysisOutput({
      description: record.analysis_description,
      subject: record.analysis_subject,
      topics: parsedLists.topics,
      keywords: parsedKeywords.items,
      difficulty: record.analysis_difficulty,
      prerequisites: parsedLists.prerequisites,
      resource_type: record.analysis_resource_type,
      difficulty_reason: record.difficulty_reason,
      confidence: numericConfidence
    });

    return {
      metadata: {
        analysis_status: 'approved',
        analysis_confidence: validated.confidence,
        difficulty_reason: validated.difficulty_reason,
        analysis_timestamp: parsedTimestamp,
        analysis_description: validated.description,
        analysis_subject: validated.subject,
        analysis_keyword: validated.keywords.join(', '),
        analysis_difficulty: validated.difficulty,
        analysis_resource_type: validated.resource_type,
        topics: validated.topics,
        prerequisites: validated.prerequisites
      },
      warning: null
    };
  } catch (error) {
    return {
      metadata: unassessedAiFields(),
      warning: `AI metadata was not approved: ${error.message}`
    };
  }
}

function mapRows(parsed, mapping) {
  const report = {
    headers: parsed.headers,
    mapping,
    isBackup: Boolean(parsed.backupMetadata && parsed.backupMetadata.isBackup),
    backupMetadata: parsed.backupMetadata || null,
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
    ALL_IMPORT_FIELDS.forEach((field) => {
      const index = mapping[field];
      record[field] = index === undefined ? '' : String(values[index] ?? '').trim();
    });
    const parsedTopics = parseListField(record.topics);
    const parsedPrerequisites = parseListField(record.prerequisites);
    record.topics = parsedTopics.items;
    record.prerequisites = parsedPrerequisites.items;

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

    const { metadata: aiMetadata, warning: aiWarning } = resolveAiMetadataForRow(record, {
      topics: parsedTopics.items,
      prerequisites: parsedPrerequisites.items,
      topicsValid: parsedTopics.valid,
      prerequisitesValid: parsedPrerequisites.valid
    });

    const mapped = {
      title: record.title,
      subject: record.subject,
      keyword: record.keyword,
      difficulty: record.difficulty,
      resource_type: record.resource_type,
      description: record.description,
      url: record.url,
      topics: aiMetadata.analysis_status === 'approved' ? aiMetadata.topics : parsedTopics.items,
      prerequisites: aiMetadata.analysis_status === 'approved' ? aiMetadata.prerequisites : parsedPrerequisites.items,
      analysis_status: aiMetadata.analysis_status,
      analysis_confidence: aiMetadata.analysis_confidence,
      difficulty_reason: aiMetadata.difficulty_reason,
      analysis_timestamp: aiMetadata.analysis_timestamp,
      analysis_description: aiMetadata.analysis_description,
      analysis_subject: aiMetadata.analysis_subject,
      analysis_keyword: aiMetadata.analysis_keyword,
      analysis_difficulty: aiMetadata.analysis_difficulty,
      analysis_resource_type: aiMetadata.analysis_resource_type
    };
    const row = { rowNumber, status: duplicateReasons.length ? 'duplicate' : 'valid', record: mapped };
    if (aiWarning) {
      row.warnings = [aiWarning];
    }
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
  const rowsByNumber = new Map(report.rows.map((item) => [item.rowNumber, item]));
  report.candidates = report.candidates.filter((candidate) => {
    const duplicate = titles.has(candidate.titleKey) || urls.has(candidate.urlKey);
    const row = rowsByNumber.get(candidate.rowNumber);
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
  const isBackup = Boolean(parsed.backupMetadata && parsed.backupMetadata.isBackup);
  const maxRows = isBackup ? MAX_BACKUP_ROWS : MAX_ROWS;
  if (parsed.rows.length > maxRows) {
    throw new Error(
      isBackup
        ? `The backup XLSX file may contain at most ${MAX_BACKUP_ROWS} data rows.`
        : `The import file may contain at most ${MAX_ROWS} data rows.`
    );
  }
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
  MAX_BACKUP_FILE_BYTES,
  MAX_BACKUP_ROWS,
  PREVIEW_ROWS,
  BACKUP_FORMAT_ID,
  BACKUP_FORMAT_VERSION,
  BACKUP_EXPORT_COLUMNS,
  IMPORT_FIELDS,
  AI_IMPORT_FIELDS,
  ALL_IMPORT_FIELDS,
  ALLOWED_DIFFICULTIES,
  ALLOWED_RESOURCE_TYPES,
  serializeListField,
  parseListField,
  exportResourcesToXlsx,
  parseCsv,
  parseXlsx,
  parseUpload,
  suggestMapping,
  resolveMapping,
  validateMappedRow,
  resolveAiMetadataForRow,
  mapRows,
  prepareImport,
  normalizeTitle,
  normalizeUrl
};
