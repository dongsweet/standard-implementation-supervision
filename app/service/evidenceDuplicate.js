'use strict';

const Service = require('egg').Service;
const Repository = require('../repository/evidenceDuplicate');
const { groupDuplicateFiles } = require('../lib/evidenceDuplicate');

class EvidenceDuplicateService extends Service {
  get repository() { return new Repository(this.ctx.app.db); }

  async list(projectId) {
    const rows = await this.repository.listFiles(projectId);
    return groupDuplicateFiles(rows);
  }
}

module.exports = EvidenceDuplicateService;
