'use strict';

const Controller = require('egg').Controller;
const { appendNotice } = require('../lib/redirectNotice');
const {
  categoryDisplayCode,
  categoryDisplayTitle,
  categoryPathLabel,
} = require('../lib/evidenceCategoryTree');
const { parseByteRange } = require('../lib/httpRange');
const {
  moveEvidenceTargets,
  moveFolderTargets,
} = require('../lib/evidenceDirectoryTree');
const {
  inheritedReferenceScope,
  visibleFolderChildren,
} = require('../lib/evidenceVirtualFolders');
function safeReturnTo(value, fallback = '/evidence') {
  const target = String(value || '');
  return target.startsWith('/evidence') && !target.startsWith('//') ? target : fallback;
}
function wantsJson(ctx) {
  return String(ctx.get('accept') || '').includes('application/json') || ctx.query.format === 'json';
}

class EvidenceController extends Controller {
  async index() {
    const project = this.ctx.state.currentProject;
    if (!project) {
      await this.ctx.render('projects/overview-empty', { title: '证据材料', csrf: this.ctx.csrf });
      return;
    }
    const categories = await this.ctx.service.evidence.categories(project.id);
    const centerResult = await this.ctx.app.db.query(`
      SELECT cc.id, cc.name, cc.short_name, cc.code
      FROM project_cloud_centers pcc JOIN cloud_centers cc ON cc.id = pcc.cloud_center_id
      WHERE pcc.project_id = $1 ORDER BY cc.name`, [ project.id ]);
    const categoryId = String(this.ctx.query.categoryId || '');
    const selectedCategory = categories.find(category => category.id === categoryId) || null;
    const requestedPeriod = String(this.ctx.query.period || '');
    const periodMatch = requestedPeriod.match(/^(20\d{2})/);
    const categoryIsPeriodic = selectedCategory?.is_periodic === true;
    const year = selectedCategory && categoryIsPeriodic
      ? String(this.ctx.query.year || periodMatch?.[1] || '')
      : '';
    const period = selectedCategory && categoryIsPeriodic
      && (requestedPeriod === 'baseline' || /^20\d{2}(?:-(?:0[1-9]|1[0-2]|Q[1-4]))?$/.test(requestedPeriod))
      ? requestedPeriod
      : '';
    const search = String(this.ctx.query.search || '');
    const status = String(this.ctx.query.status || '');
    const scope = String(this.ctx.query.scope || '') === 'all' ? 'all' : 'current';
    const branchId = String(this.ctx.query.branchId || '').trim();
    const searchCategoryId = String(this.ctx.query.searchCategoryId || '').trim();
    const confidentiality = String(this.ctx.query.confidentiality || '').trim();
    const candidateEligibleRaw = String(this.ctx.query.candidateEligible || '').trim();
    const candidateEligible = candidateEligibleRaw === 'true'
      ? true
      : (candidateEligibleRaw === 'false' ? false : null);
    const updatedFrom = String(this.ctx.query.updatedFrom || '').trim();
    const updatedTo = String(this.ctx.query.updatedTo || '').trim();
    const periodExact = String(this.ctx.query.periodExact || '').trim();
    const periodFrom = String(this.ctx.query.periodFrom || '').trim();
    const periodTo = String(this.ctx.query.periodTo || '').trim();
    const sortBy = String(this.ctx.query.sortBy || 'name').trim();
    const sortDirection = String(this.ctx.query.sortDirection || 'asc').trim().toLowerCase() === 'desc' ? 'desc' : 'asc';
    const advancedOpen = Boolean(branchId || searchCategoryId || confidentiality
      || candidateEligibleRaw || updatedFrom || updatedTo || periodExact || periodFrom || periodTo);
    const childCategories = visibleFolderChildren(categories, selectedCategory?.id || null);
    const selectedPath = selectedCategory
      ? String(selectedCategory.path_ids || '').replace(/[{}]/g, '').split(',').filter(Boolean)
      : [];
    const categoryPath = selectedPath.map(id => categories.find(category => category.id === id)).filter(Boolean);
    const result = await this.ctx.service.evidence.list(project.id, {
      ...this.ctx.query,
      categoryId: selectedCategory?.id || '',
      rootOnly: !selectedCategory && scope !== 'all',
      fileOnly: true,
      scope,
      branchId,
      searchCategoryId,
      confidentiality,
      candidateEligible,
      updatedFrom,
      updatedTo,
      periodExact,
      periodFrom,
      periodTo,
      year,
      period,
      sortBy,
      sortDirection,
    });

    const selectedReferenceScope = inheritedReferenceScope(categories, selectedCategory?.id || null);
    const selectedCategoryView = selectedCategory ? {
      ...selectedCategory,
      effective_reference_visibility: selectedReferenceScope.visibility,
      effective_reference_cloud_center_ids: selectedReferenceScope.cloudCenterIds,
    } : null;
    const allChildCategories = childCategories.map(category => ({
      ...category,
      effective_reference_visibility: inheritedReferenceScope(categories, category.id).visibility,
      effective_reference_cloud_center_ids: inheritedReferenceScope(categories, category.id).cloudCenterIds,
    }));
    await this.ctx.render('evidence/index', {
      title: `证据材料 · ${project.name}`,
      project,
      ...result,
      filters: {
        search, status, categoryId: selectedCategory?.id || '', year, period,
        scope, branchId, searchCategoryId, confidentiality,
        candidateEligible: candidateEligibleRaw,
        updatedFrom, updatedTo, periodExact, periodFrom, periodTo,
        sortBy: result.sortBy, sortDirection: result.sortDirection,
      },
      advancedOpen,
      categories,
      evidenceCenters: centerResult.rows,
      selectedCategory: selectedCategoryView,
      selectedCategoryLabel: selectedCategory?.is_virtual ? '<虚拟目录>' : categoryPathLabel(selectedCategory),
      categoryPath,
      childCategories: allChildCategories,
      categoryDisplayCode,
      categoryDisplayTitle,
      inheritedReferenceScope: selectedReferenceScope,
      selectedYear: year,
      selectedPeriod: period,
      browseMode: selectedCategory || scope === 'all' ? 'records' : 'categories',
      listMode: true,
      canContribute: this.ctx.service.evidence.canContribute(project.id),
      canReview: this.ctx.service.evidence.canReview(project.id),
      inboxMode: false,
      csrf: this.ctx.csrf,
    });
  }

