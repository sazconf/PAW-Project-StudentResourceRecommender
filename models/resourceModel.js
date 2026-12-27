const { query } = require('../config/db');

/**
 * Resource Model
 * Handles all database operations for the `resources` table.
 * All queries are parameterized to prevent SQL injection.
 */
class ResourceModel {
  /**
   * Retrieve all resources with optional filtering and sorting.
   * @param {Object} [filters]
   * @param {string} [filters.subject]
   * @param {string} [filters.keyword]
   * @param {string} [filters.difficulty]
   * @param {string} [filters.sort]
   * @returns {Promise<Array>}
   */
  static async findAll(filters = {}) {
    const conditions = [];
    const values = [];
    let paramIndex = 1;

    if (filters.subject && filters.subject.trim()) {
      conditions.push(`LOWER(subject) = LOWER($${paramIndex++})`);
      values.push(filters.subject.trim());
    }

    if (filters.difficulty && filters.difficulty.trim()) {
      conditions.push(`LOWER(difficulty) = LOWER($${paramIndex++})`);
      values.push(filters.difficulty.trim());
    }

    if (filters.keyword && filters.keyword.trim()) {
      const searchTerm = `%${filters.keyword.trim()}%`;
      conditions.push(
        `(title ILIKE $${paramIndex} OR description ILIKE $${paramIndex} OR keyword ILIKE $${paramIndex} OR subject ILIKE $${paramIndex})`
      );
      values.push(searchTerm);
      paramIndex++;
    }

    let sql = 'SELECT * FROM resources';
    if (conditions.length > 0) {
      sql += ' WHERE ' + conditions.join(' AND ');
    }

    // Sorting
    switch (filters.sort) {
      case 'title':
        sql += ' ORDER BY title ASC';
        break;
      case 'difficulty':
        // Custom pedagogical order: Beginner -> Intermediate -> Advanced
        sql += ` ORDER BY CASE 
          WHEN difficulty ILIKE 'beginner' THEN 1 
          WHEN difficulty ILIKE 'intermediate' THEN 2 
          WHEN difficulty ILIKE 'advanced' THEN 3 
          ELSE 4 END ASC, title ASC`;
        break;
      case 'newest':
        sql += ' ORDER BY created_at DESC, id DESC';
        break;
      default:
        sql += ' ORDER BY id ASC';
        break;
    }

    const result = await query(sql, values);
    return result.rows;
  }

  /**
   * Build a parameterized PostgreSQL WHERE clause for catalogue queries.
   * Reused by both `findPage()` and `findIds()` to prevent duplicated filter logic.
   *
   * @param {Object} [filters={}] - Catalogue filter criteria.
   * @param {string} [filters.search] - Free-text search matched across title, subject, and keyword.
   * @param {string} [filters.subject] - Case-insensitive exact subject match.
   * @param {string} [filters.difficulty] - Case-insensitive exact difficulty match.
   * @param {string} [filters.resourceType] - Exact resource type match.
   * @param {string} [filters.analysisStatus] - Exact analysis status (`none` or `approved`).
   * @returns {{ where: string, values: Array<*>, nextParamIndex: number }} Parameterized SQL fragment and bound values.
   */
  static buildCatalogueFilterClause(filters = {}) {
    const conditions = [];
    const values = [];
    let paramIndex = 1;
    const search = typeof filters.search === 'string' ? filters.search.trim() : '';

    if (search) {
      conditions.push(
        `(title ILIKE $${paramIndex} OR subject ILIKE $${paramIndex} OR keyword ILIKE $${paramIndex})`
      );
      values.push(`%${search}%`);
      paramIndex += 1;
    }
    if (filters.subject) {
      conditions.push(`LOWER(subject) = LOWER($${paramIndex++})`);
      values.push(filters.subject.trim());
    }
    if (filters.difficulty) {
      conditions.push(`LOWER(difficulty) = LOWER($${paramIndex++})`);
      values.push(filters.difficulty.trim());
    }
    if (filters.resourceType) {
      conditions.push(`resource_type = $${paramIndex++}`);
      values.push(filters.resourceType.trim());
    }
    if (filters.analysisStatus) {
      conditions.push(`analysis_status = $${paramIndex++}`);
      values.push(filters.analysisStatus.trim());
    }

    return {
      where: conditions.length ? ` WHERE ${conditions.join(' AND ')}` : '',
      values,
      nextParamIndex: paramIndex
    };
  }

