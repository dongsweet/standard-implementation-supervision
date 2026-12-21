'use strict';

const zlib = require('node:zlib');
const Service = require('egg').Service;
const { AnswerExportRepository } = require('../repository/answerExport');
const { createTarStream } = require('../lib/tarArchive');
const {
  buildAnswerArchiveEntries,
  buildAnswerWorkbook,
  buildInstructionText,
  evidenceExportFilename,
} = require('../lib/answerExport');

class AnswerExportService extends Service {
  get repository() {
    return new AnswerExportRepository(this.ctx.app.db);
  }

  async listChapters(projectId, standardVersionId, branchId = null) {
    return this.repository.listChapters({ projectId, standardVersionId, branchId });
  }

  normalizeSelectedChapters(chapters, requestedCodes) {
    const requested = new Set((Array.isArray(requestedCodes) ? requestedCodes : [])
      .map(code => String(code || '').trim()).filter(Boolean));
    const selected = chapters.filter(chapter => requested.has(String(chapter.code)));
    return { selected, invalidCodes: [ ...requested ].filter(code => !chapters.some(chapter => String(chapter.code) === code)) };
  }

  async collect({ projectId, standardVersionId, chapterCodes, branchId = null }) {
    const chapters = await this.repository.listChapters({ projectId, standardVersionId, branchId });
    const { selected, invalidCodes } = this.normalizeSelectedChapters(chapters, chapterCodes);
    if (invalidCodes.length) this.ctx.throw(400, `未找到章节：${invalidCodes.join('、')}`);
    if (!selected.length) this.ctx.throw(400, '请至少选择一个章节');
    const items = await this.repository.listItems({
      projectId,
      standardVersionId,
      chapterCodes: selected.map(chapter => chapter.code),
      branchId,
    });
    const descriptors = await this.repository.listAnswerDescriptors({
      projectId,
      answerIds: items.map(item => item.answer_id).filter(Boolean),
    });
    const descriptorsByAnswer = new Map();
    for (const descriptor of descriptors) {
      if (!descriptorsByAnswer.has(descriptor.answer_id)) descriptorsByAnswer.set(descriptor.answer_id, []);
      descriptorsByAnswer.get(descriptor.answer_id).push(descriptor);
    }

    const fileIds = [];
    const folderIds = [];
    for (const descriptor of descriptors) {
      if (descriptor.evidence_id) fileIds.push(descriptor.evidence_id);
      if (descriptor.evidence_category_id) folderIds.push(descriptor.evidence_category_id);
    }
    const pinnedVersionIds = descriptors
      .map(descriptor => descriptor.evidence_version_id)
      .filter(Boolean);
    const [ directFiles, folderFiles ] = await Promise.all([
      this.repository.listEvidenceFiles({ projectId, evidenceIds: fileIds, pinnedVersionIds }),
      this.repository.listFilesByCategory({ projectId, categoryIds: folderIds }),
    ]);
    const directByEvidence = new Map(directFiles.map(file => [ file.evidence_id, file ]));
    const folderFilesByRoot = new Map();
    for (const file of folderFiles) {
      if (!folderFilesByRoot.has(file.root_id)) folderFilesByRoot.set(file.root_id, []);
      folderFilesByRoot.get(file.root_id).push(file);
    }

    for (const item of items) {
      const itemDescriptors = descriptorsByAnswer.get(item.answer_id) || [];
      item.evidence_descriptors = itemDescriptors;
      const files = [];
      const missing = [];
      const seen = new Set();
      for (const descriptor of itemDescriptors) {
        if (descriptor.evidence_id) {
          const file = directByEvidence.get(descriptor.evidence_id);
          if (file) {
            const key = file.version_id || file.storage_key;
            if (!seen.has(key)) {
              seen.add(key);
              files.push(file);
            }
          } else if (descriptor.evidence_id) {
            missing.push(`${descriptor.value || descriptor.evidence_name || '证据'}（证据文件不存在或不可读取）`);
          }
          continue;
        }
        if (descriptor.evidence_category_id) {
          const folderFiles = folderFilesByRoot.get(descriptor.evidence_category_id) || [];
          if (!folderFiles.length) {
            missing.push(`${descriptor.value || descriptor.folder_name || '证据目录'}（目录为空或文件不可读取）`);
            continue;
          }
          for (const file of folderFiles) {
            const key = file.version_id || file.storage_key;
            if (seen.has(key)) continue;
            seen.add(key);
            files.push(file);
          }
          continue;
        }
        // 未关联的文件描述符给出提示，但不会中断导出。
        if (descriptor.value) missing.push(`${descriptor.value}（尚未关联证据）`);
      }
      if (!itemDescriptors.length && String(item.actual_evidence || '').trim()) {
        missing.push(`${String(item.actual_evidence).trim()}（仅有文字描述，未关联证据）`);
      }
      item.files = files.map(file => ({
        evidenceId: file.evidence_id,
        versionId: file.version_id,
        name: evidenceExportFilename(file.name, file.original_filename),
        sha256: file.sha256,
        sizeBytes: Number(file.size_bytes || 0),
        storageDriver: file.storage_driver,
        storageBucket: file.storage_bucket,
        storageKey: file.storage_key,
      }));
      item.missing = missing;
    }
    return { chapters: selected, items };
  }

  async buildArchive({ projectId, standardVersionId, chapterCodes, branchId = null, mode = 'chapter', branch = null }) {
    const project = await this.repository.getVersionInfo({ projectId, standardVersionId });
    if (!project) this.ctx.throw(404, '项目规范不存在');
    const { chapters, items } = await this.collect({ projectId, standardVersionId, chapterCodes, branchId });
    const workbook = await buildAnswerWorkbook({ mode, project, branch, chapters, items });
    const instructionText = buildInstructionText({ project, branch, chapters, items });
    const storage = this.ctx.service.storage;
    const providers = new Map();
    const openFile = async file => {
      const key = `${file.storageDriver}:${file.storageBucket || ''}`;
      if (!providers.has(key)) {
        providers.set(key, await storage.createProvider({
          driver: file.storageDriver,
          s3Bucket: file.storageBucket || undefined,
        }));
      }
      return providers.get(key).createReadStream(file.storageKey);
    };
    const entries = buildAnswerArchiveEntries({
      workbookBuffer: workbook,
      instructionText,
      items,
      openFile,
    });
    const tar = createTarStream(entries);
    const gzip = zlib.createGzip({ level: 6 });
    // 注意：出错时销毁两层流，避免连接一直悬挂。
    tar.on('error', error => gzip.destroy(error));
    return {
      stream: tar.pipe(gzip),
      chapters,
      items,
      workbook,
    };
  }

  async buildWorkbook({ projectId, standardVersionId, chapterCodes, branchId = null, mode = 'chapter', branch = null }) {
    const project = await this.repository.getVersionInfo({ projectId, standardVersionId });
    if (!project) this.ctx.throw(404, '项目规范不存在');
    const { chapters, items } = await this.collect({ projectId, standardVersionId, chapterCodes, branchId });
    return {
      buffer: await buildAnswerWorkbook({ mode, project, branch, chapters, items }),
      chapters,
      items,
    };
  }

  async recordExportAudit({ action, projectId, actorId, metadata }) {
    await this.ctx.app.db.query(`
      INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
      VALUES ($1, $2, 'answer_export', $3, $4::jsonb)`, [
      actorId || null,
      action,
      projectId,
      JSON.stringify(metadata || {}),
    ]);
  }
}

module.exports = AnswerExportService;
