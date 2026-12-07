'use strict';

const Controller = require('egg').Controller;
const { appendNotice } = require('../lib/redirectNotice');

function returnTo(value) {
  const target = String(value || '');
  return target.startsWith('/') && !target.startsWith('//') ? target : '/chapter-answers';
}

class AnswerEvidenceDescriptorController extends Controller {
  async suggestions() {
    const project = this.ctx.state.currentProject;
    if (!project) this.ctx.throw(400, '请先选择项目');
    this.ctx.body = {
      data: await this.ctx.service.answerEvidenceDescriptors.suggestions(
        project.id,
        this.ctx.params.descriptorId,
      ),
    };
  }

  async chapter() {
    const project = this.ctx.state.currentProject;
    if (!project) this.ctx.throw(400, '请先选择项目');
    const chapterCode = String(this.ctx.query.chapterCode || '').trim();
    if (!chapterCode) this.ctx.throw(400, '缺少章节编号');
    this.ctx.body = { data: await this.ctx.service.answerEvidenceDescriptors.chapter(
      project.id, this.ctx.params.standardVersionId, chapterCode,
    ) };
  }

  async link() {
    const project = this.ctx.state.currentProject;
    if (!project) this.ctx.throw(400, '请先选择项目');
    const evidenceId = String(this.ctx.request.body?.evidenceId || '');
    if (!evidenceId) this.ctx.throw(400, '请选择证据文件');
    await this.ctx.service.answerEvidenceDescriptors.link(
      project.id,
      this.ctx.params.descriptorId,
      evidenceId,
      this.ctx.session.userId,
    );
    this.ctx.redirect(appendNotice(returnTo(this.ctx.request.body?.returnTo), '证据已关联'));
  }

  async unlink() {
    const project = this.ctx.state.currentProject;
    if (!project) this.ctx.throw(400, '请先选择项目');
    await this.ctx.service.answerEvidenceDescriptors.unlink(
      project.id,
      this.ctx.params.descriptorId,
    );
    this.ctx.redirect(appendNotice(returnTo(this.ctx.request.body?.returnTo), '证据关联已解除'));
  }
}

module.exports = AnswerEvidenceDescriptorController;