  async inbox() {
    const project = this.ctx.state.currentProject;
    if (!project) {
      await this.ctx.render('projects/overview-empty', { title: '证据待审核', csrf: this.ctx.csrf });
      return;
    }
    const categories = await this.ctx.service.evidence.categories(project.id);
    const centerResult = await this.ctx.app.db.query(`
      SELECT cc.id, cc.name, cc.short_name, cc.code
      FROM project_cloud_centers pcc JOIN cloud_centers cc ON cc.id = pcc.cloud_center_id
      WHERE pcc.project_id = $1 ORDER BY cc.name`, [ project.id ]);
    const categoryId = String(this.ctx.query.categoryId || '');
    const selectedCategory = categories.find(category => category.id === categoryId) || null;
    const result = await this.ctx.service.evidence.list(project.id, {
      ...this.ctx.query,
      categoryId: selectedCategory?.id || '',
      fileOnly: true,
      status: 'pending_review',
    });
    await this.ctx.render('evidence/index', {
      title: `证据待审核 · ${project.name}`,
      project,
      ...result,
      filters: {
        search: String(this.ctx.query.search || ''),
        status: 'pending_review',
        categoryId: selectedCategory?.id || '',
        year: '',
        period: '',
      },
      categories,
      evidenceCenters: centerResult.rows,
      selectedCategory,
      selectedCategoryLabel: categoryPathLabel(selectedCategory),
      categoryPath: [],
      childCategories: [],
      selectedYear: '',
      selectedPeriod: '',
      browseMode: 'records',
      listMode: true,
      canContribute: this.ctx.service.evidence.canContribute(project.id),
      canReview: this.ctx.service.evidence.canReview(project.id),
      inboxMode: true,
      csrf: this.ctx.csrf,
    });
  }

