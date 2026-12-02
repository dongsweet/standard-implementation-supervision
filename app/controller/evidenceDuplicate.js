'use strict';

const Controller = require('egg').Controller;
const { requireProject } = require('../lib/authorization');

class EvidenceDuplicateController extends Controller {
  async index() {
    const project = this.ctx.state.currentProject;
    if (!project) {
      await this.ctx.render('projects/overview-empty', { title: '证据重复治理', csrf: this.ctx.csrf });
      return;
    }
    requireProject(this.ctx, project.id);
    await this.ctx.render('evidence/duplicates', {
      title: `证据重复治理 · ${project.name}`,
      project,
      groups: await this.ctx.service.evidenceDuplicate.list(project.id),
      csrf: this.ctx.csrf,
    });
  }
}

module.exports = EvidenceDuplicateController;