  /**
   * Retrieve one paginated resource catalogue page.
   * @param {Object} [filters={}] - Catalogue filter, sort, and pagination parameters.
   * @returns {Promise<{rows: Array<Object>, total: number}>} Matching page rows and total count.
   */
  static async findPage(filters = {}) {
    const { where, values, nextParamIndex: paramIndex } = this.buildCatalogueFilterClause(filters);
    const countResult = await query(`SELECT COUNT(*) AS total FROM resources${where}`, values);

    const sortColumns = {
      title: 'title ASC, id ASC',
      difficulty: `CASE
        WHEN difficulty ILIKE 'beginner' THEN 1
        WHEN difficulty ILIKE 'intermediate' THEN 2
        WHEN difficulty ILIKE 'advanced' THEN 3
        ELSE 4 END ASC, title ASC, id ASC`,
      newest: 'created_at DESC, id DESC',
      status: 'analysis_status ASC, title ASC, id ASC'
    };
    const orderBy = sortColumns[filters.sort] || 'id ASC';
    const limit = Math.min(Math.max(Number.parseInt(filters.limit, 10) || 10, 1), 100);
    const page = Math.max(Number.parseInt(filters.page, 10) || 1, 1);
    const offset = (page - 1) * limit;
    values.push(limit, offset);

    const result = await query(
      `SELECT * FROM resources${where} ORDER BY ${orderBy} LIMIT $${paramIndex} OFFSET $${paramIndex + 1}`,
      values
    );
    return {
      rows: result.rows,
      total: Number.parseInt(countResult.rows[0].total, 10)
    };
  }

  /**
   * Return database-derived catalogue assessment counts.
   * Queue state is exposed separately by AssessmentJobModel.
   */
  static async getStats() {
    const result = await query(`
      SELECT
        COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE analysis_status = 'approved')::int AS assessed,
        COUNT(*) FILTER (WHERE analysis_status = 'none')::int AS unassessed
      FROM resources
    `);
    return {
      total: result.rows[0].total,
      assessed: result.rows[0].assessed,
      unassessed: result.rows[0].unassessed,
      failed: null,
      processing: null,
      jobTrackingAvailable: false
    };
  }

  /**
   * Return resource IDs eligible for an administrator assessment action.
   * @param {'all'|'unassessed'} mode
   * @returns {Promise<number[]>}
   */
  static async findAssessmentIds(mode) {
    const where = mode === 'unassessed' ? "WHERE analysis_status <> 'approved'" : '';
    const result = await query(`SELECT id FROM resources ${where} ORDER BY id ASC`);
    return result.rows.map((row) => row.id);
  }

  static async findExistingIds(ids = []) {
    if (!ids.length) return [];
    const result = await query(
      'SELECT id FROM resources WHERE id = ANY($1::int[])',
      [ids]
    );
    return result.rows.map((row) => row.id);
  }

  /**
   * Find existing resources by normalized import identity fields.
   * @param {string[]} titles
   * @param {string[]} urls
   * @returns {Promise<Array>}
   */
  static async findIdentityMatches(titles = [], urls = []) {
    const result = await query(
      `SELECT id, title, url
       FROM resources
       WHERE REGEXP_REPLACE(LOWER(TRIM(title)), '\\s+', ' ', 'g') = ANY($1::text[])
          OR REGEXP_REPLACE(SPLIT_PART(LOWER(TRIM(url)), '#', 1), '/$', '') = ANY($2::text[])`,
      [titles, urls]
    );
    return result.rows;
  }

