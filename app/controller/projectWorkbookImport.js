'use strict';

const Controller = require('egg').Controller;
const { requireProject, requireProjectAdmin } = require('../lib/authorization');
const { appendNotice } = require('../lib/redirectNotice');

class ProjectWorkbookImportController extends Controller {
  async create() {
    const projectId = this.ctx.params.projectId;
    requireProjectAdmin(this.ctx, projectId);
    try {
      const file = (this.ctx.request.files || []).find(item => item.fieldname === 'file');
      if (!file) this.ctx.throw(400, '请选择项目整理工作簿');
      const branchId = String((this.ctx.request.body || {}).branchId || '');
      const standardVersionId = String((this.ctx.request.body || {}).standardVersionId || '');
      const job = await this.ctx.service.projectWorkbookImport.createJob(
        projectId,
        file.filepath,
        file.filename,
        this.ctx.session.userId,
        { branchId, standardVersionId },
      );
      this.ctx.redirect(`/projects/${projectId}/data-imports/${job.id}`);
    } catch (error) {
      if ([ 400, 404, 409 ].includes(error.status)) {
        const branchReturn = String((this.ctx.request.body || {}).returnTo || '');
        const returnTo = branchReturn.startsWith('/branch-answers') && !branchReturn.startsWith('//')
          ? branchReturn
          : '/chapter-answers';
        this.ctx.redirect(appendNotice(
          returnTo,
          '项目数据导入失败：' + error.message,
          { kind: 'modal' },
        ));
        return;
      }
      throw error;
    } finally {
      await this.ctx.cleanupRequestFiles();
    }
  }

  async review() {
    const projectId = this.ctx.params.projectId;
    requireProject(this.ctx, projectId);
    const review = await this.ctx.service.projectWorkbookImport.getReview(projectId, this.ctx.params.jobId, {
      previewPage: this.ctx.query.previewPage,
      previewPageSize: this.ctx.query.previewPageSize,
      previewChangedOnly: this.ctx.query.previewChangedOnly,
    });
    await this.ctx.render('projects/data-import-review', {
      title: `项目数据导入 · ${review.job.original_filename}`,
      project: this.ctx.state.projects.find(item => item.id === projectId) || this.ctx.state.currentProject,
      ...review,
      csrf: this.ctx.csrf,
    });
  }

  async apply() {
    const projectId = this.ctx.params.projectId;
    requireProjectAdmin(this.ctx, projectId);
    try {
      const result = await this.ctx.service.projectWorkbookImport.apply(projectId, this.ctx.params.jobId, this.ctx.request.body || {}, this.ctx.session.userId);
      if (result.importScope === 'branch' || result.importScope === 'branches') {
        const requestedReturnTo = String((this.ctx.request.body || {}).returnTo || '');
        const returnTo = requestedReturnTo.startsWith('/branch-answers') && !requestedReturnTo.startsWith('//')
          ? requestedReturnTo
          : '/branch-answers';
        this.ctx.redirect(appendNotice(
          returnTo,
          `分支应答已导入：匹配${result.matchedCount}条，更新${result.cloudAnswerCount}条，证据名称${result.evidenceCount}条`
            + (result.unmatchedCount ? `，未匹配${result.unmatchedCount}条` : ''),
        ));
        return;
      }
      const notice = `项目数据已导入：匹配${result.matchedCount}条，应答${result.answerCount}条，赋值明细${result.assignmentDetailCount || 0}条，分支机构应答${result.cloudAnswerCount}条，监督定义${result.definitionCount}条，检查记录${result.executionCount}条`
        + (result.unmatchedCount ? `，未匹配${result.unmatchedCount}条` : '');
      this.ctx.redirect(appendNotice('/chapter-answers', notice));
    } catch (error) {
      if ([ 400, 409 ].includes(error.status)) {
        this.ctx.redirect(appendNotice(
          `/projects/${projectId}/data-imports/${this.ctx.params.jobId}`,
          '暂不能导入：' + error.message,
          { kind: 'modal' },
        ));
        return;
      }
      if ([ '23502', '23503', '23514' ].includes(error.code)) {
        this.ctx.redirect(appendNotice(
          `/projects/${projectId}/data-imports/${this.ctx.params.jobId}`,
          '暂不能导入：工作簿中存在空值或无效值，请检查“适用性标记”“符合性标记”等列后重新上传',
          { kind: 'modal' },
        ));
        return;
      }
      throw error;
    }
  }
}

module.exports = ProjectWorkbookImportController;
