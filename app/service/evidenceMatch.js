'use strict';

const Service = require('egg').Service;
const EvidenceMatchRepository = require('../repository/evidenceMatch');

class EvidenceMatchService extends Service {
  get repository() {
    return new EvidenceMatchRepository(this.ctx.app.db);
  }

  async createChapterJob(projectId, standardVersionId, chapterCode, actorId) {
    const normalizedChapter = String(chapterCode || '').trim();
    if (!normalizedChapter) this.ctx.throw(400, '章节编号不能为空');
    try {
      const job = await this.repository.createJob({
        projectId, standardVersionId, chapterCode: normalizedChapter, createdBy: actorId,
      });
      if (!job || Number(job.total_count) === 0) this.ctx.throw(404, '当前章节没有可匹配的证据描述');
      return job;
    } catch (error) {
      if (error.code === '23505') this.ctx.throw(409, '该章节已有证据匹配任务正在运行');
      throw error;
    }
  }

  async findJob(projectId, jobId) {
    const job = await this.repository.findJob(projectId, jobId);
    if (!job) this.ctx.throw(404, '证据匹配任务不存在');
    return job;
  }

  async runJob(jobId) {
    const job = await this.repository.claimJob(jobId);
    if (!job) return null;
    try {
      const descriptorIds = await this.repository.descriptorIds(job);
      let linked = 0;
      let ambiguous = 0;
      let unmatched = 0;
      for (let offset = 0; offset < descriptorIds.length; offset += 200) {
        const chunk = descriptorIds.slice(offset, offset + 200);
        const matches = await this.repository.exactMatches(job.project_id, chunk);
        const byDescriptor = new Map(matches.map(row => [ String(row.descriptor_id), row ]));
        const chunkLinked = await this.repository.applyExactMatches(matches);
        await this.repository.markAmbiguous(matches
          .filter(row => Number(row.match_count) > 1)
          .map(row => row.descriptor_id));
        linked += chunkLinked;
        for (const descriptorId of chunk) {
          const match = byDescriptor.get(String(descriptorId));
          if (!match) unmatched += 1;
          else if (Number(match.match_count) > 1) ambiguous += 1;
        }
        await this.repository.updateProgress(job.id, {
          processed: Math.min(offset + chunk.length, descriptorIds.length),
          linked, ambiguous, unmatched,
        });
      }
      return this.repository.completeJob(job.id, {
        processed: descriptorIds.length, linked, ambiguous, unmatched,
      });
    } catch (error) {
      await this.repository.failJob(job.id, error);
      throw error;
    }
  }
}

module.exports = EvidenceMatchService;