  async upload() {
    const project = this.ctx.state.currentProject;
    if (!project) this.ctx.throw(400, '请先选择项目');
    const returnTo = safeReturnTo(this.ctx.request.body?.returnTo);
    try {
      const file = (this.ctx.request.files || []).find(item => item.fieldname === 'file');
      const evidence = await this.ctx.service.evidence.upload(
        project.id,
        file,
        this.ctx.request.body || {},
        this.ctx.session.userId
      );
      if (wantsJson(this.ctx)) {
        this.ctx.body = {
          data: {
            id: evidence.id,
            name: evidence.name,
            code: evidence.code || null,
          },
        };
        return;
      }
      this.ctx.redirect(appendNotice(returnTo, '证据已上传，等待审核'));
    } catch (error) {
      if (error.status === 400 || error.status === 409) {
        if (wantsJson(this.ctx)) {
          this.ctx.status = error.status;
          this.ctx.body = { message: '证据上传失败：' + error.message };
          return;
        }
        this.ctx.redirect(appendNotice(returnTo, '证据上传失败：' + error.message, { kind: 'modal' }));
        return;
      }
      throw error;
    } finally {
      await this.ctx.cleanupRequestFiles();
    }
  }

  async replaceFile() {
    const project = this.ctx.state.currentProject;
    if (!project) this.ctx.throw(400, '请先选择项目');
    const body = this.ctx.request.body || {};
    try {
      const file = (this.ctx.request.files || []).find(item => item.fieldname === 'file');
      await this.ctx.service.evidence.replaceFile(
        project.id,
        this.ctx.params.evidenceId,
        file,
        this.ctx.session.userId
      );
      this.ctx.redirect(appendNotice(safeReturnTo(body.returnTo), '证据文件已替换，等待审核'));
    } catch (error) {
      if (error.status === 400 || error.status === 404 || error.status === 409) {
        this.ctx.redirect(appendNotice(
          safeReturnTo(body.returnTo),
          '证据文件替换失败：' + error.message,
          { kind: 'modal' }
        ));
        return;
      }
      throw error;
    } finally {
      await this.ctx.cleanupRequestFiles();
    }
  }

  async review() {
    const project = this.ctx.state.currentProject;
    if (!project) this.ctx.throw(400, '请先选择项目');
    const status = String((this.ctx.request.body || {}).status || '');
    const returnTo = safeReturnTo(this.ctx.request.body?.returnTo, '/evidence/inbox');
    try {
      await this.ctx.service.evidence.review(
        project.id,
        this.ctx.params.evidenceId,
        status,
        this.ctx.session.userId
      );
      const message = status === 'active'
        ? '证据审核通过'
        : (status === 'pending_review' ? '证据已重新提交审核' : '证据已驳回');
      this.ctx.redirect(appendNotice(returnTo, message));
    } catch (error) {
      if (error.status === 400 || error.status === 404 || error.status === 409) {
        this.ctx.redirect(appendNotice(returnTo, '证据审核失败：' + error.message, { kind: 'modal' }));
        return;
      }
      throw error;
    }
  }

  async createCategory() {
    const project = this.ctx.state.currentProject;
    if (!project) this.ctx.throw(400, '请先选择项目');
    const body = this.ctx.request.body || {};
    try {
      const category = await this.ctx.service.evidence.createCategory(
        project.id,
        body,
        this.ctx.session.userId
      );
      this.ctx.redirect(appendNotice(safeReturnTo(body.returnTo), '目录已创建'));
    } catch (error) {
      if (error.status === 400 || error.status === 409) {
        this.ctx.redirect(appendNotice(
          safeReturnTo(body.returnTo),
          '目录创建失败：' + error.message,
          { kind: 'modal' }
        ));
        return;
      }
      throw error;
    }
  }

