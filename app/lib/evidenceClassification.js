'use strict';

const CATEGORY_NAMES = Object.freeze([
  '制度规范',
  '方案、计划与架构',
  '运行维护记录',
  '配置与资产',
  '审计报告',
  '漏洞扫描与渗透测试',
  '人员与培训',
  '物理和环境安全',
  '合同、资质与供应链',
  '验收材料',
  '基础资质',
]);

const PERIODIC_CATEGORIES = new Set([
  '运行维护记录',
  '配置与资产',
  '审计报告',
  '漏洞扫描与渗透测试',
  '物理和环境安全',
]);

function normalizedStem(filename) {
  const name = String(filename || '').normalize('NFKC').split(/[\\/]/).pop() || '';
  return name.replace(/\.[^.]+(?:#)?$/, '').replace(/\s+/g, ' ').trim().toLowerCase();
}

function classifyEvidenceFile({ filename, currentCategory = '' } = {}) {
  const name = normalizedStem(filename);
  if (!name) return CATEGORY_NAMES.includes(currentCategory) ? currentCategory : '制度规范';
  const excludedFromPolicy = /会议纪要|评审会议|评审记录|培训参会|审查批准截图|发布流程|操作手册|用户手册|产品白皮书|设备手册/.test(name);
  const contractOrQualification = /合同|协议|授权书|授权证书|营业执照|认证证书|许可证书|资质证书|供应商|采购|中标|报价|发票/.test(name);
  const personnel = /入职|承诺书|背景调查|无犯罪|学历|培训|课件|考试|人员资质|人员证明|人员证书|职业资格|简历|保密协议/.test(name);

  if (/漏扫|漏洞扫描|渗透测试|渗透报告|漏洞修复|复测报告/.test(name)) {
    return '漏洞扫描与渗透测试';
  }
  if (/审计报告|审计记录|审计意见|审计整改|内审报告/.test(name)) {
    return '审计报告';
  }
  if (/验收|签收|交付确认/.test(name)) {
    return '验收材料';
  }
  if (personnel) {
    return '人员与培训';
  }
  if (contractOrQualification) {
    return '合同、资质与供应链';
  }
  if (!excludedFromPolicy && /制度|管理办法|管理规定|管理规范|管理要求|技术规范|实施规范|开发规范|政策|准则|工作规范|实施细则/.test(name)) {
    return '制度规范';
  }
  if (/机房|物理|门禁|监控报警|现场照片|环境安全/.test(name)) {
    return '物理和环境安全';
  }
  if (/配置管理|配置清单|资产清单|资产盘点|设备清单|配置基线|基线配置|cmdb/.test(name)) {
    return '配置与资产';
  }
  if (/巡检|运行记录|运维记录|维护记录|值班记录|日志记录|备份记录|演练|应急预案|变更记录|监控记录/.test(name)) {
    return '运行维护记录';
  }
  if (/建设方案|解决方案|实施方案|项目计划|工作计划|架构设计|设计方案|技术方案|规划方案/.test(name)) {
    return '方案、计划与架构';
  }
  return CATEGORY_NAMES.includes(currentCategory) ? currentCategory : '制度规范';
}

function effectivePeriod(category, period) {
  if (!PERIODIC_CATEGORIES.has(category)) return 'baseline';
  return period && period !== 'baseline' ? period : 'baseline';
}

module.exports = {
  CATEGORY_NAMES,
  PERIODIC_CATEGORIES,
  classifyEvidenceFile,
  effectivePeriod,
  normalizedStem,
};
