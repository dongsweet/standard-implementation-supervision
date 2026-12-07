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

  async chapter(projectId, standardVersionId, chapterCode) {
    return this.repository.chapterDescriptors({ projectId, standardVersionId, chapterCode });
  }

  async suggestions(projectId, descriptorId) {
    const [ files, folders ] = await Promise.all([
      this.repository.suggestions(projectId, descriptorId),
      this.repository.folderSuggestions(projectId, descriptorId),
    ]);
    const suggestions = [ ...folders, ...files ]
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