  async createBranchCategories() {
    const project = this.ctx.state.currentProject;
    if (!project) this.ctx.throw(400, '请先选择项目');
    const body = this.ctx.request.body || {};
    try {
      const result = await this.ctx.service.evidence.createBranchVirtualCategories(
        project.id,
        body.parentId,
        this.ctx.session.userId
      );
      const skipped = result.skipped.length;
      const message = skipped
        ? `已新建 ${result.created.length} 个分支虚拟目录，跳过 ${skipped} 个已有分支`
        : `已新建 ${result.created.length} 个分支虚拟目录`;
      this.ctx.redirect(appendNotice(safeReturnTo(body.returnTo), message));
    } catch (error) {
      if (error.status === 400 || error.status === 404 || error.status === 409) {
        this.ctx.redirect(appendNotice(
          safeReturnTo(body.returnTo),
          '批量创建分支目录失败：' + error.message,
          { kind: 'modal' }
        ));
        return;
      }
      throw error;
    }
  }

  async updateCategory() {
    const project = this.ctx.state.currentProject;
    if (!project) this.ctx.throw(400, '请先选择项目');
    const body = this.ctx.request.body || {};
    try {
      await this.ctx.service.evidence.updateCategory(
        project.id,
        this.ctx.params.categoryId,
        body
      );
      this.ctx.redirect(appendNotice(safeReturnTo(body.returnTo), '目录已更新'));
    } catch (error) {
      if (error.status === 400 || error.status === 409) {
        this.ctx.redirect(appendNotice(
          safeReturnTo(body.returnTo),
          '目录更新失败：' + error.message,
          { kind: 'modal' }
        ));
        return;
      }
      throw error;
    }
  }

  async deleteCategory() {
    const project = this.ctx.state.currentProject;
    if (!project) this.ctx.throw(400, '请先选择项目');
    const body = this.ctx.request.body || {};
    try {
      const deleted = await this.ctx.service.evidence.deleteCategory(
        project.id,
        this.ctx.params.categoryId,
        this.ctx.session.userId,
      );
      const target = deleted.parent_id
        ? `/evidence?categoryId=${encodeURIComponent(deleted.parent_id)}`
        : '/evidence';
      this.ctx.redirect(appendNotice(target, '目录已删除'));
    } catch (error) {
      if (error.status === 400 || error.status === 409 || error.status === 404) {
        this.ctx.redirect(appendNotice(
          safeReturnTo(body.returnTo),
          '目录删除失败：' + error.message,
          { kind: 'modal' },
        ));
        return;
      }
      throw error;
    }
  }

  async moveCategory() {
    const project = this.ctx.state.currentProject;
    if (!project) this.ctx.throw(400, '请先选择项目');
    try {
      await this.ctx.service.evidence.moveCategory(
        project.id,
        this.ctx.params.categoryId,
        this.ctx.request.body?.parentId,
        this.ctx.session.userId
      );
      this.ctx.redirect(appendNotice(
        safeReturnTo(this.ctx.request.body?.returnTo),
        '证据目录层级已调整'
      ));
    } catch (error) {
      if (error.status === 400 || error.status === 404 || error.status === 409) {
        this.ctx.redirect(appendNotice(
          safeReturnTo(this.ctx.request.body?.returnTo),
          '目录移动失败：' + error.message,
          { kind: 'modal' }
        ));
        return;
      }
      throw error;
    }
  }