  /**
   * Resolve IDs matching the catalogue filters without returning full resources.
   * @param {Object} filters
   * @returns {Promise<number[]>}
   */
  static async findIds(filters = {}) {
    const { where, values } = this.buildCatalogueFilterClause(filters);
    const result = await query(`SELECT id FROM resources${where}`, values);
    return result.rows.map((row) => row.id);
  }

  /**
   * Find a single resource by its primary key ID.
   * @param {number|string} id
   * @returns {Promise<Object|null>}
   */
  static async findById(id) {
    const sql = 'SELECT * FROM resources WHERE id = $1';
    const result = await query(sql, [id]);
    return result.rows[0] || null;
  }

  /**
   * Insert a new resource record.
   * @param {Object} resourceData
   * @returns {Promise<Object>} The created resource row.
   */
  static async create({
    title,
    subject,
    keyword,
    difficulty,
    resource_type,
    description = '',
    url,
    analysisMetadata = null
  }) {
    const sql = `
      INSERT INTO resources (
        title, subject, keyword, difficulty, resource_type, description, url,
        topics, prerequisites, difficulty_reason, analysis_confidence,
        analysis_status, analysis_timestamp
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::varchar,
        CASE WHEN $12::varchar = 'approved' THEN CURRENT_TIMESTAMP ELSE NULL END)
      RETURNING *
    `;
    const values = [
      title.trim(),
      subject.trim(),
      keyword.trim(),
      difficulty.trim(),
      resource_type.trim(),
      (description || '').trim(),
      url.trim(),
      analysisMetadata ? analysisMetadata.topics : [],
      analysisMetadata ? analysisMetadata.prerequisites : [],
      analysisMetadata ? analysisMetadata.difficulty_reason : null,
      analysisMetadata ? analysisMetadata.confidence : null,
      analysisMetadata ? 'approved' : 'none'
    ];

    const result = await query(sql, values);
    return result.rows[0];
  }

  /**
   * Update an existing resource.
   * @param {number|string} id
   * @param {Object} resourceData
   * @returns {Promise<Object|null>} The updated resource row or null if not found.
   */
  static async update(
    id,
    {
      title,
      subject,
      keyword,
      difficulty,
      resource_type,
      description = '',
      url,
      analysisMetadata = null
    }
  ) {
    const sql = `
      UPDATE resources
      SET title = $1,
          subject = $2,
          keyword = $3,
          difficulty = $4,
          resource_type = $5,
          description = $6,
          url = $7,
          topics = COALESCE($8, topics),
          prerequisites = COALESCE($9, prerequisites),
          difficulty_reason = COALESCE($10, difficulty_reason),
          analysis_confidence = COALESCE($11, analysis_confidence),
          analysis_status = COALESCE($12::varchar, analysis_status),
          assessment_version = assessment_version + 1,
          analysis_timestamp = CASE
            WHEN $12::varchar = 'approved' THEN CURRENT_TIMESTAMP
            ELSE analysis_timestamp
          END
      WHERE id = $13
      RETURNING *
    `;
    const values = [
      title.trim(),
      subject.trim(),
      keyword.trim(),
      difficulty.trim(),
      resource_type.trim(),
      (description || '').trim(),
      url.trim(),
      analysisMetadata ? analysisMetadata.topics : null,
      analysisMetadata ? analysisMetadata.prerequisites : null,
      analysisMetadata ? analysisMetadata.difficulty_reason : null,
      analysisMetadata ? analysisMetadata.confidence : null,
      analysisMetadata ? 'approved' : null,
      id
    ];

    const result = await query(sql, values);
    return result.rows[0] || null;
  }

