'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const Service = require('egg').Service;
const EvidenceRepository = require('../repository/evidence');
const { validateEvidenceFile } = require('../lib/evidenceFile');
const { normalizeEvidencePeriod } = require('../lib/evidencePeriods');
const { mergeEditableEvidenceFields, normalizeSourcePathsInput } = require('../lib/evidenceMetadataEdit');
const { previewKind } = require('../lib/evidencePreview');
const {
  branchCategoryIdsForCenter,
  categoryDescendantIds,
  categoryMoveIsValid,
  categoryPathIsUsable,
  referenceTreeCategoryIds,
} = require('../lib/evidenceCategoryTree');
const {
  canReadProject,
  canWriteProject,
  hasRole,
} = require('../lib/authorization');
const { normalizeFolderPeriodicity, validatePeriodName } = require('../lib/evidenceFolderPeriodicity');
const {
  inheritedReferenceScope,
  internalVirtualContainerName,
} = require('../lib/evidenceVirtualFolders');

const FILE_STATUSES = new Set([ 'pending_review', 'active', 'rejected' ]);
const CONFIDENTIALITY = new Set([ 'public', 'internal', 'confidential' ]);

function inheritedFolderPeriodicity(categories, categoryId) {
  const node = categories.find(item => item.id === categoryId);
  if (!node) return 'none';
  const ids = String(node.path_ids || '').replace(/[{}]/g, '').split(',').filter(Boolean);
  return ids.map(id => categories.find(item => item.id === id))
    .reverse().find(item => item?.content_periodicity && item.content_periodicity !== 'none')?.content_periodicity || 'none';
}



class EvidenceService extends Service {
  get repository() {
    return new EvidenceRepository(this.ctx.app.db);
  }

  async getStorage() {
    return this.ctx.service.storage.createProvider();
  }

  canRead(projectId) {
    return canReadProject(this.ctx.state.roles || [], projectId);
  }

  canContribute(projectId) {
    return canWriteProject(this.ctx.state.roles || [], projectId)
      || hasRole(this.ctx.state.roles || [], 'operator', projectId);
  }

  canReview(projectId) {
    return canWriteProject(this.ctx.state.roles || [], projectId);
  }

  requireRead(projectId) {
    if (!this.canRead(projectId)) this.ctx.throw(403, '无权查看此项目证据');
  }

  requireContribute(projectId) {
    if (!this.canContribute(projectId)) this.ctx.throw(403, '无权提交或关联项目证据');
  }

  requireReview(projectId) {
    if (!this.canReview(projectId)) this.ctx.throw(403, '仅项目管理员或全局管理员可审核证据');
  }

  async list(projectId, query = {}) {
    this.requireRead(projectId);
    const scope = query.scope === 'all' ? 'all' : 'current';
    const branchId = String(query.branchId || query.cloudCenterId || '').trim();
    let branchCategoryIds = null;
    let branchCenterId = '';
    let excludeCategoryIds = [];
    let categorySubtreeIds = null;
    if (scope === 'all' || branchId || query.searchCategoryId) {
      const categories = await this.categories(projectId);
      if (scope === 'all') {
        excludeCategoryIds = referenceTreeCategoryIds(categories);
      }
      if (branchId) {
        branchCategoryIds = branchCategoryIdsForCenter(categories, branchId);
        branchCenterId = branchId;
      }
      const searchCategoryId = String(query.searchCategoryId || '').trim();
      if (searchCategoryId && categories.some(category => category.id === searchCategoryId)) {
        categorySubtreeIds = categoryDescendantIds(categories, searchCategoryId);
      }
    }
    return this.repository.list({
      projectId,
      search: String(query.search || '').trim().slice(0, 200),
      status: String(query.status || '').trim(),
      categoryId: String(query.categoryId || '').trim(),
      rootOnly: query.rootOnly === true,
      fileOnly: query.fileOnly === true,
      year: String(query.year || '').trim(),
      period: String(query.period || '').trim(),
      scope,
      confidentiality: String(query.confidentiality || '').trim(),
      candidateEligible: query.candidateEligible === true || query.candidateEligible === 'true'
        ? true
        : (query.candidateEligible === false || query.candidateEligible === 'false' ? false : null),
      updatedFrom: String(query.updatedFrom || '').trim(),
      updatedTo: String(query.updatedTo || '').trim(),
      periodExact: String(query.periodExact || '').trim(),
      periodFrom: String(query.periodFrom || '').trim(),
      periodTo: String(query.periodTo || '').trim(),
      excludeCategoryIds,
      branchCategoryIds,
      branchCenterId,
      categorySubtreeIds,
      page: Number.parseInt(query.page, 10) || 1,
      pageSize: Math.min(Math.max(Number.parseInt(query.pageSize, 10) || 20, 1), 100),
      sortBy: String(query.sortBy || 'name').trim(),
      sortDirection: String(query.sortDirection || 'asc').trim().toLowerCase() === 'desc' ? 'desc' : 'asc',
    });
  }

  async categories(projectId) {
    this.requireRead(projectId);
    return this.repository.listCategories(projectId);
  }



