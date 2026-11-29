'use strict';

class AuditLogRepository {
  constructor(pool) {
    this.pool = pool;
  }

  async list({ actorId = '', action = '', entityType = '', search = '', page = 1, pageSize = 50 } = {}) {
    const values = [];
    const conditions = [];
    if (actorId) { values.push(actorId); conditions.push(`l.actor_user_id = $${values.length}`); }
    if (action) { values.push(action); conditions.push(`l.action ILIKE $${values.length}`); }
    if (entityType) { values.push(entityType); conditions.push(`l.entity_type = $${values.length}`); }
    if (search) {
      values.push(`%${search}%`);
      conditions.push(`(COALESCE(u.username, '') ILIKE $${values.length}
        OR COALESCE(u.display_name, '') ILIKE $${values.length}
        OR l.action ILIKE $${values.length}
        OR l.entity_type ILIKE $${values.length}
        OR l.metadata::text ILIKE $${values.length})`);
    }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const count = await this.pool.query(`
      SELECT count(*)::integer AS total
      FROM audit_logs l LEFT JOIN users u ON u.id = l.actor_user_id ${where}`, values);
    const total = Number(count.rows[0]?.total || 0);
    const normalizedPageSize = [ 25, 50, 100 ].includes(Number(pageSize)) ? Number(pageSize) : 50;
    const pageCount = Math.max(1, Math.ceil(total / normalizedPageSize));
    const currentPage = Math.min(Math.max(Number(page) || 1, 1), pageCount);
    values.push(normalizedPageSize, (currentPage - 1) * normalizedPageSize);
    const result = await this.pool.query(`
      SELECT l.id, l.action, l.entity_type, l.entity_id, l.metadata, l.created_at,
             u.username, u.display_name
      FROM audit_logs l LEFT JOIN users u ON u.id = l.actor_user_id
      ${where}
      ORDER BY l.created_at DESC, l.id DESC
      LIMIT $${values.length - 1} OFFSET $${values.length}`, values);
    return { rows: result.rows, total, page: currentPage, pageSize: normalizedPageSize, pageCount };
  }
}

module.exports = AuditLogRepository;
