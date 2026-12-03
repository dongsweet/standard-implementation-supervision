'use strict';

const Controller = require('egg').Controller;
const { requireProject } = require('../lib/authorization');

class EvidencePackageController extends Controller {
  async index() {
    const project = this.ctx.state.currentProject;
    if (!project) {
      await this.ctx.render('projects/overview-empty', { title: '证据目录', csrf: this.ctx.csrf });
      return;
    }
    requireProject(this.ctx, project.id);
    this.ctx.redirect('/evidence');
  }

  async show() {
    const project = this.ctx.state.currentProject;
    if (!project) this.ctx.throw(400, '请先选择项目');
    requireProject(this.ctx, project.id);
    const category = await this.ctx.service.evidencePackage.categoryForPackage(
      project.id,
      this.ctx.params.packageId,
    );
    if (!category) {
      this.ctx.redirect('/evidence');
      return;
    }
    this.ctx.redirect(`/evidence?categoryId=${encodeURIComponent(category.id)}`);
  }

  async download() {
    const project = this.ctx.state.currentProject;
    if (!project) this.ctx.throw(400, '请先选择项目');
    requireProject(this.ctx, project.id);
    const result = await this.ctx.service.evidencePackage.download(
      project.id,
      this.ctx.params.packageId,
    );
    const filename = `${result.version.name}.zip`
      .replace(/[\\/:*?"<>|]/g, '_');
    const ascii = filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
    this.ctx.set('Content-Type', 'application/zip');
    if (result.version.archive_size_bytes) {
      this.ctx.set('Content-Length', String(result.version.archive_size_bytes));
    }
    this.ctx.set('X-Content-Type-Options', 'nosniff');
    this.ctx.set(
      'Content-Disposition',
      `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
    );
    this.ctx.body = result.stream;
  }
}

module.exports = EvidencePackageController;
