'use strict';

const Service = require('egg').Service;
const CloudCenterRepository = require('../repository/cloudCenter');
const { normalizeBranchType } = require('../lib/branchTypes');

class CloudCenterService extends Service {
  get repository() {
    return new CloudCenterRepository(this.ctx.app.db);
  }

  async listAll() {
    return this.repository.listAll();
  }

  normalize(payload, { allowGeneratedCode = true } = {}) {
    const code = String(payload.code || '').trim();
    const name = String(payload.name || '').trim();
    const shortName = String(payload.shortName || '').trim();
    const centerType = normalizeBranchType(payload.centerType);
    if (!name) this.ctx.throw(400, '分支机构名称不能为空');
    if (!allowGeneratedCode && !code) this.ctx.throw(400, '分支机构编码不能为空');
    if (code.length > 100) this.ctx.throw(400, '分支机构编码不能超过 100 个字符');
    if (name.length > 200) this.ctx.throw(400, '分支机构名称不能超过 200 个字符');
    if (shortName.length > 50) this.ctx.throw(400, '分支机构简称不能超过 50 个字符');
    return { code, name, shortName, centerType };
  }

  async create(payload) {
    const values = this.normalize(payload);
    try {
      return await this.repository.create(values);
    } catch (error) {
      if (error.code === '23505') this.ctx.throw(409, '分支机构编码已存在');
      throw error;
    }
  }

  async update(id, payload) {
    try {
      const result = await this.repository.update(id, this.normalize(payload, { allowGeneratedCode: false }));
      if (!result) this.ctx.throw(404, '分支机构不存在');
      return result;
    } catch (error) {
      if (error.code === '23505') this.ctx.throw(409, '分支机构编码已存在');
      throw error;
    }
  }
}

module.exports = CloudCenterService;