  async updateMetadata() {
    const project = this.ctx.state.currentProject;
    if (!project) this.ctx.throw(400, '请先选择项目');
    await this.ctx.service.evidence.updateMetadata(
      project.id,
      this.ctx.params.evidenceId,
      this.ctx.request.body || {},
      this.ctx.session.userId
    );
    this.ctx.redirect(appendNotice(safeReturnTo(this.ctx.request.body?.returnTo), '证据信息已更新'));
  }

  async renameEvidence() {
    const project = this.ctx.state.currentProject;
    if (!project) this.ctx.throw(400, '请先选择项目');
    const body = this.ctx.request.body || {};
    try {
      const evidence = await this.ctx.service.evidence.renameEvidence(
        project.id,
        this.ctx.params.evidenceId,
        body.name,
        this.ctx.session.userId
      );
      this.ctx.redirect(appendNotice(safeReturnTo(body.returnTo), `证据已重命名为“${evidence.name}”`));
    } catch (error) {
      if (error.status === 400 || error.status === 404 || error.status === 409) {
        this.ctx.redirect(appendNotice(
          safeReturnTo(body.returnTo),
          '证据重命名失败：' + error.message,
          { kind: 'modal' }
        ));
        return;
      }
      throw error;
    }
  }

  async batchMove() {
    const project = this.ctx.state.currentProject;
    if (!project) this.ctx.throw(400, '请先选择项目');
    const body = this.ctx.request.body || {};
    try {
      const result = await this.ctx.service.evidence.batchMoveEvidence(
        project.id,
        body.evidenceIds,
        body.categoryId,
        this.ctx.session.userId
      );
      if (wantsJson(this.ctx)) {
        this.ctx.body = { data: { updated: result.updated } };
        return;
      }
      this.ctx.redirect(appendNotice(
        safeReturnTo(body.returnTo),
        `已移动 ${result.updated} 项证据`
      ));
    } catch (error) {
      if (error.status === 400 || error.status === 404 || error.status === 409) {
        if (wantsJson(this.ctx)) {
          this.ctx.status = error.status;
          this.ctx.body = { message: '批量移动失败：' + error.message };
          return;
        }
        this.ctx.redirect(appendNotice(
          safeReturnTo(body.returnTo),
          '批量移动失败：' + error.message,
          { kind: 'modal' }
        ));
        return;
      }
      throw error;
    }
  }

  async copyEvidence() {
    const project = this.ctx.state.currentProject;
    if (!project) this.ctx.throw(400, '请先选择项目');
    const body = this.ctx.request.body || {};
    try {
      const copied = await this.ctx.service.evidence.copyEvidence(
        project.id,
        this.ctx.params.evidenceId,
        body.categoryId,
        this.ctx.session.userId
      );
      this.ctx.redirect(appendNotice(
        safeReturnTo(body.returnTo),
        '已创建快捷方式，新记录等待审核'
      ));
    } catch (error) {
      if ([ 400, 404, 409 ].includes(error.status)) {
        this.ctx.redirect(appendNotice(
          safeReturnTo(body.returnTo),
          '创建快捷方式失败：' + error.message,
          { kind: 'modal' }
        ));
        return;
      }
      throw error;
    }
  }

  async batchReject() {
    const project = this.ctx.state.currentProject;
    if (!project) this.ctx.throw(400, '请先选择项目');
    const body = this.ctx.request.body || {};
    try {
      const result = await this.ctx.service.evidence.batchRejectEvidence(
        project.id,
        body.evidenceIds,
        this.ctx.session.userId
      );
      const skippedCount = result.skipped.length;
      this.ctx.redirect(appendNotice(
        safeReturnTo(body.returnTo),
        skippedCount
          ? `已驳回 ${result.updated} 项证据，跳过 ${skippedCount} 项非待审核证据`
          : `已驳回 ${result.updated} 项证据`
      ));
    } catch (error) {
      if (error.status === 400 || error.status === 404 || error.status === 409) {
        this.ctx.redirect(appendNotice(
          safeReturnTo(body.returnTo),
          '批量驳回失败：' + error.message,
          { kind: 'modal' }
        ));
        return;
      }
      throw error;
    }
  }