  normalizeCategory(payload = {}, { existing = null } = {}) {
    const isVirtual = payload.isVirtual === true || payload.isVirtual === 'true' || payload.isVirtual === 'on';
    const suppliedName = String(payload.name || '').trim().slice(0, 200);
    const name = isVirtual
      ? (existing?.is_virtual ? existing.name : internalVirtualContainerName())
      : suppliedName;
    const description = String(payload.description || '').trim().slice(0, 1000) || null;
    const code = String(payload.code || '').trim().toUpperCase();
    const sortOrder = Number.parseInt(payload.sortOrder, 10);
    const isActive = payload.isActive === true || payload.isActive === 'true' || payload.isActive === 'on';
    const isPeriodic = payload.isPeriodic === true || payload.isPeriodic === 'true' || payload.isPeriodic === 'on';
    const contentPeriodicity = normalizeFolderPeriodicity(payload.contentPeriodicity);
    const isReferenceable = !isVirtual && (payload.isReferenceable === true || payload.isReferenceable === 'true' || payload.isReferenceable === 'on');
    const referenceVisibility = String(payload.referenceVisibility || 'public').trim() || 'public';
    const rawCenterIds = payload.referenceCloudCenterIds ?? payload.referenceCloudCenterId ?? [];
    const referenceCloudCenterIds = (Array.isArray(rawCenterIds) ? rawCenterIds : [ rawCenterIds ])
      .map(value => String(value || '').trim()).filter(Boolean);
    const referenceCloudCenterId = referenceCloudCenterIds[0] || null;
    const referencePackageVersionId = String(payload.referencePackageVersionId || '').trim() || null;
    const referenceAliases = String(payload.referenceAliases || '')
      .split(/[\r\n,，;；]+/).map(item => item.trim()).filter(Boolean).slice(0, 20);
    const parentId = String(payload.parentId || '').trim() || null;
    if (!name) this.ctx.throw(400, '请填写目录名称');
    if (isVirtual && !parentId) this.ctx.throw(400, '虚拟目录必须放在一个已有目录中');
    if (code && !/^[A-Z0-9-]{1,40}$/.test(code)) this.ctx.throw(400, '目录编码只能使用字母、数字和短横线');
    if (!['public', 'branch'].includes(referenceVisibility)) this.ctx.throw(400, '无效的证据适用范围');
    if (referenceVisibility === 'branch' && !referenceCloudCenterIds.length) this.ctx.throw(400, '分支专属目录必须选择分支机构');
    if (referenceVisibility === 'public' && referenceCloudCenterIds.length) this.ctx.throw(400, '公共目录不能绑定分支机构');
    return {
      parentId,
      name,
      description,
      code,
      sortOrder: Number.isFinite(sortOrder) ? sortOrder : null,
      isActive,
      isPeriodic,
      contentPeriodicity,
      isVirtual,
      isReferenceable,
      referenceVisibility,
      referenceCloudCenterId,
      referenceCloudCenterIds,
      referencePackageVersionId,
      referenceAliases,
    };
  }

  async createBranchVirtualCategories(projectId, parentId, actorId) {
    this.requireReview(projectId);
    const normalizedParentId = String(parentId || '').trim();
    if (!normalizedParentId) this.ctx.throw(400, '请先进入要创建分支目录的父目录');
    const categories = await this.repository.listCategories(projectId);
    const parent = categories.find(item => item.id === normalizedParentId);
    if (!parent) this.ctx.throw(404, '父目录不存在或不属于当前项目');
    if (!parent.is_active) this.ctx.throw(400, '父目录已停用，不能新增子目录');
    if (inheritedReferenceScope(categories, normalizedParentId).visibility === 'branch') {
      this.ctx.throw(409, '当前目录已经继承分支范围，不能再批量创建各分支目录');
    }
    const branchCenters = await this.ctx.app.db.query(`
      SELECT cc.id, cc.code, cc.name, cc.short_name
      FROM project_cloud_centers pcc
      JOIN cloud_centers cc ON cc.id = pcc.cloud_center_id
      WHERE pcc.project_id = $1
      ORDER BY cc.name, cc.code`, [ projectId ]);
    const namesByCenterId = Object.fromEntries(branchCenters.rows.map(center =>
      [ center.id, internalVirtualContainerName() ]));
    try {
      return await this.repository.createBranchVirtualCategories({
        projectId,
        parentId: normalizedParentId,
        actorId,
        namesByCenterId,
        description: `在“${parent.name}”下自动创建的全部分支虚拟目录`,
      });
    } catch (error) {
      if (error.code === 'CATEGORY_NOT_FOUND') this.ctx.throw(404, error.message);
      if (error.code === 'NO_PROJECT_BRANCHES') this.ctx.throw(400, error.message);
      throw error;
    }
  }

