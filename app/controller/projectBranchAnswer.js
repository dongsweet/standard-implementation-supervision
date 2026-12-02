'use strict';

const Controller = require('egg').Controller;
const { canWriteProject, requireProject } = require('../lib/authorization');
const { appendNotice } = require('../lib/redirectNotice');
const { buildBranchAnswerWorkbook } = require('../lib/projectAnswerTemplate');

class ProjectBranchAnswerController extends Controller {
  async index() {
    const currentProject = this.ctx.state.currentProject;
    if (!currentProject) {
      await this.ctx.render('projects/overview-empty', { title: '分支应答', csrf: this.ctx.csrf });
      return;
    }
    requireProject(this.ctx, currentProject.id);
    const context = await this.ctx.service.projectBranchAnswer.getContext(currentProject.id);
    await this.ctx.render('projects/branch-answer-overview', {
      title: `分支应答 · ${currentProject.name}`,
      currentProject,
      ...context,
      canEditAllAnswers: canWriteProject(this.ctx.state.roles || [], currentProject.id),
      csrf: this.ctx.csrf,
    });
  }

  async detail() {
    const currentProject = this.ctx.state.currentProject;
    if (!currentProject) {
      await this.ctx.render('projects/overview-empty', { title: '分支应答', csrf: this.ctx.csrf });
      return;
    }
    requireProject(this.ctx, currentProject.id);
    const context = await this.ctx.service.projectBranchAnswer.getContext(currentProject.id);
    const branchId = String(this.ctx.params.branchId || '');
    const standardVersionId = String(this.ctx.params.standardVersionId || '');
    const branch = context.branches.find(item => String(item.id) === branchId);
    const selectedVersion = context.versions.find(item => String(item.standard_version_id) === standardVersionId);
    if (!branch || !selectedVersion) this.ctx.throw(404, '分支机构或规范版本不属于当前项目');
    const answerData = await this.ctx.service.projectBranchAnswer.getAnswerPage(
      currentProject.id,
      branch.id,
      selectedVersion.standard_version_id,
      this.ctx.query,
    );
    const canEditAllAnswers = canWriteProject(this.ctx.state.roles || [], currentProject.id)
      || String(branch.owner_user_id || '') === String(this.ctx.session.userId || '');
    const editableChapterIds = await this.ctx.service.project.listUserResponsibleChapterIds(
      currentProject.id,
      this.ctx.session.userId,
    );
    const editableChapterIdsSet = new Set(editableChapterIds.map(String));
    const evidenceOptions = await this.ctx.service.evidence.options(currentProject.id);
    answerData.items = (answerData.items || []).map(item => ({
      ...item,
      answer_editable: canEditAllAnswers || editableChapterIdsSet.has(String(item.chapter_id || '')),
    }));
    const descriptorRows = await this.ctx.service.answerEvidenceDescriptors.listForAnswers(
      currentProject.id,
      answerData.items.map(item => item.answer_id).filter(Boolean),
    );
    const descriptorsByAnswer = new Map();
    for (const descriptor of descriptorRows) {
      if (!descriptorsByAnswer.has(descriptor.answer_id)) descriptorsByAnswer.set(descriptor.answer_id, []);
      descriptorsByAnswer.get(descriptor.answer_id).push(descriptor);
    }
    answerData.items = answerData.items.map(item => ({
      ...item,
      evidence_descriptors: descriptorsByAnswer.get(item.answer_id) || [],
    }));
    await this.ctx.render('projects/branch-answers', {
      title: `分支应答 · ${answerData.project.standard_code || currentProject.name}`,
      currentProject,
      branch,
      selectedVersion,
      answerData,
      evidenceOptions,
      csrf: this.ctx.csrf,
      canEditAllAnswers,
      editableChapterIds,
      answerEditorProjectId: currentProject.id,
      evidenceLinkReturnTo: this.ctx.url,
      evidenceLinkCsrf: this.ctx.csrf,
      answerEditorReturnTo: this.ctx.url,
      answerEditorCsrf: this.ctx.csrf,
      answerEditorAction: item => `/projects/${currentProject.id}/branch-answers/${branch.id}/standard-items/${item.standard_item_id}`,
      answerEditorTitle: '编辑安全措施',
      answerEditorDescriptionLabel: '安全措施运行情况描述',
      answerEditorShowPriority: false,
      answerEditorShowAssignments: false,
    });
  }

  async downloadWorkbookTemplate() {
    const currentProject = this.ctx.state.currentProject;
    if (!currentProject) this.ctx.throw(400, '请先选择项目');
    requireProject(this.ctx, currentProject.id);
    const versionId = String(this.ctx.params.standardVersionId || '');
    if (!await this.ctx.service.projectBranchAnswer.projectHasVersion(currentProject.id, versionId)) {
      this.ctx.throw(404, '规范版本未纳入当前项目');
    }
    const context = await this.ctx.service.projectBranchAnswer.getContext(currentProject.id);
    if (!context.branches.length) this.ctx.throw(409, '当前项目没有已纳入的分支机构');
    const rows = await this.ctx.service.projectBranchAnswer.listWorkbookTemplateRows(currentProject.id, versionId);
    const workbook = await buildBranchAnswerWorkbook({
      branches: context.branches,
      rows,
    });
    const safeProject = String(currentProject.name || '项目').replace(/[\\/:*?"<>|]/g, '_');
    this.ctx.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    this.ctx.set(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(`${safeProject}-分支应答汇总导入模板.xlsx`)}`,
    );
    this.ctx.body = workbook;
  }

  async downloadTemplate() {
    const currentProject = this.ctx.state.currentProject;
    if (!currentProject) this.ctx.throw(400, '请先选择项目');
    requireProject(this.ctx, currentProject.id);
    const branch = await this.ctx.service.projectBranchAnswer.getBranch(
      currentProject.id,
      this.ctx.params.branchId,
    );
    if (!branch) this.ctx.throw(404, '分支机构未纳入当前项目');
    const versionId = String(this.ctx.params.standardVersionId || '');
    if (!await this.ctx.service.projectBranchAnswer.projectHasVersion(currentProject.id, versionId)) {
      this.ctx.throw(404, '规范版本未纳入当前项目');
    }
    const rows = await this.ctx.service.projectBranchAnswer.listTemplateRows(
      currentProject.id,
      branch.id,
      versionId,
    );
    const workbook = await buildBranchAnswerWorkbook({
      branches: [ branch ],
      rows,
    });
    const safeProject = String(currentProject.name || '项目').replace(/[\\/:*?"<>|]/g, '_');
    const safeBranch = String(branch.name || '分支').replace(/[\\/:*?"<>|]/g, '_');
    this.ctx.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    this.ctx.set(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(`${safeProject}-${safeBranch}-分支应答导入模板.xlsx`)}`,
    );
    this.ctx.body = workbook;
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
    this.ctx.redirect(appendNotice(returnTo, '分支应答已保存'));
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
