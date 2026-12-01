'use strict';

const Service = require('egg').Service;
const { ProjectBranchAnswerRepository } = require('../repository/projectBranchAnswer');
const { branchTypeLabel } = require('../lib/branchTypes');

const APPLICABILITIES = new Set([ 'unspecified', 'applicable', 'not_applicable' ]);
const ANSWER_STATUSES = new Set([ 'unassessed', 'satisfied', 'partially_satisfied', 'not_satisfied' ]);

class ProjectBranchAnswerService extends Service {
  get repository() {
    return new ProjectBranchAnswerRepository(this.ctx.app.db);
  }

  async getContext(projectId) {
    const context = await this.repository.getContext(projectId);
    return {
      ...context,
      branches: context.branches.map(branch => ({
        ...branch,
        center_type_label: branchTypeLabel(branch.center_type),
      })),
    };
  }

  async getBranch(projectId, branchId) {
    return this.repository.getBranch(projectId, branchId);
  }

  async projectHasVersion(projectId, standardVersionId) {
    return this.repository.projectHasVersion(projectId, standardVersionId);
  }

  async listTemplateRows(projectId, branchId, standardVersionId) {
    return this.repository.listTemplateRows(projectId, branchId, standardVersionId);
  }

  async listWorkbookTemplateRows(projectId, standardVersionId) {
    return this.repository.listWorkbookTemplateRows(projectId, standardVersionId);
  }

  async getAnswerPage(projectId, branchId, standardVersionId, query = {}) {
    return this.repository.getAnswerPage({
      projectId,
      branchId,
      standardVersionId,
      search: String(query.search || '').trim().slice(0, 100),
      chapterCode: String(query.chapterCode || '').trim(),
      status: [ 'satisfied', 'partially_satisfied', 'not_satisfied', 'unassessed' ].includes(query.status) ? query.status : '',
      applicability: [ 'applicable', 'not_applicable', 'unspecified' ].includes(query.applicability) ? query.applicability : '',
      chapterPage: query.chapterPage,
      chapterPageSize: query.chapterPageSize,
    });
  }

  async saveAnswer(projectId, branchId, standardItemId, payload, ownerUserId) {
    const branch = await this.repository.getBranch(projectId, branchId);
    if (!branch) this.ctx.throw(404, '分支机构未纳入当前项目');
    const item = await this.repository.getStandardItemContext(projectId, branchId, standardItemId);
    if (!item) this.ctx.throw(404, '项目标准项不存在');
    if (item.response_requirement_snapshot === 'not_required') {
      this.ctx.throw(409, '该标准项在规范库中标记为无需应答');
    }
    const applicability = String(payload.applicability || 'unspecified');
    const status = applicability === 'not_applicable'
      ? 'unassessed'
      : String(payload.status || 'unassessed');
    if (!APPLICABILITIES.has(applicability)) this.ctx.throw(400, '无效的适用性状态');
    if (!ANSWER_STATUSES.has(status)) this.ctx.throw(400, '无效的应答状态');
    return this.repository.saveAnswer({
      projectId,
      branchId,
      standardItemId,
      complianceDescription: String(payload.complianceDescription || '').trim() || null,
      actualEvidence: String(payload.actualEvidence || '').trim() || null,
      applicability,
      status,
      answerNotes: String(payload.answerNotes || '').trim() || null,
      ownerUserId,
    });
  }
}

module.exports = ProjectBranchAnswerService;
