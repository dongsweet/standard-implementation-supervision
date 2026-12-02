'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  classifyEvidenceFile,
  effectivePeriod,
  PERIODIC_CATEGORIES,
} = require('../app/lib/evidenceClassification');
const { DEFAULT_EVIDENCE_CATEGORIES } = require('../app/lib/evidenceCategories');

test('classifies policy documents independently from their source chapter', () => {
  assert.equal(classifyEvidenceFile({
    filename: '6004 曙光云计算集团股份有限公司-组织架构与人员管理规范.doc',
    currentCategory: '运行维护记录',
  }), '制度规范');
  assert.equal(classifyEvidenceFile({
    filename: '云平台漏洞管理规范.docx',
    currentCategory: '运行维护记录',
  }), '制度规范');
});

test('does not misclassify meeting minutes, screenshots, manuals, or certificates as policies', () => {
  assert.notEqual(classifyEvidenceFile({
    filename: '2025年云服务制度评审会议纪要.docx',
    currentCategory: '运行维护记录',
  }), '制度规范');
  assert.equal(classifyEvidenceFile({
    filename: '2024制度评审会议截图.png',
    currentCategory: '运行维护记录',
  }), '运行维护记录');
  assert.equal(classifyEvidenceFile({
    filename: '产品操作手册.pdf',
    currentCategory: '合同、资质与供应链',
  }), '合同、资质与供应链');
  assert.equal(classifyEvidenceFile({
    filename: 'ISO27001认证证书.pdf',
    currentCategory: '基础资质',
  }), '合同、资质与供应链');
});

test('recognizes operational evidence types by document nature', () => {
  assert.equal(classifyEvidenceFile({
    filename: 'S-9040入职安全承诺书-安全架构师.pdf',
    currentCategory: '运行维护记录',
  }), '人员与培训');
  assert.equal(classifyEvidenceFile({
    filename: '2025年云中心运营审计报告.docx',
    currentCategory: '运行维护记录',
  }), '审计报告');
  assert.equal(classifyEvidenceFile({
    filename: '2025年7月漏洞扫描报告.zip',
    currentCategory: '运行维护记录',
  }), '漏洞扫描与渗透测试');
  assert.equal(classifyEvidenceFile({
    filename: '采购合同验收请示.pdf',
    currentCategory: '运行维护记录',
  }), '验收材料');
});

test('only operational categories retain time-period folders', () => {
  assert.deepEqual([ ...PERIODIC_CATEGORIES ], [
    '运行维护记录',
    '配置与资产',
    '审计报告',
    '漏洞扫描与渗透测试',
    '物理和环境安全',
  ]);
  assert.equal(effectivePeriod('制度规范', '2025-01'), 'baseline');
  assert.equal(effectivePeriod('人员与培训', '2025'), 'baseline');
  assert.equal(effectivePeriod('合同、资质与供应链', '2025'), 'baseline');
  assert.equal(effectivePeriod('漏洞扫描与渗透测试', '2025-01'), '2025-01');
});

test('default project categories carry their folder behavior', () => {
  const periodic = DEFAULT_EVIDENCE_CATEGORIES.filter(category => category.isPeriodic);
  assert.deepEqual(periodic.map(category => category.code), [ '03', '04', '05', '06', '08' ]);
  assert.equal(DEFAULT_EVIDENCE_CATEGORIES.find(category => category.code === '01').isPeriodic, false);
});
