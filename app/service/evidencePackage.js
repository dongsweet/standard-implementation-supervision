'use strict';

const Service = require('egg').Service;
const { EvidencePackageRepository } = require('../repository/evidencePackage');

class EvidencePackageService extends Service {
  get repository() {
    return new EvidencePackageRepository(this.ctx.app.db);
  }

  async list(projectId) {
    return this.repository.list(projectId);
  }

  async detail(projectId, packageId) {
    return this.repository.findPackage(projectId, packageId);
  }

  async categoryForPackage(projectId, packageId) {
    return this.repository.findCategoryForPackage(projectId, packageId);
  }

  async download(projectId, packageId) {
    const version = await this.repository.findDownload(projectId, packageId);
    if (!version?.archive_storage_key) {
      this.ctx.throw(409, '该证据包暂无归档文件');
    }
    const storage = await this.ctx.service.storage.createProvider();
    return {
      version,
      stream: await storage.createReadStream(version.archive_storage_key),
    };
  }

  async packageSuggestions(projectId, descriptorId) {
    return this.repository.packageSuggestions(projectId, descriptorId);
  }

  async linkDescriptor(projectId, descriptorId, packageVersionId, actorId) {
    try {
      return await this.repository.linkDescriptor({
        projectId, descriptorId, packageVersionId, actorId,
      });
    } catch (error) {
      if (error.code === 'PACKAGE_NOT_AVAILABLE') this.ctx.throw(409, error.message);
      throw error;
    }
  }
}

module.exports = EvidencePackageService;
