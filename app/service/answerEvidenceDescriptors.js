'use strict';

const Service = require('egg').Service;
const { AnswerEvidenceDescriptorRepository } = require('../repository/answerEvidenceDescriptors');
const { createEvidenceMatcher, DEFAULT_LIMIT } = require('../lib/evidenceQuickMatch');
const { groupChapterDescriptors } = require('../lib/evidenceDescriptorGroups');

function normalizeDescriptorIds(value) {
  return [ ...new Set((Array.isArray(value) ? value : [])
    .map(item => String(item || '').trim())
    .filter(Boolean)) ];
}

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
    const groups = groupChapterDescriptors(descriptors);
    return {
      groups,
      descriptorCount: descriptors.length,
      groupCount: groups.length,
    };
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

  async link(projectId, descriptorId, evidenceId, actorId, descriptorIds = []) {
    const groupIds = normalizeDescriptorIds(descriptorIds);
    try {
      if (String(evidenceId).startsWith('folder:')) {
        return await this.repository.linkFolder({
          projectId, descriptorId,
          folderCategoryId: String(evidenceId).slice('folder:'.length), actorId,
          descriptorIds: groupIds,
        });
      }
      return await this.repository.link({
        projectId, descriptorId, evidenceId, actorId, descriptorIds: groupIds,
      });
    } catch (error) {
      if (error.code === 'EVIDENCE_NOT_AVAILABLE') this.ctx.throw(409, error.message);
      if (error.code === 'DESCRIPTOR_NOT_FOUND') this.ctx.throw(404, error.message);
      if (error.code === 'FOLDER_NOT_AVAILABLE') this.ctx.throw(409, error.message);
      throw error;
    }
  }

  async unlink(projectId, descriptorId, descriptorIds = []) {
    const groupIds = normalizeDescriptorIds(descriptorIds);
    if (groupIds.length) {
      return this.repository.unlinkMany({ projectId, descriptorId, descriptorIds: groupIds });
    }
    return this.repository.unlink({ projectId, descriptorId });
  }
}

module.exports = AnswerEvidenceDescriptorService;