  async createCategory(projectId, payload, actorId) {
    this.requireReview(projectId);
    const category = this.normalizeCategory(payload);
    const existing = await this.repository.listCategories(projectId);
    let parent = null;
    if (category.parentId) {
      parent = await this.repository.findCategory(projectId, category.parentId);
      if (!parent) this.ctx.throw(400, '父目录不存在或不属于当前项目');
      if (!parent.is_active) this.ctx.throw(400, '父目录已停用，不能新增子目录');
      const parentScope = inheritedReferenceScope(existing, category.parentId);
      if (parentScope.visibility === 'branch') {
        category.referenceVisibility = 'branch';
        category.referenceCloudCenterIds = [ ...parentScope.cloudCenterIds ];
        category.referenceCloudCenterId = parentScope.cloudCenterIds[0] || null;
      }
      if (category.isVirtual && category.isReferenceable) this.ctx.throw(400, '虚拟目录不能作为最终证据');
      if (category.isReferenceable) {
        const parentNode = existing.find(item => item.id === category.parentId);
        const ancestorIds = String(parentNode?.path_ids || '').replace(/[{}]/g, '').split(',').filter(Boolean);
        if (ancestorIds.some(id => existing.find(item => item.id === id)?.is_virtual)) {
          this.ctx.throw(409, '虚拟目录及其子目录不能设置为最终证据');
        }
      }
      if (category.isReferenceable && parent.is_referenceable) {
        this.ctx.throw(409, '可引用文件夹内部的子目录只作为成员，不能再次单独标记为可引用');
      }
      const parentPeriodicity = inheritedFolderPeriodicity(existing, category.parentId);
      if (parentPeriodicity !== 'none' && !category.isVirtual) {
        try {
          validatePeriodName(category.name, parentPeriodicity, '文件夹');
        } catch (error) {
          this.ctx.throw(400, error.message);
        }
      }
    }
    if (category.referenceVisibility === 'branch'
      && !(await Promise.all(category.referenceCloudCenterIds.map(id => this.repository.cloudCenterBelongsToProject(projectId, id)))).every(Boolean)) {
      this.ctx.throw(400, '分支机构不属于当前项目');
    }
    const siblings = existing.filter(item => (item.parent_id || null) === category.parentId);
    const code = category.code || `CUSTOM-${Date.now().toString(36).toUpperCase()}`;
    const sortOrder = category.sortOrder ?? Math.max(0, ...siblings.map(item => Number(item.sort_order) || 0)) + 10;
    try {
      return await this.repository.createCategory({
        projectId,
        parentId: category.parentId,
        name: category.name,
        code,
        description: category.description,
        sortOrder,
        isPeriodic: parent ? parent.is_periodic : category.isPeriodic,
        contentPeriodicity: category.contentPeriodicity,
        isVirtual: category.isVirtual,
        isReferenceable: category.isReferenceable,
        referenceVisibility: category.referenceVisibility,
        referenceCloudCenterId: category.referenceCloudCenterId,
        referenceCloudCenterIds: category.referenceCloudCenterIds,
        referencePackageVersionId: category.referencePackageVersionId,
        referenceAliases: category.referenceAliases,
        actorId,
      });
    } catch (error) {
      if (error.code === '23505') this.ctx.throw(409, '目录名称或编码已存在');
      throw error;
    }
  }

  async updateCategory(projectId, categoryId, payload) {
    this.requireReview(projectId);
    const existing = await this.repository.findCategory(projectId, categoryId);
    if (!existing) this.ctx.throw(404, '证据目录不存在');
    const category = this.normalizeCategory(payload, { existing });
    if (category.isVirtual && category.isReferenceable) this.ctx.throw(400, '虚拟目录不能作为最终证据');
    if (category.isReferenceable) {
      const categories = await this.repository.listCategories(projectId);
      const categoryNode = categories.find(item => item.id === categoryId);
      const pathIds = String(categoryNode?.path_ids || '').replace(/[{}]/g, '').split(',').filter(Boolean);
      const ancestors = pathIds.slice(0, -1).map(id => categories.find(item => item.id === id)).filter(Boolean);
      if (category.isVirtual || ancestors.some(item => item.is_virtual)) {
        this.ctx.throw(409, '虚拟目录及其子目录不能设置为最终证据');
      }
      if (ancestors.some(item => item.is_referenceable)) {
        this.ctx.throw(409, '最终证据目录内部的子目录只作为成员，不能再次单独标记为最终证据');
      }
      const descendantIds = new Set(categoryDescendantIds(categories, categoryId));
      if (categories.some(item => descendantIds.has(item.id) && item.id !== categoryId && item.is_referenceable)) {
        this.ctx.throw(409, '该目录下已有最终证据目录，请先解除子目录的引用标记');
      }
    }
    if (category.isVirtual) {
      const categories = await this.repository.listCategories(projectId);
      const descendantIds = new Set(categoryDescendantIds(categories, categoryId));
      if (categories.some(item => descendantIds.has(item.id) && item.id !== categoryId && item.is_referenceable)) {
        this.ctx.throw(409, '该目录包含最终证据目录，不能直接改为虚拟目录');
      }
    }
    if (category.contentPeriodicity !== 'none') {
      const categories = await this.repository.listCategories(projectId);
      const members = await this.repository.listSubtreeFolderMembers(projectId, categoryId);
      for (const member of members) {
        const periodicity = member.member_kind === 'folder'
          ? inheritedFolderPeriodicity(categories, member.parent_category_id)
          : inheritedFolderPeriodicity(categories, member.category_id);
        try {
          if (periodicity !== 'none') {
            validatePeriodName(member.member_name, periodicity, member.member_kind === 'file' ? '文件' : '文件夹');
          }
        } catch (error) {
          this.ctx.throw(409, `现有${member.member_kind === 'file' ? '文件' : '文件夹'}“${member.member_name}”不符合新周期，无法保存`);
        }
      }
    }
    if (category.referenceVisibility === 'branch'
      && !(await Promise.all(category.referenceCloudCenterIds.map(id => this.repository.cloudCenterBelongsToProject(projectId, id)))).every(Boolean)) {
      this.ctx.throw(400, '分支机构不属于当前项目');
    }
    try {
      return await this.repository.updateCategory({
        projectId,
        categoryId,
        name: category.isVirtual ? existing.name : category.name,
        description: category.description,
        sortOrder: category.sortOrder ?? existing.sort_order,
        isActive: payload.isActive === undefined ? existing.is_active : category.isActive,
        isPeriodic: existing.parent_id
          ? existing.is_periodic
          : payload.isPeriodic === undefined ? existing.is_periodic : category.isPeriodic,
        contentPeriodicity: category.contentPeriodicity,
        isVirtual: category.isVirtual,
        isReferenceable: category.isReferenceable,
        referenceVisibility: category.referenceVisibility,
        referenceCloudCenterId: category.referenceCloudCenterId,
        referenceCloudCenterIds: category.referenceCloudCenterIds,
        referencePackageVersionId: category.referencePackageVersionId,
        referenceAliases: category.referenceAliases,
        propagateReferenceScope: category.isVirtual,
        actorId: this.ctx.session.userId,
      });
    } catch (error) {
      if (error.code === '23505') this.ctx.throw(409, '目录名称已存在');
      throw error;
    }
  }

