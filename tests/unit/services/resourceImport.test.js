const {
  MAX_FILE_BYTES,
  MAX_ROWS,
  MAX_BACKUP_FILE_BYTES,
  parseCsv,
  suggestMapping,
  validateMappedRow,
  resolveAiMetadataForRow,
  exportResourcesToXlsx,
  prepareImport
} = require('../../../services/resourceImport.service');
const { cloneResources } = require('../../fixtures/resources.fixture');

describe('services/resourceImport.service', () => {
  it('parses quoted CSV fields, escaped quotes, and multiline values while rejecting malformed CSV', () => {
    const csv =
      'title,subject,keyword,difficulty,resource_type,description,url\r\n' +
      '"Intro, SQL",Computer Science,"sql, joins",Beginner,Course,"Line 1\n""Line 2""",https://example.edu/sql\r\n';
    const parsed = parseCsv(Buffer.from(csv, 'utf8'));
    expect(parsed.headers).toEqual([
      'title',
      'subject',
      'keyword',
      'difficulty',
      'resource_type',
      'description',
      'url'
    ]);
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0].values[0]).toBe('Intro, SQL');
    expect(parsed.rows[0].values[5]).toBe('Line 1\n"Line 2"');

    expect(() => parseCsv(Buffer.from('', 'utf8'))).toThrow('empty');
    expect(() => parseCsv(Buffer.from('"unterminated', 'utf8'))).toThrow('Unterminated');
    expect(() => parseCsv(Buffer.from('bad"quote,b', 'utf8'))).toThrow('Malformed quote');
  });

  it('suggests column mappings and validates mapped row fields & protocols', () => {
    const mapping = suggestMapping(['Resource Title', 'Category', 'Tags', 'Level', 'Type', 'Link']);
    expect(mapping).toMatchObject({
      title: 0,
      subject: 1,
      keyword: 2,
      difficulty: 3,
      resource_type: 4,
      url: 5
    });

    const invalid = validateMappedRow({
      title: '',
      subject: 'Math',
      keyword: 'algebra',
      difficulty: 'Master',
      resource_type: 'Podcast',
      url: 'ftp://example.edu'
    });
    expect(invalid.valid).toBe(false);
    expect(invalid.errors.length).toBeGreaterThanOrEqual(4);
  });

  it('restores valid approved AI metadata and resets invalid/unapproved metadata to none', () => {
    const unapproved = resolveAiMetadataForRow(
      { analysis_status: 'pending' },
      { topics: ['SQL'], prerequisites: [], topicsValid: true, prerequisitesValid: true }
    );
    expect(unapproved.metadata.analysis_status).toBe('none');
    expect(unapproved.warning).toContain('not approved');

    const badDate = resolveAiMetadataForRow(
      {
        analysis_status: 'approved',
        analysis_timestamp: 'not-a-date',
        analysis_keyword: 'sql',
        analysis_description: 'desc',
        analysis_subject: 'CS',
        analysis_difficulty: 'Beginner',
        analysis_resource_type: 'Course',
        difficulty_reason: 'reason',
        analysis_confidence: '0.8'
      },
      { topics: ['SQL'], prerequisites: [], topicsValid: true, prerequisitesValid: true }
    );
    expect(badDate.metadata.analysis_status).toBe('none');
    expect(badDate.warning).toContain('analysis_timestamp');
  });

  it('exports SSR backup XLSX and detects duplicates & restores approved AI metadata on prepareImport', async () => {
    const fixtures = cloneResources();
    const { buffer, filename } = await exportResourcesToXlsx(fixtures);
    expect(filename).toMatch(/^ssr-resource-backup-.*\.xlsx$/);
    expect(buffer.length).toBeLessThanOrEqual(MAX_BACKUP_FILE_BYTES);

    const mockModelEmpty = { findIdentityMatches: vi.fn().mockResolvedValue([]) };
    const cleanReport = await prepareImport(
      {
        originalname: filename,
        size: buffer.length,
        buffer
      },
      undefined,
      mockModelEmpty
    );

    expect(cleanReport.isBackup).toBe(true);
    expect(cleanReport.summary.insertable).toBe(5);
    expect(cleanReport.candidates[0].mapped.analysis_status).toBe('approved');
    expect(cleanReport.candidates[4].mapped.analysis_status).toBe('none');

    // Duplicate detection against existing database records
    const mockModelDup = {
      findIdentityMatches: vi.fn().mockResolvedValue([
        { id: 1, title: '  algebra   foundations lab ', url: 'https://example.edu/ssr/algebra-foundations/' }
      ])
    };
    const dupReport = await prepareImport(
      { originalname: filename, size: buffer.length, buffer },
      undefined,
      mockModelDup
    );
    expect(dupReport.summary.existingDuplicates).toBe(1);
    expect(dupReport.summary.insertable).toBe(4);
  });

  it('enforces ordinary CSV 5 MB / 2,000-row upload limits and missing mapping errors', async () => {
    await expect(
      prepareImport(
        { originalname: 'big.csv', size: MAX_FILE_BYTES + 1, buffer: Buffer.from('a\n1') },
        undefined,
        { findIdentityMatches: vi.fn() }
      )
    ).rejects.toThrow('5 MB');

    const header = 'title,subject,keyword,difficulty,resource_type,url\n';
    const manyRows = Array.from(
      { length: MAX_ROWS + 1 },
      (_, i) => `R${i},CS,sql,Beginner,Course,https://example.edu/${i}`
    ).join('\n');

    await expect(
      prepareImport(
        { originalname: 'many.csv', size: Buffer.byteLength(header + manyRows), buffer: Buffer.from(header + manyRows) },
        undefined,
        { findIdentityMatches: vi.fn() }
      )
    ).rejects.toThrow('2000 data rows');
  });
});
