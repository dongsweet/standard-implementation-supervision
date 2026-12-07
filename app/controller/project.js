'use strict';

const Controller = require('egg').Controller;
const { buildProjectAnswerWorkbook } = require('../lib/projectAnswerTemplate');
const { buildAssignmentForm } = require('../lib/answerAssignment');
const { canManageProject, canWriteProject, requireGlobalWrite, requireProject, requireProjectAdmin } = require('../lib/authorization');
const { appendNotice } = require('../lib/redirectNotice');

class ProjectController extends Controller {
  async index() {
    const roles = this.ctx.state.roles || [];
    const canManageProjects = roles.some(role =>
      (!role.projectId && role.code === 'system_admin')
      || (role.projectId && role.code === 'project_admin'));
    if (!canManageProjects) this.ctx.throw(403, '仅项目管理员可进入项目管理');
    const projects = await this.ctx.service.project.listProjects();
    await this.ctx.render('projects/index', {
      title: '项目管理',
      projects,
      activeUsers: await this.ctx.service.project.listActiveUsers(),
      csrf: this.ctx.csrf,
    });
  }

  async overview() {
    const currentProject = this.ctx.state.currentProject;
    if (!currentProject) {
      await this.ctx.render('projects/overview-empty', { title: '项目总览', csrf: this.ctx.csrf });
      return;
    }
    requireProject(this.ctx, currentProject.id);
    const detail = await this.ctx.service.project.getProjectDetail(currentProject.id);
    await this.ctx.render('projects/detail', {
      title: '项目总览',
      ...detail,
      versionsInProject: detail.versions,
      canManageProject: canManageProject(this.ctx.state.roles || [], currentProject.id),
      csrf: this.ctx.csrf,
      isOverview: true,
    });
  }

  async answers() {
    const currentProject = this.ctx.state.currentProject;
    if (!currentProject) {
      await this.ctx.render('projects/overview-empty', { title: '章节应答', csrf: this.ctx.csrf });
      return;
    }
    requireProject(this.ctx, currentProject.id);
    const overview = await this.ctx.service.project.getProjectAnswerOverview(currentProject.id);
    await this.ctx.render('projects/answer-overview', {
      title: '章节应答',
      ...overview,
      csrf: this.ctx.csrf,
      canImport: canWriteProject(this.ctx.state.roles || [], currentProject.id),
    });
  }

  async standardAnswers() {
    const currentProject = this.ctx.state.currentProject;
    if (!currentProject) {
      await this.ctx.render('projects/overview-empty', { title: '章节应答', csrf: this.ctx.csrf });
      return;
    }
    requireProject(this.ctx, currentProject.id);
    const [ detail, editableChapterIds ] = await Promise.all([
      this.ctx.service.project.getProjectStandardAnswers(currentProject.id, this.ctx.params.standardVersionId, this.ctx.query),
      this.ctx.service.project.listUserResponsibleChapterIds(currentProject.id, this.ctx.session.userId),
    ]);
    const canEditAllAnswers = canWriteProject(this.ctx.state.roles || [], currentProject.id);
    const editableChapterIdsSet = new Set(editableChapterIds.map(String));
    detail.items = (detail.items || []).map(item => ({
      ...item,
      answer_editable: canEditAllAnswers || editableChapterIdsSet.has(String(item.chapter_id || '')),
    }));
    const descriptorRows = await this.ctx.service.answerEvidenceDescriptors.listForAnswers(
      currentProject.id,
      detail.items.map(item => item.answer_id).filter(Boolean),
    );
    const descriptorsByAnswer = new Map();
    for (const descriptor of descriptorRows) {
      if (!descriptorsByAnswer.has(descriptor.answer_id)) descriptorsByAnswer.set(descriptor.answer_id, []);
      descriptorsByAnswer.get(descriptor.answer_id).push(descriptor);
    }
    detail.items = detail.items.map(item => ({
      ...item,
      evidence_descriptors: descriptorsByAnswer.get(item.answer_id) || [],
    }));
    await this.ctx.render('projects/answer-standard', {
      title: `章节应答 · ${detail.project.standard_code} · ${detail.project.version}`,
      ...detail,
      csrf: this.ctx.csrf,
      canImport: canEditAllAnswers,
      canEditAllAnswers,
      editableChapterIds,
      evidenceOptions: [],
      evidenceLinkReturnTo: this.ctx.url,
      evidenceLinkCsrf: this.ctx.csrf,
      answerEditorProjectId: currentProject.id,
      answerEditorReturnTo: this.ctx.url,
      answerEditorCsrf: this.ctx.csrf,
    });
  }

