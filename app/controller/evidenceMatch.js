'use strict';

const Controller = require('egg').Controller;
const { canWriteProject, requireProject } = require('../lib/authorization');

class EvidenceMatchController extends Controller {
  async createChapter() {
    const project = this.ctx.state.currentProject;
    if (!project) this.ctx.throw(400, '请先选择项目');
    requireProject(this.ctx, project.id);
    if (!canWriteProject(this.ctx.state.roles || [], project.id)) {
      const responsible = await this.ctx.app.db.query(`
        SELECT 1
        FROM chapter_responsibilities cr
        JOIN standard_chapters sc ON sc.id = cr.chapter_id
        JOIN standard_items si ON si.chapter_id = sc.id
        JOIN project_standard_items psi ON psi.standard_item_id = si.id AND psi.project_id = $1
        WHERE cr.project_id = $1 AND cr.user_id = $2
          AND si.standard_version_id = $3 AND psi.chapter_code_snapshot = $4
        LIMIT 1`, [ project.id, this.ctx.session.userId, this.ctx.params.standardVersionId, this.ctx.request.body?.chapterCode ]);
      if (!responsible.rowCount) this.ctx.throw(403, '仅项目管理员、全局管理员或章节负责人可发起章节证据匹配');
    }
    const job = await this.ctx.service.evidenceMatch.createChapterJob(
      project.id,
      this.ctx.params.standardVersionId,
      this.ctx.request.body?.chapterCode,
      this.ctx.session.userId,
    );
    this.ctx.runInBackground(async backgroundCtx => {
      await backgroundCtx.service.evidenceMatch.runJob(job.id);
    });
    this.ctx.body = { data: { id: job.id, status: job.status, totalCount: job.total_count } };
  }

  async status() {
    const project = this.ctx.state.currentProject;
    if (!project) this.ctx.throw(400, '请先选择项目');
    requireProject(this.ctx, project.id);
    const job = await this.ctx.service.evidenceMatch.findJob(project.id, this.ctx.params.jobId);
    const unresolved = job.status === 'completed'
      ? await this.ctx.service.evidenceMatch.listUnmatchedDescriptors(job.id)
      : [];
    this.ctx.body = {
      data: {
        id: job.id,
        status: job.status,
        chapterCode: job.chapter_code,
        totalCount: job.total_count,
        processedCount: job.processed_count,
        autoLinkedCount: job.auto_linked_count,
        ambiguousCount: job.ambiguous_count,
        unmatchedCount: job.unmatched_count,
        errorMessage: job.error_message,
        unresolved,
      },
    };
  }
}

module.exports = EvidenceMatchController;
