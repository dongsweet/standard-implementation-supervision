'use strict';

const Controller = require('egg').Controller;
const { requireGlobalRead, requireGlobalWrite } = require('../lib/authorization');
const { BRANCH_TYPES, branchTypeLabel } = require('../lib/branchTypes');
const { appendNotice } = require('../lib/redirectNotice');

class CloudCenterController extends Controller {
  async index() {
    requireGlobalRead(this.ctx);
    await this.ctx.render('cloud-centers/index', {
      title: '分支机构管理',
      cloudCenters: await this.ctx.service.cloudCenter.listAll(),
      branchTypes: BRANCH_TYPES,
      branchTypeLabel,
      csrf: this.ctx.csrf,
    });
  }

  async create() {
    requireGlobalWrite(this.ctx);
    await this.ctx.service.cloudCenter.create(this.ctx.request.body || {});
    this.ctx.redirect(appendNotice('/cloud-centers', '分支机构已创建'));
  }

  async update() {
    requireGlobalWrite(this.ctx);
    await this.ctx.service.cloudCenter.update(this.ctx.params.cloudCenterId, this.ctx.request.body || {});
    this.ctx.redirect(appendNotice('/cloud-centers', '分支机构已更新'));
  }
}

module.exports = CloudCenterController;
