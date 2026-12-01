'use strict';

const Controller = require('egg').Controller;
const { requireSystemAdmin } = require('../lib/authorization');
const { appendNotice } = require('../lib/redirectNotice');
const { friendlyAiError } = require('../lib/aiProvider');

class SystemSettingController extends Controller {
  async index() {
    requireSystemAdmin(this.ctx);
    await this.ctx.render('settings/index', {
      title: '系统配置',
      ai: await this.ctx.service.systemSetting.getPublicAiSettings(),
      storage: await this.ctx.service.storage.getPublicSettings(),
      csrf: this.ctx.csrf,
    });
  }

  async saveAi() {
    requireSystemAdmin(this.ctx);
    await this.ctx.service.systemSetting.saveAiSettings(this.ctx.request.body || {}, this.ctx.session.userId);
    this.ctx.redirect(appendNotice('/settings', 'AI服务配置已保存'));
  }

  async saveStorage() {
    requireSystemAdmin(this.ctx);
    await this.ctx.service.storage.saveSettings(this.ctx.request.body || {}, this.ctx.session.userId);
    this.ctx.redirect(appendNotice('/settings', '对象存储配置已保存'));
  }

  async testStorage() {
    requireSystemAdmin(this.ctx);
    const payload = this.ctx.request.body || {};
    try {
      this.ctx.body = { data: await this.ctx.service.storage.testConnection(payload) };
    } catch (error) {
      this.ctx.status = error.status || 400;
      this.ctx.body = { error: 'STORAGE_CONNECTION_FAILED', message: error.message };
    }
  }

  async testAi() {
    requireSystemAdmin(this.ctx);
    const payload = this.ctx.request.body || {};
    try {
      const result = await this.ctx.service.systemSetting.testAiConnection(payload);
      this.ctx.body = { data: result };
    } catch (error) {
      if (error.status) throw error;
      const friendly = friendlyAiError(error, error.baseUrl || payload.baseUrl);
      this.ctx.status = friendly.statusCode;
      this.ctx.body = { error: friendly.code, message: friendly.message };
      this.ctx.logger.warn('AI connection test failed: %s (%s)', friendly.code, error.message);
    }
  }
}

module.exports = SystemSettingController;