  async batchArchive() {
    const project = this.ctx.state.currentProject;
    if (!project) this.ctx.throw(400, '请先选择项目');
    const body = this.ctx.request.body || {};
    try {
      const result = await this.ctx.service.evidence.batchArchiveEvidence(
        project.id,
        body.evidenceIds,
        this.ctx.session.userId
      );
      this.ctx.redirect(appendNotice(
        safeReturnTo(body.returnTo),
        `已归档 ${result.updated} 项证据`
      ));
    } catch (error) {
      if (error.status === 400 || error.status === 404 || error.status === 409) {
        this.ctx.redirect(appendNotice(
          safeReturnTo(body.returnTo),
          '批量归档失败：' + error.message,
          { kind: 'modal' }
        ));
        return;
      }
      throw error;
    }
  }

  async batchDelete() {
    const project = this.ctx.state.currentProject;
    if (!project) this.ctx.throw(400, '请先选择项目');
    const body = this.ctx.request.body || {};
    try {
      const result = await this.ctx.service.evidence.batchDeleteEvidence(
        project.id,
        body.evidenceIds,
        this.ctx.session.userId
      );
      const failedObjects = result.objectFailures.length;
      const message = failedObjects
        ? `已删除 ${result.deleted} 项证据；${failedObjects} 个对象存储文件清理失败，请检查存储服务`
        : `已删除 ${result.deleted} 项证据，对象存储文件已清理`;
      this.ctx.redirect(appendNotice(safeReturnTo(body.returnTo), message));
    } catch (error) {
      if (error.status === 400 || error.status === 404 || error.status === 409) {
        this.ctx.redirect(appendNotice(
          safeReturnTo(body.returnTo),
          '批量删除失败：' + error.message,
          { kind: 'modal' }
        ));
        return;
      }
      throw error;
    }
  }

  async archive() {
    const project = this.ctx.state.currentProject;
    if (!project) this.ctx.throw(400, '请先选择项目');
    const body = this.ctx.request.body || {};
    try {
      const evidence = await this.ctx.service.evidence.archiveEvidence(
        project.id,
        this.ctx.params.evidenceId,
        this.ctx.session.userId
      );
      this.ctx.redirect(appendNotice(safeReturnTo(body.returnTo), '证据已归档'));
    } catch (error) {
      if (error.status === 400 || error.status === 404 || error.status === 409) {
        this.ctx.redirect(appendNotice(
          safeReturnTo(body.returnTo),
          '证据归档失败：' + error.message,
          { kind: 'modal' }
        ));
        return;
      }
      throw error;
    }
  }

  async deleteEvidence() {
    const project = this.ctx.state.currentProject;
    if (!project) this.ctx.throw(400, '请先选择项目');
    const body = this.ctx.request.body || {};
    try {
      const result = await this.ctx.service.evidence.deleteRejectedEvidence(
        project.id,
        this.ctx.params.evidenceId,
        this.ctx.session.userId
      );
      const objectFailures = result.objectFailures || [];
      const message = objectFailures.length
        ? `证据已删除；${objectFailures.length} 个对象存储文件清理失败，请检查存储服务`
        : '证据已删除，对象存储文件已清理';
      this.ctx.redirect(appendNotice(
        safeReturnTo(body.returnTo),
        message,
        objectFailures.length ? { kind: 'toast' } : undefined,
      ));
    } catch (error) {
      if (error.status === 400 || error.status === 404 || error.status === 409) {
        this.ctx.redirect(appendNotice(
          safeReturnTo(body.returnTo),
          '证据删除失败：' + error.message,
          { kind: 'modal' }
        ));
        return;
      }
      throw error;
    }
  }

