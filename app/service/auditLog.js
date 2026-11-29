'use strict';

const Service = require('egg').Service;
const AuditLogRepository = require('../repository/auditLog');

class AuditLogService extends Service {
  get repository() {
    return new AuditLogRepository(this.ctx.app.db);
  }

  async list(query = {}) {
    return this.repository.list({
      actorId: String(query.actorId || '').trim(),
      action: String(query.action || '').trim().slice(0, 100),
      entityType: String(query.entityType || '').trim().slice(0, 100),
      search: String(query.search || '').trim().slice(0, 100),
      page: Number.parseInt(query.page, 10) || 1,
      pageSize: Number.parseInt(query.pageSize, 10) || 50,
    });
  }
}

module.exports = AuditLogService;
