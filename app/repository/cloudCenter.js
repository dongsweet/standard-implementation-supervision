'use strict';

class CloudCenterRepository {
  constructor(pool) {
    this.pool = pool;
  }

  async listAll() {
    const result = await this.pool.query(`
      SELECT cc.id, cc.code, cc.name, cc.short_name, cc.center_type,
             count(pcc.project_id)::integer AS project_count
      FROM cloud_centers cc
      LEFT JOIN project_cloud_centers pcc ON pcc.cloud_center_id = cc.id
      GROUP BY cc.id
      ORDER BY cc.name, cc.code`);
    return result.rows;
  }

  async create({ code, name, shortName, centerType }) {
    const result = await this.pool.query(`
      WITH next_code AS (
        SELECT 'BRANCH-' || lpad((
          COALESCE(MAX(NULLIF(regexp_replace(code, '[^0-9]', '', 'g'), '')::integer), 0) + 1
        )::text, 4, '0') AS generated_code
        FROM cloud_centers
        WHERE code ~ '^BRANCH-[0-9]+$'
      )
      INSERT INTO cloud_centers (code, name, short_name, center_type)
      SELECT COALESCE(NULLIF($1, ''), next_code.generated_code), $2, $3, $4
      FROM next_code
      RETURNING id, code, name, short_name, center_type`, [
      code, name, shortName || null, centerType || null,
    ]);
    return result.rows[0];
  }

  async update(id, { code, name, shortName, centerType }) {
    const result = await this.pool.query(`
      UPDATE cloud_centers
      SET code = $2, name = $3, short_name = $4, center_type = $5
      WHERE id = $1
      RETURNING id, code, name, short_name, center_type`, [
      id, code, name, shortName || null, centerType || null,
    ]);
    return result.rows[0] || null;
  }
}

module.exports = CloudCenterRepository;
