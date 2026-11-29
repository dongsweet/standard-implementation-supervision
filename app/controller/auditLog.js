'use strict';

const Controller = require('egg').Controller;
const { requireAuditRead } = require('../lib/authorization');

class AuditLogController extends Controller {
  async index() {
    requireAuditRead(this.ctx);
    const data = await this.ctx.service.auditLog.list(this.ctx.query);
    await this.ctx.render('audit-logs/index', {
      title: '审计日志',
      ...data,
      filters: {
        actorId: String(this.ctx.query.actorId || '').trim(),
        action: String(this.ctx.query.action || '').trim(),
        entityType: String(this.ctx.query.entityType || '').trim(),
        search: String(this.ctx.query.search || '').trim(),
      },
      csrf: this.ctx.csrf,
    });
  }
}

module.exports = AuditLogController;
