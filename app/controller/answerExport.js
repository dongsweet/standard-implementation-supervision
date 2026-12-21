'use strict';

const Controller = require('egg').Controller;
const { requireProject } = require('../lib/authorization');
const { sanitizeFileName } = require('../lib/answerExport');

function requestedChapterCodes(body = {}) {
  const raw = body.chapterCodes;
  if (Array.isArray(raw)) return raw.map(value => String(value || '').trim()).filter(Boolean);
  return String(raw || '').split(',').map(value => value.trim()).filter(Boolean);
}

function projectFileLabel(project) {
  return sanitizeFileName([
    String(project?.project_name || '').trim(),
    String(project?.standard_code || '').trim(),
  ].filter(Boolean).join('-') || '应答导出', '应答导出');
}

class AnswerExportController extends Controller {
  async requireChapterContext() {
    const project = this.ctx.state.currentProject;
    if (!project) this.ctx.throw(400, '请先选择项目');
    requireProject(this.ctx, project.id);
    const standardVersionId = String(this.ctx.params.standardVersionId || '');
    const info = await this.ctx.service.answerExport.repository.getVersionInfo({
      projectId: project.id,
      standardVersionId,
    });
    if (!info) this.ctx.throw(404, '项目规范不存在');
    return { project, standardVersionId, info };
  }

  async requireBranchContext() {
    const project = this.ctx.state.currentProject;
    if (!project) this.ctx.throw(400, '请先选择项目');
    requireProject(this.ctx, project.id);
    const standardVersionId = String(this.ctx.params.standardVersionId || '');
    const branchId = String(this.ctx.params.branchId || '');
    const branch = await this.ctx.service.projectBranchAnswer.getBranch(project.id, branchId);
    if (!branch) this.ctx.throw(404, '分支机构未纳入当前项目');
    if (!await this.ctx.service.projectBranchAnswer.projectHasVersion(project.id, standardVersionId)) {
      this.ctx.throw(404, '规范版本未纳入当前项目');
    }
    return { project, standardVersionId, branchId, branch };
  }

  async prepare(mode) {
    const context = mode === 'branch'
      ? await this.requireBranchContext()
      : await this.requireChapterContext();
    const chapterCodes = requestedChapterCodes(this.ctx.request.body || {});
    if (!chapterCodes.length) this.ctx.throw(400, '请至少选择一个章节');
    return { ...context, chapterCodes };
  }

  async chapterExcel() {
    await this.downloadExcel('chapter');
  }

  async chapterArchive() {
    await this.downloadArchive('chapter');
  }

  async branchExcel() {
    await this.downloadExcel('branch');
  }

  async branchArchive() {
    await this.downloadArchive('branch');
  }

  async downloadExcel(mode) {
    const { project, standardVersionId, chapterCodes, branch, info } = await this.prepare(mode);
    const result = await this.ctx.service.answerExport.buildWorkbook({
      projectId: project.id,
      standardVersionId,
      chapterCodes,
      branchId: branch?.id || null,
      mode,
      branch,
    });
    const chapterLabel = result.chapters.map(chapter => sanitizeFileName(chapter.code, '章节')).join('-');
    const scope = branch ? `${sanitizeFileName(branch.name, '分支')}-` : '';
    const filename = `${projectFileLabel(info)}-${scope}${chapterLabel}-应答.xlsx`;
    this.ctx.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    this.ctx.set('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`);
    this.ctx.set('X-Content-Type-Options', 'nosniff');
    this.ctx.body = result.buffer;
    await this.recordAudit(mode, 'answer_export_excel', project, chapterCodes, branch, result);
  }

  async downloadArchive(mode) {
    const { project, standardVersionId, chapterCodes, branch, info } = await this.prepare(mode);
    const result = await this.ctx.service.answerExport.buildArchive({
      projectId: project.id,
      standardVersionId,
      chapterCodes,
      branchId: branch?.id || null,
      mode,
      branch,
    });
    const chapterLabel = result.chapters.map(chapter => sanitizeFileName(chapter.code, '章节')).join('-');
    const scope = branch ? `${sanitizeFileName(branch.name, '分支')}-` : '';
    const filename = `${projectFileLabel(info)}-${scope}${chapterLabel}-应答及证据.tar.gz`;
    const ascii = filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
    this.ctx.set('Content-Type', 'application/gzip');
    this.ctx.set('X-Content-Type-Options', 'nosniff');
    this.ctx.set(
      'Content-Disposition',
      `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
    );
    this.ctx.body = result.stream;
    await this.recordAudit(mode, 'answer_export_archive', project, chapterCodes, branch, result);
  }

  async recordAudit(mode, action, project, chapterCodes, branch, result) {
    try {
      await this.ctx.service.answerExport.recordExportAudit({
        action,
        projectId: project.id,
        actorId: this.ctx.session.userId,
        metadata: {
          mode,
          chapterCodes,
          chapters: result.chapters.map(chapter => ({ code: chapter.code, name: chapter.name })),
          branchId: branch?.id || null,
          branchName: branch?.name || null,
          itemCount: result.items.length,
          fileCount: result.items.reduce((sum, item) => sum + (item.files?.length || 0), 0),
          missingCount: result.items.reduce((sum, item) => sum + (item.missing?.length || 0), 0),
        },
      });
    } catch (_) {
      // 导出审计写入失败不应影响文件下载。
    }
  }
}

module.exports = AnswerExportController;
