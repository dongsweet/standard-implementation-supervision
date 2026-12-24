'use strict';

const Controller = require('egg').Controller;
const { canManageProject, requireGlobalRead, requireGlobalWrite, requireProject } = require('../lib/authorization');
const { appendNotice } = require('../lib/redirectNotice');
const { friendlyAiError } = require('../lib/aiProvider');

class SupervisionDefinitionController extends Controller {
  globalReadAllowed() {
    return (this.ctx.state.capabilities || {}).globalRead === true;
  }

  supervisionScope() {
    if (this.globalReadAllowed()) {
      return {
        global: true,
        projectId: '',
        ownedChapterIds: [],
        canManageAllPlans: this.globalWriteAllowed(),
      };
    }
    const project = this.ctx.state.currentProject;
    if (!project) this.ctx.throw(403, '请先选择项目');
    requireProject(this.ctx, project.id);
    return {
      global: false,
      projectId: project.id,
      ownedChapterIds: this.ctx.state.responsibleChapterIds || [],
      canManageAllPlans: canManageProject(this.ctx.state.roles || [], project.id),
    };
  }

  async index() {
    const scope = this.supervisionScope();
    const data = await this.ctx.service.supervisionDefinition.list({
      ...this.ctx.query,
      projectId: scope.projectId,
    });
    const ownedChapters = new Set(scope.ownedChapterIds);
    data.definitions = data.definitions.map(definition => {
      const chapters = (definition.standard_items || []).map(item => String(item.chapterId || '')).filter(Boolean);
      return {
        ...definition,
        can_edit: definition.status === 'active' && (scope.canManageAllPlans
          || (chapters.length > 0 && chapters.every(chapterId => ownedChapters.has(chapterId)))),
      };
    });
    await this.ctx.render('supervision-definitions/index', {
      title: '检查方案',
      ...data,
      csrf: this.ctx.csrf,
      isGlobalPlanScope: scope.global,
      planProjectId: scope.projectId,
      canWritePlans: scope.canManageAllPlans || scope.ownedChapterIds.length > 0,
    });
  }

  async centerObjects() {
    const scope = this.supervisionScope();
    await this.ctx.render('supervision-center-objects/index', {
      title: '检查对象',
      ...await this.ctx.service.supervisionDefinition.listCenterObjects({
        ...this.ctx.query,
        projectId: scope.projectId,
      }),
      csrf: this.ctx.csrf,
      user: this.ctx.state.user,
      objectProjectId: scope.projectId,
    });
  }

  async centerObjectDedupeHistory() {
    requireGlobalRead(this.ctx);
    await this.ctx.render('supervision-center-objects/dedupe-history', {
      title: '检查对象去重复核历史',
      reviews: await this.ctx.service.supervisionDefinition.listCenterObjectReviews(),
      csrf: this.ctx.csrf,
      user: this.ctx.state.user,
    });
  }

  async centerObjectDedupe() {
    requireGlobalRead(this.ctx);
    const rawThreshold = this.ctx.query.threshold;
    const threshold = rawThreshold === undefined || rawThreshold === ''
      ? null
      : Number(rawThreshold);
    const scanned = this.ctx.query.run === '1' && Number.isFinite(threshold)
      && threshold >= 0 && threshold <= 1;
    const requestedFilter = String(this.ctx.query.filter || 'all');
    const filter = scanned && [ 'all', 'ai_duplicate', 'ai_excluded', 'ai_pending' ].includes(requestedFilter)
      ? requestedFilter
      : 'all';
    await this.ctx.render('supervision-center-objects/dedupe', {
      title: '检查对象去重',
      ...await this.ctx.service.supervisionDefinition.listCenterObjectDedupe({
        threshold: scanned ? threshold : null,
        scanned,
        filter,
      }),
      queryThreshold: threshold === null || !Number.isFinite(threshold)
        ? 0.6
        : threshold,
      csrf: this.ctx.csrf,
      user: this.ctx.state.user,
    });
  }

