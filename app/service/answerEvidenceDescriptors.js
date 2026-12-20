'use strict';

const Service = require('egg').Service;
const { AnswerEvidenceDescriptorRepository } = require('../repository/answerEvidenceDescriptors');
const { createEvidenceMatcher, DEFAULT_LIMIT } = require('../lib/evidenceQuickMatch');

class AnswerEvidenceDescriptorService extends Service {
  get repository() {
    return new AnswerEvidenceDescriptorRepository(this.ctx.app.db);
  }

  async listForAnswers(projectId, answerIds) {
    return this.repository.linkedDescriptors(projectId, answerIds.filter(Boolean));
  }

  async chapter(projectId, standardVersionId, chapterCode, branchId = null) {
    const descriptors = await this.repository.quickMatchDescriptors({
      projectId, standardVersionId, chapterCode, branchId,
    });
    if (!descriptors.length) return { descriptors: [], candidateCount: 0 };
    const candidates = await this.repository.matchCandidates(projectId);
    if (!candidates.length) return { descriptors, candidateCount: 0 };
    const matcher = createEvidenceMatcher(candidates);
    const recommendationCache = new Map();
    const rows = descriptors.map(descriptor => {
      const cacheKey = [
        descriptor.normalized_value || '',
        descriptor.normalized_title || '',
        descriptor.evidence_code || '',
      ].join('|');
      let recommendations = recommendationCache.get(cacheKey);
      if (!recommendations) {
        recommendations = matcher.recommend(descriptor, { limit: DEFAULT_LIMIT + 1 });
        recommendationCache.set(cacheKey, recommendations);
      }
      const filtered = descriptor.evidence_id
        ? recommendations.filter(item => String(item.id) !== String(descriptor.evidence_id))
        : recommendations;
      return { ...descriptor, recommendations: filtered.slice(0, DEFAULT_LIMIT) };
    });
    return { descriptors: rows, candidateCount: matcher.candidateCount };
  }

  async suggestions(projectId, descriptorId) {
    const [ files, folders ] = await Promise.all([
      this.repository.suggestions(projectId, descriptorId),
      this.repository.folderSuggestions(projectId, descriptorId),
    ]);
    let suggestions = [ ...folders, ...files ]
      .sort((left, right) => Number(right.score || 0) - Number(left.score || 0));
    if (suggestions.length < DEFAULT_LIMIT + 3) {
      const descriptor = await this.repository.matchDescriptor(projectId, descriptorId);
      if (descriptor) {
        const candidates = await this.repository.matchCandidates(projectId);
        const matcher = createEvidenceMatcher(candidates);
        const knownIds = new Set(suggestions.map(item => String(item.id)));
        const fuzzy = matcher.recommend(descriptor, { limit: DEFAULT_LIMIT + 3 })
          .filter(item => !knownIds.has(String(item.id)))
          .map(item => ({ ...item, target_type: 'file' }));
        suggestions = [ ...suggestions, ...fuzzy ].slice(0, DEFAULT_LIMIT + 3);
      }
    }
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
