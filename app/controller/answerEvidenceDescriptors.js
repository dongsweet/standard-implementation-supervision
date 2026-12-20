'use strict';

const Controller = require('egg').Controller;
const { appendNotice } = require('../lib/redirectNotice');
const { canWriteProject, requireProject } = require('../lib/authorization');

function returnTo(value) {
  const target = String(value || '');
  return target.startsWith('/') && !target.startsWith('//') ? target : '/chapter-answers';
}

function wantsJson(ctx) {
  return String(ctx.get('accept') || '').includes('application/json') || ctx.query.format === 'json';
}

function descriptorIds(value) {
  if (Array.isArray(value)) {
    return value.map(item => String(item || '').trim()).filter(Boolean);
  }
  if (typeof value !== 'string' || !value.trim()) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed)
      ? parsed.map(item => String(item || '').trim()).filter(Boolean)
      : [];
  } catch {
    return [];
  }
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
    requireProject(this.ctx, project.id);
    const standardVersionId = String(this.ctx.params.standardVersionId || '').trim();
    const chapterCode = String(this.ctx.query.chapterCode || '').trim();
    if (!chapterCode) this.ctx.throw(400, '缺少章节编号');
    const branchId = String(this.ctx.query.branchId || '').trim() || null;
    let branch = null;
    if (branchId) {
      branch = await this.ctx.service.projectBranchAnswer.getBranch(project.id, branchId);
      if (!branch) this.ctx.throw(404, '分支机构未纳入当前项目');
    }
    const result = await this.ctx.service.answerEvidenceDescriptors.chapter(
      project.id, standardVersionId, chapterCode, branchId,
    );
    const roles = this.ctx.state.roles || [];
    const userId = this.ctx.session.userId;
    let canEdit = canWriteProject(roles, project.id);
    if (!canEdit && branch) {
      canEdit = String(branch.owner_user_id || '') === String(userId || '');
    }
    if (!canEdit) {
      const chapterIds = [ ...new Set(result.groups
        .map(group => String(group.chapterId || ''))
        .filter(Boolean)) ];
      if (chapterIds.length) {
        const responsible = await this.ctx.app.db.query(`
          SELECT 1
          FROM chapter_responsibilities
          WHERE project_id = $1 AND user_id = $2 AND chapter_id = ANY($3::uuid[])
          LIMIT 1`, [ project.id, userId, chapterIds ]);
        canEdit = Boolean(responsible.rowCount);
      }
    }
    this.ctx.body = { data: { ...result, canEdit, branchId } };
  }

  async link() {
    const project = this.ctx.state.currentProject;
    if (!project) this.ctx.throw(400, '请先选择项目');
    const evidenceId = String(this.ctx.request.body?.evidenceId || '');
    if (!evidenceId) this.ctx.throw(400, '请选择证据文件');
    const groupIds = descriptorIds(this.ctx.request.body?.descriptorIds);
    await this.ctx.service.answerEvidenceDescriptors.link(
      project.id,
      this.ctx.params.descriptorId,
      evidenceId,
      this.ctx.session.userId,
      groupIds,
    );
    if (wantsJson(this.ctx)) {
      this.ctx.body = {
        data: { descriptorId: this.ctx.params.descriptorId, evidenceId, linked: true, descriptorIds: groupIds },
      };
      return;
    }
    this.ctx.redirect(appendNotice(returnTo(this.ctx.request.body?.returnTo), '证据已关联'));
  }

  async unlink() {
    const project = this.ctx.state.currentProject;
    if (!project) this.ctx.throw(400, '请先选择项目');
    const groupIds = descriptorIds(this.ctx.request.body?.descriptorIds);
    const result = await this.ctx.service.answerEvidenceDescriptors.unlink(
      project.id,
      this.ctx.params.descriptorId,
      groupIds,
    );
    if (wantsJson(this.ctx)) {
      this.ctx.body = {
        data: {
          descriptorId: this.ctx.params.descriptorId,
          linked: false,
          descriptorIds: groupIds,
          removed: Array.isArray(result) ? result.length > 0 : Boolean(result?.removed ?? result),
        },
      };
      return;
    }
    this.ctx.redirect(appendNotice(returnTo(this.ctx.request.body?.returnTo), '证据关联已解除'));
  }
}

module.exports = AnswerEvidenceDescriptorController;