  async aiReviewCenterObject() {
    requireGlobalWrite(this.ctx);
    const payload = this.ctx.request.body || {};
    try {
      this.ctx.body = {
        data: await this.ctx.service.supervisionDefinition.aiReviewCenterObjectCandidate({
          centerName: payload.centerName,
          leftObjectName: payload.leftObjectName,
          rightObjectName: payload.rightObjectName,
        }),
      };
    } catch (error) {
      if (error.status || error.statusCode) throw error;
      const friendly = friendlyAiError(error, error.baseUrl);
      this.ctx.status = friendly.statusCode;
      this.ctx.body = { error: friendly.code, message: friendly.message };
      this.ctx.logger.warn('Center object AI review failed: %s (%s)', friendly.code, error.message);
    }
  }

  async aiScreenCenterObjects() {
    requireGlobalWrite(this.ctx);
    const threshold = Number(this.ctx.request.body?.threshold);
    if (!Number.isFinite(threshold) || threshold < 0 || threshold > 1) {
      this.ctx.throw(400, '名称相似度门限必须在 0 到 1 之间');
    }
    this.ctx.body = {
      data: await this.ctx.service.supervisionDefinition.aiScreenCenterObjectCandidates({
        limit: this.ctx.request.body?.batchSize || this.ctx.request.body?.limit || 4,
        threshold,
      }),
    };
  }

  async reviewCenterObject() {
    requireGlobalWrite(this.ctx);
    this.ctx.body = {
      data: await this.ctx.service.supervisionDefinition.reviewCenterObjectCandidate(
        this.ctx.request.body || {},
        this.ctx.session.userId
      ),
    };
  }

  async updateCenterObject() {
    requireGlobalWrite(this.ctx);
    this.ctx.body = {
      data: await this.ctx.service.supervisionDefinition.updateCenterObject(
        this.ctx.params.objectId, this.ctx.request.body || {}, this.ctx.session.userId
      ),
    };
  }

  async objectSplitPreview() {
    requireGlobalRead(this.ctx);
    this.ctx.body = {
      data: await this.ctx.service.supervisionDefinition.objectSplitPreview(this.ctx.params.objectId),
    };
  }

  async objectSplitDrafts() {
    requireGlobalRead(this.ctx);
    await this.ctx.render('supervision-center-objects/split-drafts', {
      title: '对象拆分草案',
      drafts: await this.ctx.service.supervisionDefinition.listObjectSplitDrafts(),
      canWrite: this.globalWriteAllowed(),
      csrf: this.ctx.csrf,
      user: this.ctx.state.user,
    });
  }

  async objectSplitDraft() {
    requireGlobalRead(this.ctx);
    const draft = await this.ctx.service.supervisionDefinition.objectSplitDraft(this.ctx.params.draftId);
    const preview = draft.status === 'draft'
      ? await this.ctx.service.supervisionDefinition.objectSplitPreview(draft.source_object_id)
      : { plans: [] };
    await this.ctx.render('supervision-center-objects/split-draft', {
      title: '拆分草案提交',
      draft,
      preview,
      canWrite: this.globalWriteAllowed(),
      csrf: this.ctx.csrf,
      user: this.ctx.state.user,
    });
  }

  globalWriteAllowed() {
    return (this.ctx.state.user?.roles || []).some(role =>
      !role.projectId && [ 'system_admin', 'security_admin' ].includes(role.code)
    );
  }

  async createObjectSplitDraft() {
    requireGlobalWrite(this.ctx);
    this.ctx.body = {
      data: await this.ctx.service.supervisionDefinition.saveObjectSplitDraft(
        this.ctx.params.objectId,
        this.ctx.request.body || {},
        this.ctx.session.userId
      ),
    };
  }

