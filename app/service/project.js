'use strict';

const Service = require('egg').Service;
const ProjectRepository = require('../repository/project');
const { buildAssignmentForm, normalizeDetails } = require('../lib/answerAssignment');

const ANSWER_STATUSES = new Set([ 'unassessed', 'satisfied', 'partially_satisfied', 'not_satisfied' ]);
const APPLICABILITIES = new Set([ 'unspecified', 'applicable', 'not_applicable' ]);

class ProjectService extends Service {
  get repository() {
    return new ProjectRepository(this.ctx.app.db);
  }

  async listProjects(userId = this.ctx.session.userId) {
    return this.repository.listProjects(userId);
  }

  async listActiveUsers() {
    return this.repository.listActiveUsers();
  }

  async createProject(payload) {
    const name = String(payload.name || '').trim();
    if (!name) this.ctx.throw(400, '项目名称不能为空');
    if (name.length > 200) this.ctx.throw(400, '项目名称不能超过 200 个字符');
    try {
      return await this.repository.createProject({
        name,
        projectManagerId: payload.projectManagerId || null,
        sourceProjectId: payload.sourceProjectId || null,
      });
    } catch (error) {
      if (error.code === 'INVALID_SOURCE_PROJECT') this.ctx.throw(409, error.message);
      throw error;
    }
  }

  async getProjectDetail(projectId) {
    const result = await this.repository.getProjectDetail(projectId);
    if (!result) this.ctx.throw(404, '项目不存在');
    return result;
  }

  async getProjectAnswerOverview(projectId) {
    const result = await this.repository.getProjectAnswerOverview(projectId);
    if (!result) this.ctx.throw(404, '项目不存在');
    return result;
  }

  async getProjectStandardAnswers(projectId, standardVersionId, query = {}) {
    const result = await this.repository.getProjectStandardAnswers({
      projectId,
      standardVersionId,
      search: String(query.search || '').trim().slice(0, 100),
      chapterCode: String(query.chapterCode || '').trim().slice(0, 100),
      status: String(query.status || '').trim(),
      applicability: String(query.applicability || '').trim(),
      sortBy: String(query.sortBy || 'standardNumber').trim(),
      sortDirection: String(query.sortDirection || 'asc').trim(),
      chapterPage: Number.parseInt(query.chapterPage, 10) || 1,
      chapterPageSize: String(query.chapterPageSize || '1'),
    });
    if (!result) this.ctx.throw(404, '项目规范不存在');
    result.items = (result.items || []).map(item => {
      const source = [ item.explanation_snapshot, item.content_snapshot ]
        .filter(Boolean)
        .join('\n');
      return {
        ...item,
        assignment_form: buildAssignmentForm(source, item.assignment_details || []),
      };
    });
    return result;
  }

  async listAnswerTemplateRows(projectId) {
    return this.repository.listAnswerTemplateRows(projectId);
  }

  async getProjectManageDetail(projectId) {
    const result = await this.repository.getProjectManageDetail(projectId);
    if (!result) this.ctx.throw(404, '项目不存在');
    return result;
  }

  async updateProjectName(projectId, payload) {
    const name = String(payload.name || '').trim();
    if (!name) this.ctx.throw(400, '项目名称不能为空');
    if (name.length > 200) this.ctx.throw(400, '项目名称不能超过 200 个字符');
    const result = await this.repository.updateProjectName(projectId, name);
    if (!result) this.ctx.throw(404, '项目不存在');
    return result;
  }

  async setProjectMember(projectId, payload) {
    const userId = String(payload.userId || '').trim();
    const roleCode = String(payload.roleCode || '').trim();
    if (!userId) this.ctx.throw(400, '请选择用户');
    try {
      return await this.repository.setProjectMember({ projectId, userId, roleCode });
    } catch (error) {
      if ([ 'INVALID_MEMBER', 'INVALID_ROLE' ].includes(error.code)) this.ctx.throw(400, error.message);
      if (error.code === 'LAST_PROJECT_ADMIN') this.ctx.throw(409, error.message);
      throw error;
    }
  }

  async removeProjectMember(projectId, userId) {
    if (String(userId) === String(this.ctx.session.userId)) this.ctx.throw(400, '不能移除当前登录账号的项目角色');
    try {
      await this.repository.removeProjectMember(projectId, userId);
    } catch (error) {
      if ([ 'INVALID_MEMBER', 'LAST_PROJECT_ADMIN' ].includes(error.code)) this.ctx.throw(400, error.message);
      throw error;
    }
  }

  async replaceChapterResponsibilities(projectId, chapterId, value, assignedBy) {
    const values = Array.isArray(value) ? value : [ value ];
    try {
      return await this.repository.replaceChapterResponsibilities({
        projectId,
        chapterId,
        userIds: [ ...new Set(values.map(item => String(item || '').trim()).filter(Boolean)) ],
        assignedBy,
      });
    } catch (error) {
      if (error.code === 'INVALID_CHAPTER') this.ctx.throw(400, error.message);
      throw error;
    }
  }