  async deleteCategory(projectId, categoryId, actorId) {
    this.requireReview(projectId);
    try {
      return await this.repository.deleteEmptyCategory({ projectId, categoryId, actorId });
    } catch (error) {
      if (error.code === 'CATEGORY_NOT_FOUND') this.ctx.throw(404, error.message);
      if (error.code === 'CATEGORY_NOT_EMPTY') this.ctx.throw(409, error.message);
      throw error;
    }
  }

  async moveCategory(projectId, categoryId, parentId, actorId) {
    this.requireReview(projectId);
    const normalizedParentId = String(parentId || '').trim() || null;
    const categories = await this.repository.listCategories(projectId);
    const current = categories.find(category => category.id === categoryId);
    if (!current) this.ctx.throw(404, '证据目录不存在');
    if (!current.parent_id && normalizedParentId) {
      this.ctx.throw(409, '一级目录不能移动到其他目录下');
    }
    if (normalizedParentId) {
      const parent = categories.find(category => category.id === normalizedParentId);
      if (!parent) this.ctx.throw(400, '目标父目录不存在或不属于当前项目');
      if (!categoryMoveIsValid(categories, categoryId, normalizedParentId, current.root_id)) {
        this.ctx.throw(409, '目录不能移动到自身、子目录或其他一级目录下');
      }
    }
    const movingIds = categoryDescendantIds(categories, categoryId);
    if (!normalizedParentId && movingIds.length > 1) {
      this.ctx.throw(409, '包含子目录的目录不能直接提升为一级目录');
    }
    try {
      const result = await this.repository.moveCategory({
        projectId, categoryId, parentId: normalizedParentId, actorId,
      });
      if (!result) this.ctx.throw(404, '证据目录不存在');
      return result;
    } catch (error) {
      if (error.code === 'INVALID_CATEGORY_MOVE') this.ctx.throw(409, error.message);
      if (error.code === '23505') this.ctx.throw(409, '同级目录名称已存在');
      throw error;
    }
  }

  async options(projectId, search = '', limit = 100, { curatedOnly = false, categoryId = null } = {}) {
    this.requireRead(projectId);
    return this.repository.listOptions(
      projectId,
      String(search || '').trim().slice(0, 200),
      limit,
      { curatedOnly, categoryId: String(categoryId || '').trim() || null },
    );
  }

  async upload(projectId, file, payload, actorId) {
    this.requireContribute(projectId);
    if (!file?.filepath) this.ctx.throw(400, '请选择要上传的证据文件');
    const buffer = await fs.readFile(file.filepath);
    let fileInfo;
    try {
      fileInfo = validateEvidenceFile({
        buffer,
        filename: file.filename,
        maxBytes: Number(this.config.evidence.maxMb || 50) * 1024 * 1024,
      });
    } catch (error) {
      this.ctx.throw(400, error.message);
    }
    const metadata = this.normalizeMetadata(payload, fileInfo.originalFilename);
    if (!metadata.categoryId) this.ctx.throw(400, '请选择证据目录');
    if (metadata.sourcePaths !== undefined) {
      metadata.sourcePaths = this.normalizeSourcePaths(metadata.sourcePaths);
    }
    if (!await this.repository.cloudCenterBelongsToProject(projectId, metadata.cloudCenterId)) {
      this.ctx.throw(400, '分支机构不属于当前项目');
    }
    const category = await this.requireCategory(projectId, metadata.categoryId);
    if (!category.is_periodic) metadata.evidencePeriod = 'baseline';
    if (category.effective_content_periodicity !== 'none') {
      try {
        validatePeriodName(fileInfo.originalFilename, category.effective_content_periodicity, '文件');
      } catch (error) {
        this.ctx.throw(400, error.message);
      }
    }
    const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
    const storageKey = `evidence-blobs/sha256/${sha256.slice(0, 2)}/${sha256}`;
    let blob = await this.repository.findBlobBySha(sha256);
    if (!blob) {
      const storage = await this.getStorage();
      await storage.put(storageKey, buffer);
      blob = {
        sha256,
        size_bytes: fileInfo.sizeBytes,
        mime_type: fileInfo.mimeType,
        storage_driver: storage.driver,
        storage_bucket: storage.driver === 's3' ? storage.bucket : null,
        storage_key: storageKey,
      };
    }
    try {
      return await this.repository.createFileEvidence({
        projectId,
        ...metadata,
        category: category?.name || null,
        candidateEligible: category?.candidate_eligible !== false,
        actorId,
        file: fileInfo,
        blob: {
          sha256: blob.sha256,
          sizeBytes: Number(blob.size_bytes),
          mimeType: blob.mime_type,
          storageDriver: blob.storage_driver,
          storageBucket: blob.storage_bucket,
          storageKey: blob.storage_key,
        },
      });
    } catch (error) {
      if (error.code === '23505') this.ctx.throw(409, '证据版本号冲突，请重新提交');
      throw error;
    }
  }