  async submitObjectSplitDraft() {
    requireGlobalWrite(this.ctx);
    this.ctx.body = {
      data: await this.ctx.service.supervisionDefinition.submitObjectSplitDraft(
        this.ctx.params.draftId,
        this.ctx.session.userId
      ),
    };
  }

  async mergeCenterObject() {
    requireGlobalWrite(this.ctx);
    this.ctx.body = {
      data: await this.ctx.service.supervisionDefinition.mergeCenterObject(
        this.ctx.params.objectId,
        this.ctx.request.body || {},
        this.ctx.session.userId
      ),
    };
  }

  async createCenterObjectCategory() {
    requireGlobalWrite(this.ctx);
    this.ctx.body = {
      data: await this.ctx.service.supervisionDefinition.createCenterObjectCategory(
        this.ctx.request.body || {}, this.ctx.session.userId
      ),
    };
  }

  async mergeCenterObjectCategory() {
    requireGlobalWrite(this.ctx);
    this.ctx.body = {
      data: await this.ctx.service.supervisionDefinition.mergeCenterObjectCategory(
        this.ctx.params.categoryId,
        this.ctx.request.body || {},
        this.ctx.session.userId
      ),
    };
  }

  async deleteCenterObjectCategory() {
    requireGlobalWrite(this.ctx);
    this.ctx.body = {
      data: await this.ctx.service.supervisionDefinition.deleteCenterObjectCategory(
        this.ctx.params.categoryId, this.ctx.session.userId
      ),
    };
  }

  async standardItemOptions() {
    const scope = this.supervisionScope();
    const requestedProjectId = String(this.ctx.query.projectId || '').trim();
    if (requestedProjectId && requestedProjectId !== scope.projectId) {
      this.ctx.throw(403, '无权搜索其他项目的标准项');
    }
    this.ctx.body = {
      data: await this.ctx.service.supervisionDefinition.searchStandardItemOptions(this.ctx.query.q, {
        projectId: scope.projectId,
        chapterIds: scope.canManageAllPlans ? [] : scope.ownedChapterIds,
      }),
    };
  }

  async requirePlanWrite(definitionId = '') {
    const scope = this.supervisionScope();
    if (!scope.canManageAllPlans && !scope.ownedChapterIds.length) {
      this.ctx.throw(403, '仅项目管理员或章节负责人可维护检查方案');
    }
    if (definitionId && !scope.canManageAllPlans) {
      const editable = await this.ctx.service.supervisionDefinition.canChapterOwnerEditDefinition(
        definitionId,
        scope.projectId,
        scope.ownedChapterIds,
      );
      if (!editable) this.ctx.throw(403, '只能维护本人负责章节的检查方案');
    }
    return scope;
  }

  async requirePlanStandardItems(payload, scope) {
    if (scope.global) return;
    const raw = Array.isArray(payload.standardItemIds)
      ? payload.standardItemIds
      : [ payload.standardItemIds ];
    const ids = [ ...new Set(raw.map(value => String(value || '').trim()).filter(Boolean)) ];
    const requestedProjectId = String(payload.projectId || '').trim();
    if (requestedProjectId && requestedProjectId !== scope.projectId) {
      this.ctx.throw(403, '无权维护其他项目的检查方案');
    }
    const allowed = await this.ctx.service.supervisionDefinition.standardItemsBelongToProjectChapters(
      scope.projectId,
      ids,
      scope.canManageAllPlans ? [] : scope.ownedChapterIds,
    );
    if (!allowed) this.ctx.throw(403, '关联标准项必须属于当前项目及本人负责章节');
  }

  async create() {
    const payload = this.ctx.request.body || {};
    const scope = await this.requirePlanWrite();
    await this.requirePlanStandardItems(payload, scope);
    await this.ctx.service.supervisionDefinition.create(payload, this.ctx.session.userId);
    this.ctx.redirect(appendNotice('/supervision-definitions', '监督定义已创建'));
  }