  async download() {
    const project = this.ctx.state.currentProject;
    if (!project) this.ctx.throw(400, '请先选择项目');
    const { evidence, data } = await this.ctx.service.evidence.download(
      project.id,
      this.ctx.params.evidenceId,
      this.ctx.query.versionId || null
    );
    const originalFilename = String(evidence.original_filename || '').split(/[\\/]/).pop() || '';
    const extension = (originalFilename.match(/\.[A-Za-z0-9]+$/) || [ '' ])[0];
    const displayName = String(evidence.name || '').replace(/[\\/]/g, '_').trim() || 'evidence';
    const filename = extension && !/\.[A-Za-z0-9]+$/.test(displayName)
      ? `${displayName}${extension}`
      : displayName;
    const asciiFilename = filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
    this.ctx.set('Content-Type', evidence.mime_type || 'application/octet-stream');
    this.ctx.set('Content-Length', String(data.length));
    this.ctx.set('X-Content-Type-Options', 'nosniff');
    this.ctx.set('Content-Disposition', `attachment; filename="${asciiFilename}"; filename*=UTF-8''${encodeURIComponent(filename)}`);
    this.ctx.body = data;
  }

  async previewInfo() {
    const project = this.ctx.state.currentProject;
    if (!project) this.ctx.throw(400, '请先选择项目');
    const preview = await this.ctx.service.evidence.preview(
      project.id,
      this.ctx.params.evidenceId
    );
    this.ctx.type = 'application/json';
    this.ctx.set('Cache-Control', 'private, no-store');
    this.ctx.body = {
      kind: preview.kind,
      status: preview.status || 'ready',
      contentType: preview.storage?.contentType || preview.contentType || null,
      sizeBytes: preview.storage?.sizeBytes ?? Number(preview.file?.size_bytes || 0),
      reason: preview.reason || null,
      error: preview.error || null,
      convertLimitMb: Number(this.ctx.app.config.evidence.previewConvertMaxMb || 50),
      evidence: preview.file ? {
        id: preview.file.evidence_id,
        name: preview.file.evidence_name,
        filename: preview.file.original_filename,
        sha256: preview.file.sha256,
      } : null,
    };
  }