  async replaceFile(projectId, evidenceId, file, actorId) {
    this.requireReview(projectId);
    if (!file?.filepath) this.ctx.throw(400, '请选择要替换的证据文件');
    const current = await this.repository.findEvidenceForReplacement(projectId, evidenceId);
    if (!current) this.ctx.throw(404, '证据不存在或没有当前文件版本');
    if (current.status === 'archived') this.ctx.throw(409, '已归档证据不能替换文件');
    const buffer = await fs.readFile(file.filepath);
    let fileInfo;
    try {
      fileInfo = validateEvidenceFile({
        buffer,
        filename: file.filename,
        maxBytes: Number(this.config.evidence.maxMb || 50) * 1024 * 1024,
      });
    } catch (error) {
      this.ctx.throw(400, error.message);
    }
    const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
    if ((current.current_sha256 || current.content_hash) === sha256) {
      this.ctx.throw(409, '新文件与当前文件内容相同，无需替换');
    }
    if (current.category_id) {
      const category = await this.requireCategory(projectId, current.category_id);
      if (category.effective_content_periodicity !== 'none') {
        try {
          validatePeriodName(fileInfo.originalFilename, category.effective_content_periodicity, '文件');
        } catch (error) {
          this.ctx.throw(400, error.message);
        }
      }
    }
    const storageKey = `evidence-blobs/sha256/${sha256.slice(0, 2)}/${sha256}`;
    let blob = await this.repository.findBlobBySha(sha256);
    if (!blob) {
      const storage = await this.getStorage();
      await storage.put(storageKey, buffer);
      blob = {
        sha256,
        size_bytes: fileInfo.sizeBytes,
        mime_type: fileInfo.mimeType,
        storage_driver: storage.driver,
        storage_bucket: storage.driver === 's3' ? storage.bucket : null,
        storage_key: storageKey,
      };
    }
    try {
      return await this.repository.replaceFile({
        projectId,
        evidenceId,
        actorId,
        file: fileInfo,
        blob: {
          sha256: blob.sha256,
          sizeBytes: Number(blob.size_bytes),
          mimeType: blob.mime_type,
          storageDriver: blob.storage_driver,
          storageBucket: blob.storage_bucket,
          storageKey: blob.storage_key,
        },
      });
    } catch (error) {
      if (error.code === 'EVIDENCE_NO_VERSION') this.ctx.throw(404, error.message);
      if (error.code === 'EVIDENCE_REPLACE_STATUS' || error.code === 'EVIDENCE_SAME_CONTENT') {
        this.ctx.throw(409, error.message);
      }
      if (error.code === '23505') this.ctx.throw(409, '证据版本号冲突，请重新提交');
      throw error;
    }
  }

  normalizeMetadata(payload, fallbackName) {
    const value = input => String(input || '').trim();
    const name = value(payload.name) || fallbackName;
    const categoryId = value(payload.categoryId) || null;
    const topic = value(payload.topic) || null;
    const sourcePaths = Object.prototype.hasOwnProperty.call(payload || {}, 'sourcePaths')
      ? payload.sourcePaths
      : undefined;
    let evidencePeriod;
    try {
      evidencePeriod = normalizeEvidencePeriod(payload.period);
    } catch (error) {
      this.ctx.throw(400, error.message);
    }
    const description = value(payload.description) || null;
    const code = value(payload.code) || null;
    const confidentiality = value(payload.confidentiality) || 'internal';
    const effectiveFrom = value(payload.effectiveFrom) || null;
    const effectiveTo = value(payload.effectiveTo) || null;
    if (name.length > 500) this.ctx.throw(400, '证据名称不能超过500个字符');
    if (code && code.length > 100) this.ctx.throw(400, '证据编号不能超过100个字符');
    if (topic && topic.length > 500) this.ctx.throw(400, '证据主题不能超过500个字符');
    if (description && description.length > 2000) this.ctx.throw(400, '证据说明不能超过2000个字符');
    if (!CONFIDENTIALITY.has(confidentiality)) this.ctx.throw(400, '无效的证据敏感级别');
    if (effectiveFrom && !/^\d{4}-\d{2}-\d{2}$/.test(effectiveFrom)) this.ctx.throw(400, '证据生效日期格式无效');
    if (effectiveTo && !/^\d{4}-\d{2}-\d{2}$/.test(effectiveTo)) this.ctx.throw(400, '证据失效日期格式无效');
    if (effectiveFrom && effectiveTo && effectiveTo < effectiveFrom) this.ctx.throw(400, '证据失效日期不能早于生效日期');
    return {
      name,
      code,
      categoryId,
      topic,
      evidencePeriod,
      description,
      confidentiality,
      effectiveFrom,
      effectiveTo,
      ...(sourcePaths === undefined ? {} : { sourcePaths }),
      cloudCenterId: value(payload.cloudCenterId) || null,
    };
  }