  async createFromJointCheck() {
    const payload = { ...(this.ctx.request.body || {}) };
    const definitionId = String(payload.definitionId || '').trim();
    const requestedReturnTo = String(payload.returnTo || '');
    const returnTo = requestedReturnTo.startsWith('/standard-joint-check/') && !requestedReturnTo.startsWith('//')
      ? requestedReturnTo
      : `/standard-joint-check/${this.ctx.params.standardVersionId}`;
    const scope = await this.requirePlanWrite(definitionId);
    await this.requirePlanStandardItems(payload, scope);

    // Enforce canonical supervision object convergence from Supervision Design.
    const matchedObject = await this.ctx.service.supervisionDefinition.findActiveCanonicalObjectByNameOrAlias(payload.objectName);
    if (matchedObject) {
      payload.objectName = matchedObject.canonical_name;
      if (!String(payload.objectCategory || '').trim() && matchedObject.object_category) {
        payload.objectCategory = matchedObject.object_category;
      }
    } else if (!this.globalWriteAllowed()) {
      this.ctx.redirect(appendNotice(
        returnTo,
        '检查对象必须从“检查对象”规范主数据中选择，不允许直接新建未归口对象；如需新增规范对象请联系系统/安全管理员。',
        { kind: 'modal' },
      ));
      return;
    }

    if (!definitionId) {
      const similar = await this.ctx.service.jointReview.checkSimilarPlansForDraft(payload);
      const confirmNewReason = String(payload.confirmNewReason || '').trim().slice(0, 500);
      if (similar.requiresConfirmation && !confirmNewReason) {
        const top = similar.matches[0];
        const planNo = top?.planNumber ? `#${String(top.planNumber).padStart(3, '0')}` : '已有方案';
        this.ctx.redirect(appendNotice(
          returnTo,
          `检测到高度相似的现有检查方案（${planNo} · ${top?.objectName || ''}），请优先直接“关联方案”复用；如确认无法复用，请填写新建理由后再提交。`,
          { kind: 'modal' },
        ));
        return;
      }
      if (confirmNewReason) {
        const baseNotes = String(payload.notes || '').trim();
        payload.notes = [ baseNotes, `【新建理由】${confirmNewReason}` ].filter(Boolean).join('\n').slice(0, 2000);
      }
    }

    if (definitionId) {
      await this.ctx.service.supervisionDefinition.update(
        definitionId,
        payload,
        this.ctx.session.userId,
        { projectId: scope.projectId },
      );
    } else {
      await this.ctx.service.supervisionDefinition.create(payload, this.ctx.session.userId);
    }

    const projectId = this.ctx.state.currentProject?.id || scope.projectId;
    const rawItemIds = Array.isArray(payload.standardItemIds)
      ? payload.standardItemIds
      : [ payload.standardItemIds ];
    const linkedItemIds = [ ...new Set(rawItemIds.map(id => String(id || '').trim()).filter(Boolean)) ];
    if (projectId && linkedItemIds.length) {
      await this.ctx.service.jointReview.saveItemSupervisionPolicies({
        projectId,
        standardItemIds: linkedItemIds,
        supervisionMode: 'required',
        confirmOnly: Boolean(definitionId),
        userId: this.ctx.session.userId,
      });
    }

    this.ctx.redirect(appendNotice(returnTo, definitionId ? '检查方案已更新' : '检查方案已新增并关联'));
  }

  async update() {
    const payload = this.ctx.request.body || {};
    const definitionId = this.ctx.params.definitionId;
    const scope = await this.requirePlanWrite(definitionId);
    await this.requirePlanStandardItems(payload, scope);
    await this.ctx.service.supervisionDefinition.update(
      definitionId,
      payload,
      this.ctx.session.userId,
      { projectId: scope.projectId },
    );
    this.ctx.redirect('/supervision-definitions');
  }
}

module.exports = SupervisionDefinitionController;
