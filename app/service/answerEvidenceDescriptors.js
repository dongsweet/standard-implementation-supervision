'use strict';

const Service = require('egg').Service;
const { AnswerEvidenceDescriptorRepository } = require('../repository/answerEvidenceDescriptors');

class AnswerEvidenceDescriptorService extends Service {
  get repository() {
    return new AnswerEvidenceDescriptorRepository(this.ctx.app.db);
  }

  async listForAnswers(projectId, answerIds) {
    return this.repository.linkedDescriptors(projectId, answerIds.filter(Boolean));
  }

  async suggestions(projectId, descriptorId) {
    const [ files, packages, folders ] = await Promise.all([
      this.repository.suggestions(projectId, descriptorId),
      this.ctx.service.evidencePackage.packageSuggestions(projectId, descriptorId),
      this.repository.folderSuggestions(projectId, descriptorId),
    ]);
    const packageCandidates = packages.map(item => ({
      id: `package:${item.id}`,
      target_type: 'package',
      package_version_id: item.id,
      name: item.name,
      topic: `${item.branch_name} · 文件夹包`,
      status: 'active',
      original_filename: `${item.file_count} 个文件`,
      score: item.score,
    }));
    const suggestions = [ ...folders, ...packageCandidates, ...files ]
      .sort((left, right) => Number(right.score || 0) - Number(left.score || 0));
    const state = await this.repository.setSuggestionState(
      projectId,
      descriptorId,
      suggestions.length,
    );
    return { state, suggestions };
  }

  async link(projectId, descriptorId, evidenceId, actorId) {
    try {
      if (String(evidenceId).startsWith('package:')) {
        return await this.ctx.service.evidencePackage.linkDescriptor(
          projectId,
          descriptorId,
          String(evidenceId).slice('package:'.length),
          actorId,
        );
      }
      if (String(evidenceId).startsWith('folder:')) {
        return await this.repository.linkFolder({
          projectId, descriptorId,
          folderCategoryId: String(evidenceId).slice('folder:'.length), actorId,
        });
      }
      return await this.repository.link({ projectId, descriptorId, evidenceId, actorId });
    } catch (error) {
      if (error.code === 'EVIDENCE_NOT_AVAILABLE') this.ctx.throw(409, error.message);
      if (error.code === 'DESCRIPTOR_NOT_FOUND') this.ctx.throw(404, error.message);
      if (error.code === 'FOLDER_NOT_AVAILABLE') this.ctx.throw(409, error.message);
      throw error;
    }
  }

  async unlink(projectId, descriptorId) {
    return this.repository.unlink({ projectId, descriptorId });
  }
}

module.exports = AnswerEvidenceDescriptorService;
