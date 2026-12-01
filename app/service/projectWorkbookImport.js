'use strict';

const Service = require('egg').Service;
const { normalizeKey, parseProjectWorkbookFile } = require('../lib/projectWorkbookImport');
const { ProjectWorkbookImportRepository } = require('../repository/projectWorkbookImport');

class ProjectWorkbookImportService extends Service {
  get repository() {
    return new ProjectWorkbookImportRepository(this.ctx.app.db);
  }

  async createJob(projectId, filePath, fileName, createdBy, { branchId = '', standardVersionId = '' } = {}) {
    const parsed = await parseProjectWorkbookFile(filePath, fileName);
    let targetBranch = null;
    if (parsed.importScope === 'branches') {
      if (!standardVersionId || !await this.repository.projectHasVersion(projectId, standardVersionId)) {
        this.ctx.throw(404, '规范版本未纳入当前项目');
      }
      const projectBranches = await this.repository.listProjectCloudCenters(projectId);
      const byCode = new Map();
      const byName = new Map();
      for (const branch of projectBranches) {
        if (branch.code) {
          const key = normalizeKey(branch.code);
          if (!byCode.has(key)) byCode.set(key, []);
          byCode.get(key).push(branch);
        }
        const key = normalizeKey(branch.name);
        if (!byName.has(key)) byName.set(key, []);
        byName.get(key).push(branch);
      }
      const resolveBranch = sheet => {
        const codeMatches = byCode.get(normalizeKey(sheet.branchCode)) || [];
        const nameMatches = byName.get(normalizeKey(sheet.branchName)) || [];
        const matches = codeMatches.length ? codeMatches : nameMatches;
        if (matches.length !== 1) {
          this.ctx.throw(
            400,
            matches.length
              ? `分支机构工作表“${sheet.sheetName}”匹配到多个分支机构`
              : `分支机构工作表“${sheet.sheetName}”未匹配到当前项目的分支机构`,
          );
        }
        return matches[0];
      };
      parsed.branchSheets = parsed.branchSheets.map(sheet => {
        const branch = resolveBranch(sheet);
        return { ...sheet, branchId: branch.id };
      });
      const sheetById = new Map(parsed.branchSheets.map(sheet => [
        [ sheet.branchName, sheet.branchCode ].join('|'),
        sheet.branchId,
      ]));
      parsed.rows = parsed.rows.map(row => ({
        ...row,
        branchId: sheetById.get([ row.branchName, row.branchCode ].join('|')),
      }));
      parsed.standardVersionId = standardVersionId;
      parsed.importScope = 'branches';
    } else if (branchId) {
      targetBranch = await this.repository.getProjectBranch(projectId, branchId);
      if (!targetBranch) this.ctx.throw(404, '分支机构未纳入当前项目');
      if (!standardVersionId || !await this.repository.projectHasVersion(projectId, standardVersionId)) {
        this.ctx.throw(404, '规范版本未纳入当前项目');
      }
      parsed.importScope = 'branch';
      parsed.targetBranchId = targetBranch.id;
      parsed.targetBranchName = targetBranch.name;
      parsed.standardVersionId = standardVersionId;
    }
    return this.repository.createJob({
      projectId,
      fileName: String(fileName || '项目数据.xlsx').slice(0, 500),
      payload: parsed,
      createdBy,
    });
  }

  async getReview(projectId, jobId, pagination = {}) {
    try {
      const result = await this.repository.getReview(projectId, jobId, pagination);
      if (!result) this.ctx.throw(404, '项目数据导入任务不存在');
      return result;
    } catch (error) {
      if (error.code === 'PROJECT_IMPORT_BRANCH_NOT_FOUND') this.ctx.throw(409, error.message);
      throw error;
    }
  }

  async apply(projectId, jobId, payload, actorId) {
    const value = payload.cloudCenterIds;
    const cloudCenterIds = Array.isArray(value) ? value : [ value ];
    try {
      return await this.repository.apply({
        projectId,
        jobId,
        cloudCenterIds: cloudCenterIds.map(item => String(item || '').trim() || null),
        acknowledgeUnmatched: payload.acknowledgeUnmatched === 'true' || payload.acknowledgeUnmatched === 'on',
        acknowledgeContentDifferences: payload.acknowledgeContentDifferences === 'true' || payload.acknowledgeContentDifferences === 'on',
        acknowledgeAssignmentReview: payload.acknowledgeAssignmentReview === 'true' || payload.acknowledgeAssignmentReview === 'on',
        actorId,
      });
    } catch (error) {
      if ([ 'PROJECT_IMPORT_NOT_FOUND', 'PROJECT_IMPORT_NOT_READY', 'PROJECT_IMPORT_INVALID_CENTER_MAPPING', 'PROJECT_IMPORT_UNMATCHED', 'PROJECT_IMPORT_CONTENT_DIFFERENCE', 'PROJECT_IMPORT_ASSIGNMENT_REVIEW', 'PROJECT_IMPORT_NO_MATCH', 'PROJECT_IMPORT_BRANCH_NOT_FOUND' ].includes(error.code)) {
        this.ctx.throw(409, error.message);
      }
      throw error;
    }
  }
}

module.exports = ProjectWorkbookImportService;
