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
    return this.repository.suggestState(projectId, descriptorId);
  }

  async link(projectId, descriptorId, evidenceId, actorId) {
    try {
      return await this.repository.link({ projectId, descriptorId, evidenceId, actorId });
    } catch (error) {
      if (error.code === 'EVIDENCE_NOT_AVAILABLE') this.ctx.throw(409, error.message);
      if (error.code === 'DESCRIPTOR_NOT_FOUND') this.ctx.throw(404, error.message);
      throw error;
    }
  }

  async unlink(projectId, descriptorId) {
    return this.repository.unlink({ projectId, descriptorId });
  }
}

module.exports = AnswerEvidenceDescriptorService;