  async requireCategory(projectId, categoryId) {
    if (!categoryId) return null;
    const category = await this.repository.findCategory(projectId, categoryId);
    if (!category || !category.is_active) this.ctx.throw(400, '证据目录不存在或已停用');
    const categories = await this.repository.listCategories(projectId);
    const treeCategory = categories.find(item => item.id === categoryId);
    if (!treeCategory) this.ctx.throw(400, '证据目录不存在或已停用');
    if (!categoryPathIsUsable(categories, categoryId)) {
      this.ctx.throw(400, '证据目录或其上级目录已停用');
    }
    const pathIds = String(treeCategory.path_ids || '').replace(/[{}]/g, '').split(',').filter(Boolean);
    const withinVirtualDirectory = pathIds.some(id => categories.find(item => item.id === id)?.is_virtual);
    return {
      ...category,
      ...treeCategory,
      effective_content_periodicity: inheritedFolderPeriodicity(categories, categoryId),
      candidate_eligible: !withinVirtualDirectory,
    };
  }

  async review(projectId, evidenceId, status, actorId) {
    this.requireReview(projectId);
    if (!FILE_STATUSES.has(status) || !['active', 'rejected', 'pending_review'].includes(status)) {
      this.ctx.throw(400, '无效的审核结论');
    }
    try {
      return await this.repository.review({ projectId, evidenceId, status, actorId });
    } catch (error) {
      if (error.code === 'EVIDENCE_NOT_FOUND') this.ctx.throw(404, error.message);
      if (error.code === 'INVALID_REVIEW_TRANSITION') this.ctx.throw(409, error.message);
      throw error;
    }
  }