  async answerEvidenceBrowser() {
    const currentProject = this.ctx.state.currentProject;
    if (!currentProject) {
      await this.ctx.render('projects/overview-empty', { title: '章节应答', csrf: this.ctx.csrf });
      return;
    }
    requireProject(this.ctx, currentProject.id);
    const detail = await this.ctx.service.project.getProjectAnswerEvidenceBrowser(
      currentProject.id,
      this.ctx.params.standardVersionId,
      this.ctx.params.answerId,
    );
    await this.ctx.render('projects/answer-evidence-browser', {
      title: `证据浏览 · ${detail.context.standard_number_snapshot}`,
      ...detail,
      initialDescriptorId: String(this.ctx.query.descriptorId || ''),
      returnTo: `/chapter-answers/${this.ctx.params.standardVersionId}?chapterCode=${encodeURIComponent(detail.context.chapter_code_snapshot || '')}`,
      csrf: this.ctx.csrf,
    });
  }

  async apiAnswerEvidenceBrowser() {
    const currentProject = this.ctx.state.currentProject;
    if (!currentProject) this.ctx.throw(400, '请先选择项目');
    requireProject(this.ctx, currentProject.id);
    const detail = await this.ctx.service.project.getProjectAnswerEvidenceBrowser(
      currentProject.id,
      this.ctx.params.standardVersionId,
      this.ctx.params.answerId,
    );
    this.ctx.type = 'application/json';
    this.ctx.body = { data: detail };
  }

  async standardMatrixOverview() {
    const currentProject = this.ctx.state.currentProject;
    if (!currentProject) {
      await this.ctx.render('projects/overview-empty', { title: '章节核对', csrf: this.ctx.csrf });
      return;
    }
    requireProject(this.ctx, currentProject.id);
    const overview = await this.ctx.service.project.getProjectAnswerOverview(currentProject.id);
    await this.ctx.render('projects/standard-matrix-overview', {
      title: '章节核对',
      ...overview,
      csrf: this.ctx.csrf,
    });
  }

  async standardMatrix() {
    const currentProject = this.ctx.state.currentProject;
    if (!currentProject) {
      await this.ctx.render('projects/overview-empty', { title: '章节核对', csrf: this.ctx.csrf });
      return;
    }
    requireProject(this.ctx, currentProject.id);
    const detail = await this.ctx.service.jointReview.getProjectStandardMatrix(
      currentProject.id,
      this.ctx.params.standardVersionId,
      this.ctx.query,
    );
    const editableChapterIds = await this.ctx.service.project.listUserResponsibleChapterIds(
      currentProject.id,
      this.ctx.session.userId,
    );
    const canEditPlan = canManageProject(this.ctx.state.roles || [], currentProject.id)
      || editableChapterIds.length > 0;
    let planEditor = {
      objectOptions: [], checkMethodOptions: [], centerOptions: [],
      checkLayerOptions: [], frequencyOptions: [],
    };
    if (canEditPlan) {
      planEditor = await this.ctx.service.supervisionDefinition.list();
    }
    const canEditAllAnswers = canWriteProject(this.ctx.state.roles || [], currentProject.id);
    const editableChapterIdsSet = new Set(editableChapterIds.map(String));
    detail.items = (detail.items || []).map(item => {
      const source = [ item.explanation_snapshot, item.content_snapshot ].filter(Boolean).join('\n');
      return {
        ...item,
        assignment_form: buildAssignmentForm(source, item.assignment_details || []),
        answer_editable: canEditAllAnswers || editableChapterIdsSet.has(String(item.chapter_id || '')),
      };
    });
    await this.ctx.render('projects/standard-matrix', {
      title: `章节核对 · ${detail.project.standard_code} · ${detail.project.version}`,
      ...detail,
      ...planEditor,
      currentProject,
      canEditAllAnswers,
      editableChapterIds,
      canEditPlan,
      csrf: this.ctx.csrf,
      answerEditorProjectId: currentProject.id,
      answerEditorReturnTo: this.ctx.url,
      answerEditorCsrf: this.ctx.csrf,
    });
  }