  /**
   * Delete a resource by ID.
   * @param {number|string} id
   * @returns {Promise<Object|null>} The deleted resource row or null if not found.
   */
  static async delete(id) {
    const sql = 'DELETE FROM resources WHERE id = $1 RETURNING *';
    const result = await query(sql, [id]);
    return result.rows[0] || null;
  }

  /**
   * Delete only the supplied resource IDs using an existing transaction.
   * @param {Object} client
   * @param {number[]} ids
   * @returns {Promise<Array>}
   */
  static async deleteMany(client, ids) {
    if (!Array.isArray(ids) || ids.length === 0) return [];
    const result = await client.query(
      'DELETE FROM resources WHERE id = ANY($1::int[]) RETURNING id',
      [ids]
    );
    return result.rows;
  }

  /**
   * Insert validated import rows using an existing transaction.
   * @param {Object} client
   * @param {Array} rows
   * @returns {Promise<number>}
   */
  static async insertImportRows(client, rows) {
    let inserted = 0;
    for (const resource of rows) {
      const isApproved = resource.analysis_status === 'approved';
      await client.query(
        `INSERT INTO resources (
          title, subject, keyword, difficulty, resource_type, description, url,
          topics, prerequisites, difficulty_reason, analysis_confidence,
          analysis_status, analysis_timestamp,
          analysis_description, analysis_subject, analysis_keyword,
          analysis_difficulty, analysis_resource_type
        ) VALUES (
          $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::varchar,
          CASE
            WHEN $12::varchar = 'approved' THEN COALESCE($13::timestamp, CURRENT_TIMESTAMP)
            ELSE NULL
          END,
          $14, $15, $16, $17, $18
        )`,
        [
          resource.title,
          resource.subject,
          resource.keyword,
          resource.difficulty,
          resource.resource_type,
          resource.description || '',
          resource.url,
          resource.topics || [],
          resource.prerequisites || [],
          isApproved ? resource.difficulty_reason : null,
          isApproved ? resource.analysis_confidence : null,
          isApproved ? 'approved' : 'none',
          isApproved && resource.analysis_timestamp ? resource.analysis_timestamp : null,
          isApproved ? resource.analysis_description : null,
          isApproved ? resource.analysis_subject : null,
          isApproved ? resource.analysis_keyword : null,
          isApproved ? resource.analysis_difficulty : null,
          isApproved ? resource.analysis_resource_type : null
        ]
      );
      inserted += 1;
    }
    return inserted;
  }

  /**
   * Persist only validated AI metadata for the claimed job's resource version.
   * @param {Object} client
   * @param {number} resourceId
   * @param {number} resourceVersion
   * @param {Object} metadata
   * @returns {Promise<boolean>}
   */
  static async updateAnalysisMetadata(client, resourceId, resourceVersion, metadata) {
    const result = await client.query(
      `UPDATE resources
       SET analysis_description = $1,
           analysis_subject = $2,
           analysis_keyword = $3,
           analysis_difficulty = $4,
           analysis_resource_type = $5,
           topics = $6,
           prerequisites = $7,
           difficulty_reason = $8,
           analysis_confidence = $9,
           analysis_status = 'approved',
           analysis_timestamp = CURRENT_TIMESTAMP
       WHERE id = $10
         AND assessment_version = $11`,
      [
        metadata.description,
        metadata.subject,
        metadata.keywords.join(', '),
        metadata.difficulty,
        metadata.resource_type,
        metadata.topics,
        metadata.prerequisites,
        metadata.difficulty_reason,
        metadata.confidence,
        resourceId,
        resourceVersion
      ]
    );
    return result.rowCount === 1;
  }

  /**
   * Count total resources.
   * @returns {Promise<number>}
   */
  static async count() {
    const sql = 'SELECT COUNT(*) AS total FROM resources';
    const result = await query(sql);
    return parseInt(result.rows[0].total, 10);
  }
}

module.exports = ResourceModel;
