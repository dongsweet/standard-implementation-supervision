'use strict';

const Controller = require('egg').Controller;
const { canWriteProject, requireProject } = require('../lib/authorization');
const { appendNotice } = require('../lib/redirectNotice');

class ProjectBranchAnswerController extends Controller {
  async index() {
    const currentProject = this.ctx.state.currentProject;
    if (!currentProject) {
      await this.ctx.render('projects/overview-empty', { title: '分支机构安全措施', csrf: this.ctx.csrf });
      return;
    }
    requireProject(this.ctx, currentProject.id);
    const context = await this.ctx.service.projectBranchAnswer.getContext(currentProject.id);
    const branchId = String(this.ctx.query.branchId || context.branches[0]?.id || '');
    const standardVersionId = String(this.ctx.query.standardVersionId || context.versions[0]?.standard_version_id || '');
    const branch = context.branches.find(item => String(item.id) === branchId) || null;
    const selectedVersion = context.versions.find(item => String(item.standard_version_id) === standardVersionId) || null;
    let answerData = null;
    if (branch && selectedVersion) {
      answerData = await this.ctx.service.projectBranchAnswer.getAnswerPage(
        currentProject.id,
        branch.id,
        selectedVersion.standard_version_id,
        this.ctx.query,
      );
    }
    const canEditAllAnswers = canWriteProject(this.ctx.state.roles || [], currentProject.id)
      || String(branch?.owner_user_id || '') === String(this.ctx.session.userId || '');
    const editableChapterIds = branch
      ? await this.ctx.service.project.listUserResponsibleChapterIds(currentProject.id, this.ctx.session.userId)
      : [];
    const editableChapterIdsSet = new Set(editableChapterIds.map(String));
    if (answerData) {
      answerData.items = (answerData.items || []).map(item => ({
        ...item,
        answer_editable: canEditAllAnswers || editableChapterIdsSet.has(String(item.chapter_id || '')),
      }));
    }
    await this.ctx.render('projects/branch-answers', {
      title: `分支机构安全措施 · ${answerData?.project?.standard_code || selectedVersion?.standard_code || currentProject.name}`,
      currentProject,
      ...context,
      branch,
      selectedVersion,
      answerData,
      csrf: this.ctx.csrf,
      canEditAllAnswers,
      editableChapterIds,
      answerEditorProjectId: currentProject.id,
      answerEditorReturnTo: this.ctx.url,
      answerEditorCsrf: this.ctx.csrf,
      answerEditorAction: item => `/projects/${currentProject.id}/branch-answers/${branch.id}/standard-items/${item.standard_item_id}`,
      answerEditorTitle: '编辑安全措施',
      answerEditorDescriptionLabel: '安全措施运行情况描述',
      answerEditorShowPriority: false,
      answerEditorShowAssignments: false,
    });
  }

  async saveAnswer() {
    const { projectId, branchId, standardItemId } = this.ctx.params;
    await this.requireBranchAnswerWrite(projectId, branchId, standardItemId);
    await this.ctx.service.projectBranchAnswer.saveAnswer(
      projectId,
      branchId,
      standardItemId,
      this.ctx.request.body || {},
      this.ctx.session.userId,
    );
    const requestedReturnTo = String((this.ctx.request.body || {}).returnTo || '');
    const returnTo = requestedReturnTo.startsWith('/branch-answers') && !requestedReturnTo.startsWith('//')
      ? requestedReturnTo
      : '/branch-answers';
    this.ctx.redirect(appendNotice(returnTo, '分支机构安全措施已保存'));
  }

  async requireBranchAnswerWrite(projectId, branchId, standardItemId) {
    requireProject(this.ctx, projectId);
    if (canWriteProject(this.ctx.state.roles || [], projectId)) return;
    const branch = await this.ctx.service.projectBranchAnswer.getBranch(projectId, branchId);
    if (branch && String(branch.owner_user_id || '') === String(this.ctx.session.userId || '')) return;
    const responsible = await this.ctx.service.project.canUserEditStandardItem(
      projectId,
      standardItemId,
      this.ctx.session.userId,
    );
    if (!responsible) this.ctx.throw(403, '仅项目管理员、分支机构负责人或该标准项所属章节负责人可编辑');
  }
}

module.exports = ProjectBranchAnswerController;
