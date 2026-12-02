'use strict';

const DEFAULT_EVIDENCE_CATEGORIES = Object.freeze([
  { code: '01', name: '制度规范', description: '制度、规范、办法、准则和政策文件', sortOrder: 10, isPeriodic: false },
  { code: '02', name: '方案、计划与架构', description: '建设方案、工作计划、架构设计及预案', sortOrder: 20, isPeriodic: false },
  { code: '03', name: '运行维护记录', description: '巡检、维护、监控、变更执行和日常运行记录', sortOrder: 30, isPeriodic: true },
  { code: '04', name: '配置与资产', description: '配置基线、参数、资产清单和盘点记录', sortOrder: 40, isPeriodic: true },
  { code: '05', name: '审计报告', description: '内部审计、专项审计、审计整改和跟踪材料', sortOrder: 50, isPeriodic: true },
  { code: '06', name: '漏洞扫描与渗透测试', description: '漏洞扫描、渗透测试、复测及漏洞跟踪材料', sortOrder: 60, isPeriodic: true },
  { code: '07', name: '人员与培训', description: '人员资质、背景调查、承诺书、培训及考核材料', sortOrder: 70, isPeriodic: false },
  { code: '08', name: '物理和环境安全', description: '机房、环境、出入、设备物理防护及现场照片', sortOrder: 80, isPeriodic: true },
  { code: '09', name: '合同、资质与供应链', description: '合同协议、厂商资质、供应链及服务方材料', sortOrder: 90, isPeriodic: false },
  { code: '10', name: '验收材料', description: '验收测试、评审结论、交付和签收材料', sortOrder: 100, isPeriodic: false },
  { code: '11', name: '基础资质', description: '营业执照、体系认证、专利、软著等主体基础资质', sortOrder: 110, isPeriodic: false },
]);

module.exports = { DEFAULT_EVIDENCE_CATEGORIES };