  normalizeEvidenceIds(value) {
    const source = Array.isArray(value) ? value : [ value ];
    const ids = [ ...new Set(source.map(item => String(item || '').trim()).filter(Boolean)) ];
    if (!ids.length) this.ctx.throw(400, '请选择证据');
    if (ids.length > 100) this.ctx.throw(400, '单次最多操作 100 项证据');
    if (ids.some(id => !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id))) {
      this.ctx.throw(400, '证据编号无效');
    }
    return ids;
  }

  async renameEvidence(projectId, evidenceId, name, actorId) {
    this.requireReview(projectId);
    const normalizedName = String(name || '').trim().replace(/\s+/g, ' ').slice(0, 500);
    if (!normalizedName) this.ctx.throw(400, '证据名称不能为空');
    try {
      const result = await this.repository.renameEvidence({
        projectId, evidenceId, name: normalizedName, actorId,
      });
      if (!result) this.ctx.throw(404, '证据不存在');
      return result;
    } catch (error) {
      if (error.code === 'EVIDENCE_NOT_FOUND') this.ctx.throw(404, error.message);
      throw error;
    }
  }

  async batchMoveEvidence(projectId, evidenceIds, categoryId, actorId) {
    this.requireReview(projectId);
    const ids = this.normalizeEvidenceIds(evidenceIds);
    const category = await this.requireCategory(projectId, String(categoryId || '').trim());
    if (!category) this.ctx.throw(400, '请选择目标目录');
    const evidencePeriod = category.is_periodic ? null : 'baseline';
    try {
      return await this.repository.batchMoveEvidence({
        projectId,
        evidenceIds: ids,
        categoryId: category.id,
        category: category.name,
        cloudCenterId: category.reference_cloud_center_id || null,
        evidencePeriod,
        candidateEligible: category.candidate_eligible !== false,
        actorId,
      });
    } catch (error) {
      if (error.code === 'EVIDENCE_NOT_FOUND') this.ctx.throw(404, error.message);
      if (error.code === 'EVIDENCE_NOT_FILE') this.ctx.throw(409, error.message);
      throw error;
    }
  }

  async copyEvidence(projectId, evidenceId, categoryId, actorId) {
    this.requireReview(projectId);
    const sourceId = String(evidenceId || '').trim();
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(sourceId)) {
      this.ctx.throw(400, '证据编号无效');
    }
    const category = await this.requireCategory(projectId, String(categoryId || '').trim());
    if (!category) this.ctx.throw(400, '请选择目标目录');
    const categories = await this.repository.listCategories(projectId);
    const scope = inheritedReferenceScope(categories, category.id);
    const targetCloudCenterId = scope.visibility === 'branch'
      && scope.cloudCenterIds.length === 1
      ? scope.cloudCenterIds[0]
      : null;
    try {
      return await this.repository.copyEvidence({
        projectId,
        evidenceId: sourceId,
        categoryId: category.id,
        category: category.name,
        cloudCenterId: targetCloudCenterId,
        evidencePeriod: category.is_periodic ? null : 'baseline',
        candidateEligible: category.candidate_eligible !== false,
        actorId,
      });
    } catch (error) {
      if (error.code === 'EVIDENCE_NOT_FOUND') this.ctx.throw(404, error.message);
      if (error.code === 'EVIDENCE_NOT_FILE') this.ctx.throw(409, error.message);
      if (error.code === 'EVIDENCE_NO_VERSION') this.ctx.throw(409, error.message);
      if ([ 'EVIDENCE_COPY_STATUS', 'EVIDENCE_COPY_SAME_CATEGORY', 'EVIDENCE_COPY_EXISTS' ].includes(error.code)) {
        this.ctx.throw(409, error.message);
      }
      throw error;
    }
  }

  async batchRejectEvidence(projectId, evidenceIds, actorId) {
    this.requireReview(projectId);
    const ids = this.normalizeEvidenceIds(evidenceIds);
    try {
      return await this.repository.batchRejectEvidence({ projectId, evidenceIds: ids, actorId });
    } catch (error) {
      if (error.code === 'EVIDENCE_NOT_FOUND') this.ctx.throw(404, error.message);
      if (error.code === 'EVIDENCE_NOT_FILE') this.ctx.throw(409, error.message);
      throw error;
    }
  }

  async batchArchiveEvidence(projectId, evidenceIds, actorId) {
    this.requireReview(projectId);
    const ids = this.normalizeEvidenceIds(evidenceIds);
    try {
      return await this.repository.batchArchiveEvidence({ projectId, evidenceIds: ids, actorId });
    } catch (error) {
      if (error.code === 'EVIDENCE_NOT_FOUND') this.ctx.throw(404, error.message);
      if (error.code === 'EVIDENCE_NOT_FILE') this.ctx.throw(409, error.message);
      throw error;
    }
  }

  async batchDeleteEvidence(projectId, evidenceIds, actorId) {
    this.requireReview(projectId);
    const ids = this.normalizeEvidenceIds(evidenceIds);
    try {
      const deleted = await this.repository.batchDeleteEvidence({ projectId, evidenceIds: ids, actorId });
      const objectResults = [];
      for (const blob of deleted.orphanBlobs) {
        const errors = [];
        try {
          const storage = await this.ctx.service.storage.createProvider({
            driver: blob.storage_driver,
            s3Bucket: blob.storage_bucket || undefined,
          });
          await storage.remove(blob.storage_key);
        } catch (error) {
          errors.push(error.message);
        }
        if (blob.preview_storage_key) {
          try {
            const previewStorage = await this.ctx.service.storage.createProvider({
              driver: blob.preview_storage_driver,
              s3Bucket: blob.preview_storage_bucket || undefined,
            });
            await previewStorage.remove(blob.preview_storage_key);
          } catch (error) {
            errors.push(error.message);
          }
        }
        objectResults.push({
          evidenceId: blob.evidence_id, blobId: blob.id,
          storageKey: blob.storage_key,
          previewStorageKey: blob.preview_storage_key || null,
          deleted: errors.length === 0,
          ...(errors.length ? { error: errors.join('；') } : {}),
        });
      }
      await this.repository.recordBatchEvidenceObjectCleanup({
        evidenceIds: ids,
        actorId,
        results: objectResults,
      });
      return {
        deleted: deleted.count,
        objectResults,
        objectFailures: objectResults.filter(item => !item.deleted),
      };
    } catch (error) {
      if (error.code === 'EVIDENCE_NOT_FOUND') this.ctx.throw(404, error.message);
      if (error.code === 'EVIDENCE_DELETE_STATUS') this.ctx.throw(409, error.message);
      if (error.code === 'EVIDENCE_DELETE_REFERENCED') this.ctx.throw(409, error.message);
      throw error;
    }
  }

  async archiveEvidence(projectId, evidenceId, actorId) {
    this.requireReview(projectId);
    try {
      return await this.repository.archiveEvidence({ projectId, evidenceId, actorId });
    } catch (error) {
      if (error.code === 'EVIDENCE_NOT_FOUND') this.ctx.throw(404, error.message);
      throw error;
    }
  }

  async deleteRejectedEvidence(projectId, evidenceId, actorId) {
    this.requireReview(projectId);
    let deleted;
    try {
      deleted = await this.repository.deleteRejectedEvidence({ projectId, evidenceId, actorId });
    } catch (error) {
      if (error.code === 'EVIDENCE_NOT_FOUND') this.ctx.throw(404, error.message);
      if (error.code === 'EVIDENCE_DELETE_STATUS') this.ctx.throw(409, error.message);
      if (error.code === 'EVIDENCE_DELETE_REFERENCED') this.ctx.throw(409, error.message);
      throw error;
    }
    const objectResults = [];
    for (const blob of deleted.orphanBlobs) {
      const errors = [];
      try {
        const storage = await this.ctx.service.storage.createProvider({
          driver: blob.storage_driver,
          s3Bucket: blob.storage_bucket || undefined,
        });
        await storage.remove(blob.storage_key);
      } catch (error) {
        errors.push(error.message);
      }
      if (blob.preview_storage_key) {
        try {
          const previewStorage = await this.ctx.service.storage.createProvider({
            driver: blob.preview_storage_driver,
            s3Bucket: blob.preview_storage_bucket || undefined,
          });
          await previewStorage.remove(blob.preview_storage_key);
        } catch (error) {
          errors.push(error.message);
        }
      }
      objectResults.push({
        blobId: blob.id,
        storageKey: blob.storage_key,
        previewStorageKey: blob.preview_storage_key || null,
        deleted: errors.length === 0,
        ...(errors.length ? { error: errors.join('；') } : {}),
      });
    }
    await this.repository.recordEvidenceObjectCleanup({
      evidenceId,
      actorId,
      results: objectResults,
    });
    return {
      evidence: deleted.evidence,
      objectResults,
      objectFailures: objectResults.filter(item => !item.deleted),
    };
  }

  async updateMetadata(projectId, evidenceId, payload, actorId) {
    this.requireReview(projectId);
    const current = await this.repository.findEvidenceForMetadata(projectId, evidenceId);
    if (!current) this.ctx.throw(404, '证据不存在');
    const metadata = this.normalizeMetadata(mergeEditableEvidenceFields(current, payload || {}), current.name);
    if (metadata.sourcePaths !== undefined) metadata.sourcePaths = this.normalizeSourcePaths(metadata.sourcePaths);
    if (!await this.repository.cloudCenterBelongsToProject(projectId, metadata.cloudCenterId)) {
      this.ctx.throw(400, '分支机构不属于当前项目');
    }
    const category = await this.requireCategory(projectId, metadata.categoryId);
    if (category && !category.is_periodic) metadata.evidencePeriod = 'baseline';
    const categoryChanged = String(metadata.categoryId || '') !== String(current.category_id || '');
    const result = await this.repository.updateMetadata({
      projectId,
      evidenceId,
      ...metadata,
      previousSourcePaths: current.import_source_paths || [],
      category: category?.name || null,
      candidateEligible: categoryChanged
        ? category?.candidate_eligible !== false
        : current.candidate_eligible !== false,
      actorId,
    });
    if (!result) this.ctx.throw(404, '证据不存在');
    return result;
  }

  normalizeSourcePaths(sourcePaths) {
    try {
      return normalizeSourcePathsInput(sourcePaths);
    } catch (error) {
      if (error.code === 'INVALID_EVIDENCE_SOURCE_PATHS') this.ctx.throw(400, error.message);
      throw error;
    }
  }

  async linkAnswer(projectId, answerId, evidenceId, actorId) {
    this.requireContribute(projectId);
    const answer = await this.repository.findAnswerContext(answerId, projectId);
    if (!answer) this.ctx.throw(404, '应答记录不存在或不属于当前项目');
    if (!canWriteProject(this.ctx.state.roles || [], projectId)) {
      const allowed = await this.ctx.service.project.canUserEditStandardItem(
        projectId,
        answer.standard_item_id,
        actorId
      );
      if (!allowed) this.ctx.throw(403, '仅项目管理员或该标准项所属章节负责人可关联证据');
    }
    try {
      return await this.repository.linkAnswer({ answerId, projectId, evidenceId, actorId });
    } catch (error) {
      if (error.code === 'ANSWER_NOT_FOUND') this.ctx.throw(404, error.message);
      if (error.code === 'EVIDENCE_NOT_AVAILABLE') this.ctx.throw(409, error.message);
      throw error;
    }
  }

  async unlinkAnswer(projectId, answerId, evidenceId, actorId) {
    this.requireContribute(projectId);
    const answer = await this.repository.findAnswerContext(answerId, projectId);
    if (!answer) this.ctx.throw(404, '应答记录不存在或不属于当前项目');
    if (!canWriteProject(this.ctx.state.roles || [], projectId)) {
      const allowed = await this.ctx.service.project.canUserEditStandardItem(
        projectId,
        answer.standard_item_id,
        actorId
      );
      if (!allowed) this.ctx.throw(403, '仅项目管理员或该标准项所属章节负责人可解除证据');
    }
    return this.repository.unlinkAnswer({ answerId, projectId, evidenceId, actorId });
  }

  async preview(projectId, evidenceId) {
    this.requireRead(projectId);
    const file = await this.repository.findPreviewTarget({ projectId, evidenceId });
    if (!file) this.ctx.throw(404, '证据文件不存在');
    const maxConvertBytes = Number(this.config.evidence.previewConvertMaxMb || 50) * 1024 * 1024;
    const decision = previewKind(file, maxConvertBytes);
    if (decision.kind === 'download_only') {
      return { ...decision, file };
    }
    if (decision.kind === 'direct') {
      return {
        ...decision,
        file,
        status: 'ready',
        storage: {
          driver: file.storage_driver,
          bucket: file.storage_bucket,
          key: file.storage_key,
          contentType: file.mime_type || decision.contentType,
          sizeBytes: Number(file.size_bytes),
        },
      };
    }
    if (file.preview_status === 'ready'
      && file.preview_storage_key
      && file.preview_content_type) {
      return {
        ...decision,
        file,
        status: 'ready',
        storage: {
          driver: file.preview_storage_driver,
          bucket: file.preview_storage_bucket,
          key: file.preview_storage_key,
          contentType: file.preview_content_type,
          sizeBytes: Number(file.preview_size_bytes || 0),
        },
      };
    }
    if (file.preview_status === 'failed') {
      return { ...decision, file, status: 'failed', error: file.preview_error };
    }
    await this.repository.queuePreview({ blobId: file.blob_id });
    const job = await this.repository.previewJobForBlob(file.blob_id);
    return {
      ...decision,
      file,
      status: job?.status === 'ready' ? 'processing' : (job?.status || 'pending'),
      error: job?.error_message || null,
    };
  }

  async openPreviewContent(projectId, evidenceId, range = null) {
    const preview = await this.preview(projectId, evidenceId);
    if (!['direct', 'convert'].includes(preview.kind)) return preview;
    if (preview.status !== 'ready' || !preview.storage) {
      return preview;
    }
    const storage = await this.ctx.service.storage.createProvider({
      driver: preview.storage.driver,
      s3Bucket: preview.storage.bucket || undefined,
    });
    return {
      ...preview,
      stream: await storage.createReadStream(preview.storage.key, range || {}),
    };
  }

  async download(projectId, evidenceId, versionId = null) {
    this.requireRead(projectId);
    const evidence = await this.repository.findDownload({ projectId, evidenceId, versionId });
    if (!evidence) this.ctx.throw(404, '证据文件不存在');
    const storage = await this.ctx.service.storage.createProvider({
      driver: evidence.storage_driver,
      s3Bucket: evidence.storage_bucket || undefined,
    });
    const data = await storage.get(evidence.storage_key);
    return { evidence, data };
  }
}

module.exports = EvidenceService;