  async create() {
    requireGlobalWrite(this.ctx);
    await this.ctx.service.project.createProject(this.ctx.request.body || {});
    this.ctx.redirect(appendNotice('/projects', '项目已创建'));
  }

  async detail() {
    requireProject(this.ctx, this.ctx.params.projectId);
    const detail = await this.ctx.service.project.getProjectDetail(this.ctx.params.projectId);
    await this.ctx.render('projects/detail', {
      title: detail.project.name,
      ...detail,
      versionsInProject: detail.versions,
      canManageProject: canManageProject(this.ctx.state.roles || [], this.ctx.params.projectId),
      csrf: this.ctx.csrf,
    });
  }

  async manage() {
    requireProjectAdmin(this.ctx, this.ctx.params.projectId);
    const detail = await this.ctx.service.project.getProjectManageDetail(this.ctx.params.projectId);
    await this.ctx.render('projects/manage', {
      title: `项目管理 · ${detail.project.name}`,
      ...detail,
      user: this.ctx.state.user,
      csrf: this.ctx.csrf,
    });
  }

  async update() {
    requireProjectAdmin(this.ctx, this.ctx.params.projectId);
    await this.ctx.service.project.updateProjectName(this.ctx.params.projectId, this.ctx.request.body || {});
    this.ctx.redirect(appendNotice(`/projects/${this.ctx.params.projectId}/manage`, '项目名称已更新'));
  }

  async addMember() {
    requireProjectAdmin(this.ctx, this.ctx.params.projectId);
    await this.ctx.service.project.setProjectMember(this.ctx.params.projectId, this.ctx.request.body || {});
    this.ctx.redirect(appendNotice(`/projects/${this.ctx.params.projectId}/manage`, '项目成员已保存'));
  }

  async removeMember() {
    requireProjectAdmin(this.ctx, this.ctx.params.projectId);
    await this.ctx.service.project.removeProjectMember(this.ctx.params.projectId, this.ctx.params.userId);
    this.ctx.redirect(appendNotice(`/projects/${this.ctx.params.projectId}/manage`, '项目成员已移除'));
  }

  async saveChapterResponsibilities() {
    requireProjectAdmin(this.ctx, this.ctx.params.projectId);
    await this.ctx.service.project.replaceChapterResponsibilities(
      this.ctx.params.projectId,
      this.ctx.params.chapterId,
      this.ctx.request.body.userIds,
      this.ctx.session.userId,
    );
    this.ctx.redirect(appendNotice(`/projects/${this.ctx.params.projectId}/manage`, '章节负责人已保存'));
  }

  async addStandardVersion() {
    requireProjectAdmin(this.ctx, this.ctx.params.projectId);
    await this.ctx.service.project.addProjectStandardVersion(
      this.ctx.params.projectId,
      this.ctx.request.body.standardVersionId
    );
    this.ctx.redirect(appendNotice(`/projects/${this.ctx.params.projectId}/manage`, '规范版本已纳入项目基线'));
  }

  async previewStandardVersionChanges() {
    const { projectId, standardVersionId } = this.ctx.params;
    requireProjectAdmin(this.ctx, projectId);
    this.ctx.body = {
      data: await this.ctx.service.project.previewProjectStandardVersionChanges(projectId, standardVersionId),
    };
  }