  async previewContent() {
    const project = this.ctx.state.currentProject;
    if (!project) this.ctx.throw(400, '请先选择项目');
    const rangeValue = this.ctx.get('range');
    const target = await this.ctx.service.evidence.preview(
      project.id,
      this.ctx.params.evidenceId
    );
    const range = rangeValue ? parseByteRange(rangeValue, target.storage?.sizeBytes) : null;
    if (rangeValue && !range) {
      this.ctx.status = 416;
      this.ctx.set('Content-Range', `bytes */${Number(target.storage?.sizeBytes || 0)}`);
      return;
    }
    const preview = await this.ctx.service.evidence.openPreviewContent(
      project.id,
      this.ctx.params.evidenceId,
      range
    );
    if (!['direct', 'convert'].includes(preview.kind)) {
      this.ctx.throw(415, '该文件类型暂不支持在线预览');
    }
    if (preview.status !== 'ready' || !preview.stream) {
      this.ctx.throw(409, preview.status === 'failed' ? '预览生成失败，请下载原文件' : '预览正在生成，请稍后重试');
    }
    const displayName = String(preview.file.evidence_name || 'evidence').replace(/[\\/]/g, '_').trim() || 'evidence';
    const originalExtension = (String(preview.file.original_filename || '').match(/\.[A-Za-z0-9]+$/) || [ '' ])[0];
    const filename = preview.kind === 'convert' ? `${displayName}.pdf` : `${displayName}${originalExtension}`;
    const asciiFilename = filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\/]/g, '_');
    this.ctx.status = range ? 206 : 200;
    this.ctx.set('Content-Type', preview.storage.contentType || 'application/octet-stream');
    this.ctx.set('Content-Length', String(range?.length || preview.storage.sizeBytes || 0));
    this.ctx.set('Accept-Ranges', 'bytes');
    if (range) this.ctx.set('Content-Range', `bytes ${range.start}-${range.end}/${range.size}`);
    this.ctx.set('X-Content-Type-Options', 'nosniff');
    this.ctx.set('Content-Disposition', `inline; filename="${asciiFilename}"; filename*=UTF-8''${encodeURIComponent(filename)}`);
    this.ctx.set('Cache-Control', 'private, max-age=300');
    this.ctx.body = preview.stream;
  }

  async categoryTree() {
    const project = this.ctx.state.currentProject;
    if (!project) this.ctx.throw(400, '请先选择项目');
    const categories = await this.ctx.service.evidence.categories(project.id);
    const tree = categories.map(category => ({
      id: category.id,
      parent_id: category.parent_id,
      code: category.code,
      name: category.name,
      path_ids: category.path_ids,
      root_id: category.root_id,
      is_active: category.is_active,
      is_virtual: category.is_virtual,
      reference_visibility: category.reference_visibility,
      reference_cloud_center_id: category.reference_cloud_center_id,
      reference_cloud_center_ids: category.reference_cloud_center_ids,
      child_count: category.child_count,
    }));
    const folderMoveId = String(this.ctx.query.folderMoveId || '').trim();
    let data = moveEvidenceTargets(tree);
    if (folderMoveId) {
      const folder = tree.find(category => category.id === folderMoveId);
      if (!folder) this.ctx.throw(404, '当前目录不存在或不属于当前项目');
      data = moveFolderTargets(tree, {
        id: folder.id,
        parentId: folder.parent_id,
        rootId: folder.root_id,
        pathIds: folder.path_ids,
      });
    }
    this.ctx.body = { data };
  }

  async options() {
    const project = this.ctx.state.currentProject;
    if (!project) this.ctx.throw(400, '请先选择项目');
    this.ctx.body = {
      data: await this.ctx.service.evidence.options(
        project.id,
        this.ctx.query.search || '',
        Math.min(Math.max(Number(this.ctx.query.limit) || 20, 1), 50),
        {
          curatedOnly: String(this.ctx.query.curatedOnly || '') === '1',
          categoryId: (() => {
            const value = String(this.ctx.query.categoryId || '').trim();
            if (!value) return null;
            if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) {
              this.ctx.throw(400, '证据目录范围无效');
            }
            return value;
          })(),
        },
      ),
    };
  }

  async linkAnswer() {
    const project = this.ctx.state.currentProject;
    if (!project) this.ctx.throw(400, '请先选择项目');
    const answerId = this.ctx.params.answerId;
    const evidenceId = String(this.ctx.request.body?.evidenceId || '');
    if (!evidenceId) this.ctx.throw(400, '请选择证据');
    await this.ctx.service.evidence.linkAnswer(
      project.id,
      answerId,
      evidenceId,
      this.ctx.session.userId
    );
    const returnTo = String(this.ctx.request.body?.returnTo || '');
    const target = returnTo.startsWith('/chapter-answers') && !returnTo.startsWith('//')
      ? returnTo
      : '/chapter-answers';
    this.ctx.redirect(appendNotice(target, '证据已关联到应答'));
  }

  async unlinkAnswer() {
    const project = this.ctx.state.currentProject;
    if (!project) this.ctx.throw(400, '请先选择项目');
    await this.ctx.service.evidence.unlinkAnswer(
      project.id,
      this.ctx.params.answerId,
      this.ctx.params.evidenceId,
      this.ctx.session.userId
    );
    const returnTo = String(this.ctx.request.body?.returnTo || '');
    const target = returnTo.startsWith('/chapter-answers') && !returnTo.startsWith('//')
      ? returnTo
      : '/chapter-answers';
    this.ctx.redirect(appendNotice(target, '证据关联已解除'));
  }
}

module.exports = EvidenceController;
