'use strict';

const Controller = require('egg').Controller;
const { requireProject } = require('../lib/authorization');

class EvidencePackageController extends Controller {
  async index() {
    const project = this.ctx.state.currentProject;
    if (!project) {
      await this.ctx.render('projects/overview-empty', { title: '证据事项', csrf: this.ctx.csrf });
      return;
    }
    requireProject(this.ctx, project.id);
    await this.ctx.render('evidence/packages', {
      title: `证据事项 · ${project.name}`,
      project,
      packages: await this.ctx.service.evidencePackage.list(project.id),
      csrf: this.ctx.csrf,
    });
  }

  async show() {
    const project = this.ctx.state.currentProject;
    if (!project) this.ctx.throw(400, '请先选择项目');
    requireProject(this.ctx, project.id);
    const detail = await this.ctx.service.evidencePackage.detail(
      project.id,
      this.ctx.params.packageId,
    );
    if (!detail) this.ctx.throw(404, '证据包不存在');
    await this.ctx.render('evidence/package-detail', {
      title: `${detail.package.subject_name} · ${detail.package.branch_name}`,
      project,
      ...detail,
      csrf: this.ctx.csrf,
    });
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