  async syncStandardVersion() {
    const { projectId, standardVersionId } = this.ctx.params;
    requireProjectAdmin(this.ctx, projectId);
    try {
      const result = await this.ctx.service.project.syncProjectStandardVersion(
        projectId,
        standardVersionId,
        this.ctx.session.userId,
      );
      const notice = `同步完成：新增${result.addedCount}项，更新${result.updatedCount}项，${result.unchangedCount}项无变化`;
      this.ctx.redirect(appendNotice(`/projects/${projectId}/manage`, notice));
    } catch (error) {
      if ([ 400, 404, 409 ].includes(error.status)) {
        this.ctx.redirect(`/projects/${projectId}/manage?notice=` + encodeURIComponent('同步失败：' + error.message));
        return;
      }
      throw error;
    }
  }

  async saveCloudCenters() {
    requireProjectAdmin(this.ctx, this.ctx.params.projectId);
    await this.ctx.service.project.replaceProjectCloudCenters(
      this.ctx.params.projectId,
      this.ctx.request.body.cloudCenterIds,
      this.ctx.session.userId,
    );
    this.ctx.redirect(appendNotice(`/projects/${this.ctx.params.projectId}/manage`, '项目分支机构已保存'));
  }

  async switchProject() {
    await this.ctx.service.project.switchProject(String(this.ctx.request.body.projectId || ''));
    const returnTo = String(this.ctx.request.body.returnTo || '/').trim();
    this.ctx.redirect(returnTo.startsWith('/') && !returnTo.startsWith('//') ? returnTo : '/');
  }

  async downloadAnswerTemplate() {
    const projectId = this.ctx.params.projectId;
    requireProject(this.ctx, projectId);
    const project = (this.ctx.state.projects || []).find(item => item.id === projectId) || this.ctx.state.currentProject;
    if (!project) this.ctx.throw(404, '项目不存在');
    const rows = await this.ctx.service.project.listAnswerTemplateRows(projectId);
    const workbook = await buildProjectAnswerWorkbook({ rows });
    const safeName = String(project.name || '项目').replace(/[\\/:*?"<>|]/g, '_');
    this.ctx.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    this.ctx.set('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(`${safeName}-应答导入模板.xlsx`)}`);
    this.ctx.body = workbook;
  }

  async requireStandardItemWrite(projectId, standardItemId) {
    requireProject(this.ctx, projectId);
    if (canWriteProject(this.ctx.state.roles || [], projectId)) return;
    const responsible = await this.ctx.service.project.canUserEditStandardItem(
      projectId,
      standardItemId,
      this.ctx.session.userId,
    );
    if (!responsible) this.ctx.throw(403, '仅项目管理员或该标准项所属章节负责人可编辑');
  }

  async saveAnswer() {
    await this.requireStandardItemWrite(this.ctx.params.projectId, this.ctx.params.standardItemId);
    await this.ctx.service.project.saveAnswer(this.ctx.params.projectId, this.ctx.params.standardItemId, this.ctx.request.body || {}, this.ctx.session.userId);
    const requestedReturnTo = String((this.ctx.request.body || {}).returnTo || '');
    const returnTo = requestedReturnTo.startsWith('/') && !requestedReturnTo.startsWith('//')
      ? requestedReturnTo
      : `/projects/${this.ctx.params.projectId}`;
    const notice = requestedReturnTo.startsWith('/standard-joint-check/')
      ? '项目应答已保存'
      : '章节应答已保存';
    this.ctx.redirect(appendNotice(returnTo, notice));
  }

  standardMatrixReturnTo(requestedReturnTo, standardVersionId = '') {
    const value = String(requestedReturnTo || '');
    if (value.startsWith('/standard-joint-check/') && !value.startsWith('//')) return value;
    if (standardVersionId) return `/standard-joint-check/${standardVersionId}`;
    return '/standard-joint-check';
  }

  async saveStandardItemReviewNote() {
    const { projectId, standardItemId } = this.ctx.params;
    await this.requireStandardItemWrite(projectId, standardItemId);
    await this.ctx.service.jointReview.saveStandardItemReviewNote(
      projectId,
      standardItemId,
      this.ctx.request.body || {},
      this.ctx.session.userId,
    );
    const returnTo = this.standardMatrixReturnTo(
      (this.ctx.request.body || {}).returnTo,
      this.ctx.params.standardVersionId,
    );
    this.ctx.redirect(appendNotice(returnTo, '专家核对备注已保存'));
  }
}

module.exports = ProjectController;