  async addProjectStandardVersion(projectId, standardVersionId) {
    const versionId = String(standardVersionId || '').trim();
    if (!versionId) this.ctx.throw(400, '请选择要纳入项目的规范版本');
    try {
      await this.repository.addProjectStandardVersion({ projectId, standardVersionId: versionId });
    } catch (error) {
      if (error.code === 'INVALID_STANDARD_VERSION') this.ctx.throw(400, error.message);
      throw error;
    }
  }

  async previewProjectStandardVersionChanges(projectId, standardVersionId) {
    try {
      return await this.repository.previewProjectStandardVersionChanges(projectId, standardVersionId);
    } catch (error) {
      if (error.code === 'PROJECT_STANDARD_VERSION_NOT_FOUND') this.ctx.throw(404, error.message);
      throw error;
    }
  }

  async syncProjectStandardVersion(projectId, standardVersionId, actorId) {
    try {
      return await this.repository.syncProjectStandardVersion({ projectId, standardVersionId, actorId });
    } catch (error) {
      if (error.code === 'PROJECT_STANDARD_VERSION_NOT_FOUND') this.ctx.throw(404, error.message);
      throw error;
    }
  }

  async replaceProjectCloudCenters(projectId, value, ownerUserId) {
    const values = Array.isArray(value) ? value : [ value ];
    return this.repository.replaceProjectCloudCenters({
      projectId,
      cloudCenterIds: [ ...new Set(values.map(item => String(item || '').trim()).filter(Boolean)) ],
      ownerUserId,
    });
  }

  async listUserResponsibleChapterIds(projectId, userId) {
    return this.repository.listUserResponsibleChapterIds(projectId, userId);
  }

  async canUserEditStandardItem(projectId, standardItemId, userId) {
    return this.repository.isUserResponsibleForStandardItem({ projectId, standardItemId, userId });
  }

  async saveAnswer(projectId, standardItemId, payload, ownerUserId) {
    const applicability = String(payload.applicability || 'unspecified');
    const status = applicability === 'not_applicable'
      ? 'unassessed'
      : String(payload.status || 'unassessed');
    if (!APPLICABILITIES.has(applicability)) this.ctx.throw(400, '无效的适用性状态');
    if (!ANSWER_STATUSES.has(status)) this.ctx.throw(400, '无效的应答状态');
    const item = await this.repository.getProjectStandardItemContext(projectId, standardItemId);
    if (!item) this.ctx.throw(404, '项目标准项不存在');
    const responseRequirement = [ 'required', 'not_required' ].includes(payload.responseRequirement)
      ? payload.responseRequirement
      : item.response_requirement_override || null;
    if (responseRequirement === 'not_required') {
      const hasAnswerContent = [
        payload.isKey === true || payload.isKey === 'true' || payload.isKey === 'on',
        payload.clauseAssignment,
        payload.complianceDescription,
        payload.expectedEvidence,
        payload.actualEvidence,
        payload.answerNotes,
        applicability !== 'unspecified',
        status !== 'unassessed',
      ].some(Boolean) || (Array.isArray(payload.assignmentDetails) && payload.assignmentDetails.length > 0);
      if (hasAnswerContent || item.has_answer_content) {
        this.ctx.throw(409, '该标准项存在应答内容，不能直接标记为无需应答');
      }
    }
    let assignmentDetails = [];
    if (payload.assignmentDetails) {
      try {
        assignmentDetails = typeof payload.assignmentDetails === 'string'
          ? JSON.parse(payload.assignmentDetails)
          : payload.assignmentDetails;
      } catch {
        this.ctx.throw(400, '占位符赋值数据格式无效');
      }
    }
    if (!Array.isArray(assignmentDetails) || assignmentDetails.length > 200) {
      this.ctx.throw(400, '占位符赋值数据格式无效');
    }
    const source = [ item.explanation_snapshot, item.content_snapshot ].filter(Boolean).join('\n');
    const form = buildAssignmentForm(source, []);
    const normalized = normalizeDetails(assignmentDetails, source);
    const clauseAssignment = form.hasStructuredControls
      ? normalized.clauseAssignment || null
      : String(payload.clauseAssignment || '').trim() || null;
    return this.repository.saveAnswer({
      projectId,
      standardItemId,
      isKey: payload.isKey === true || payload.isKey === 'true' || payload.isKey === 'on',
      clauseAssignment,
      assignmentDetails: form.hasStructuredControls ? normalized.details : assignmentDetails,
      complianceDescription: String(payload.complianceDescription || '').trim() || null,
      expectedEvidence: String(payload.expectedEvidence || '').trim() || null,
      applicability,
      status,
      actualEvidence: String(payload.actualEvidence || '').trim() || null,
      answerNotes: String(payload.answerNotes || '').trim() || null,
      responseRequirementOverride: responseRequirement,
      ownerUserId,
    });
  }

  async switchProject(projectId) {
    const projects = this.ctx.state.projects || [];
    const project = projects.find(item => item.id === projectId);
    if (!project) this.ctx.throw(403, '无权访问此项目');
    this.ctx.session.currentProjectId = project.id;
    await this.ctx.app.db.query('UPDATE users SET last_project_id = $1, updated_at = now() WHERE id = $2', [ project.id, this.ctx.session.userId ]);
    return project;
  }
}

module.exports = ProjectService;
