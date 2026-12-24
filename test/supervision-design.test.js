'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  buildDesignSummaryMetrics,
  evaluateItemDesignSignals,
  findSimilarPlansForDraft,
  rankPlanCandidatesForItem,
} = require('../app/lib/supervisionDesign');
const JointReviewRepository = require('../app/repository/jointReview');

test('evaluateItemDesignSignals flags uncovered, multi-plan, stale answers, and actionability issues', () => {
  const uncovered = evaluateItemDesignSignals({
    response_requirement: 'required',
    applicability: 'applicable',
    supervision_mode: 'required',
    supervision_plans: [],
  });
  assert.equal(uncovered.coverageState, 'uncovered');

  const exempt = evaluateItemDesignSignals({
    response_requirement: 'required',
    applicability: 'applicable',
    supervision_mode: 'exempt',
    supervision_plans: [],
  });
  assert.equal(exempt.coverageState, 'exempt');

  const notApplicableWithPlans = evaluateItemDesignSignals({
    response_requirement: 'required',
    applicability: 'not_applicable',
    supervision_plans: [ { id: 'p1', objectName: '堡垒机', frequency: '每季度', accessMode: '远程', centers: [ '总部' ], steps: '核查' } ],
  });
  assert.equal(notApplicableWithPlans.coverageState, 'not_applicable_with_plans');
  assert.ok(notApplicableWithPlans.warnings.some(w => w.code === 'not_applicable_with_plans'));

  const multiAndStale = evaluateItemDesignSignals({
    response_requirement: 'required',
    applicability: 'applicable',
    title: '账号权限复核',
    content_snapshot: '应每季度对账号权限进行一次复核',
    answer_updated_at: '2026-12-24T10:00:00Z',
    supervision_confirmed_at: '2026-12-20T10:00:00Z',
    supervision_plans: [
      { id: 'p1', objectName: '堡垒机日志记录', description: '检查堡垒机日志记录', frequency: '每年', accessMode: '', centers: [], steps: '' },
      { id: 'p2', objectName: '堡垒机', description: '核查账号', frequency: '每季度', accessMode: '远程', centers: [ '总部' ], steps: '抽查' },
    ],
  });
  assert.equal(multiAndStale.coverageState, 'multi_plan');
  assert.equal(multiAndStale.answerChangedAfterConfirm, true);
  assert.ok(multiAndStale.warnings.some(w => w.code === 'multi_plan'));
  assert.ok(multiAndStale.warnings.some(w => w.code === 'answer_stale'));
  assert.ok(multiAndStale.warnings.some(w => w.code === 'frequency_mismatch'));
  assert.ok(multiAndStale.warnings.some(w => w.code === 'missing_actionability'));
  assert.ok(multiAndStale.warnings.some(w => w.code === 'object_evidence_mix'));
});

test('rankPlanCandidatesForItem favors same-chapter converged plans and pushes already-linked plans last', () => {
  const item = {
    chapter_id: 'ch-8',
    title: '堡垒机双因素认证',
    content_snapshot: '运维人员登录堡垒机应采用双因素身份鉴别并记录操作审计日志',
    compliance_description: '已启用堡垒机动态口令认证',
    supervision_plans: [ { id: 'plan-linked' } ],
  };
  const allPlans = [
    {
      id: 'plan-linked', plan_number: 1, object_name: '堡垒机', master_object_name: '堡垒机',
      check_method: '上机查看', description: '检查堡垒机双因素认证配置', centers: [ '总部' ],
      linked_item_count: 5, linked_chapter_ids: [ 'ch-8' ],
    },
    {
      id: 'plan-other', plan_number: 2, object_name: '物理机房', master_object_name: '物理机房',
      check_method: '现场查看', description: '检查机房门禁与消防设施', centers: [ '总部' ],
      linked_item_count: 1, linked_chapter_ids: [ 'ch-3' ],
    },
    {
      id: 'plan-best', plan_number: 3, object_name: '运维堡垒机', master_object_name: '堡垒机',
      check_method: '上机查看', description: '核查堡垒机双因素身份鉴别及运维操作日志审计', centers: [ '总部' ],
      linked_item_count: 6, linked_chapter_ids: [ 'ch-8' ],
    },
  ];
  const ranked = rankPlanCandidatesForItem(item, allPlans);
  assert.equal(ranked[0].id, 'plan-best');
  assert.ok(ranked[0].match_reasons.includes('同章节已复用'));
  assert.ok(ranked[0].match_reasons.some(r => r.includes('已收敛 6 条款')));
  assert.equal(ranked[ranked.length - 1].id, 'plan-linked');
  assert.equal(ranked[ranked.length - 1].already_linked, true);
});

test('findSimilarPlansForDraft detects duplicate candidates and flags confirmation requirement', () => {
  const existing = [
    {
      id: 'plan-42', plan_number: 42, object_name: '堡垒机', master_object_name: '堡垒机',
      object_category: '运维安全', check_layer: '技术层面', check_method: '上机查看',
      description: '登录堡垒机检查是否开启双因素认证并核查近三个月审计日志',
      steps: '抽查5个运维账号登录记录', frequency: '每季度', centers: [ '总部' ], linked_item_count: 4,
    },
    {
      id: 'plan-99', plan_number: 99, object_name: '门禁系统', master_object_name: '门禁系统',
      object_category: '物理安全', check_layer: '物理层面', check_method: '现场查看',
      description: '现场检查机房门禁刷卡记录', steps: '查看近30天进出记录', frequency: '每月', centers: [ '总部' ], linked_item_count: 2,
    },
  ];
  const result = findSimilarPlansForDraft({
    objectName: '堡垒机',
    checkMethod: '上机查看',
    description: '登录堡垒机检查双因素认证配置及近三个月运维审计日志',
    steps: '抽查运维账号登录记录',
  }, existing);

  assert.equal(result.sameObjectCount, 1);
  assert.equal(result.requiresConfirmation, true);
  assert.equal(result.matches[0].id, 'plan-42');
  assert.ok(result.matches[0].reasons.includes('同一检查对象'));
});

test('buildDesignSummaryMetrics calculates convergence ratio and handled rate', () => {
  const metrics = buildDesignSummaryMetrics({
    required_count: 500, applicable_count: 460, covered_count: 400, exempt_count: 40,
    deferred_count: 10, uncovered_count: 10, multi_plan_count: 25,
    not_applicable_with_plans_count: 3, stale_answer_count: 5,
    active_plan_count: 160, isolated_plan_count: 32,
  });
  assert.equal(metrics.convergenceRatio, 2.5);
  assert.equal(metrics.handledRate, 96);
  assert.equal(metrics.activePlanCount, 160);
});

test('repository updateItemSupervisionLinks atomically links, unlinks, and replaces plans with audit trail', async () => {
  const calls = [];
  const client = {
    async query(sql, values = []) {
      const statement = sql.replace(/\s+/g, ' ').trim();
      calls.push({ statement, values });
      if ([ 'BEGIN', 'COMMIT', 'ROLLBACK' ].includes(statement)) return { rows: [], rowCount: 0 };
      if (statement.startsWith('SELECT psi.standard_item_id, psi.standard_number_snapshot')) {
        return { rows: [ { standard_item_id: 'item-1', standard_number_snapshot: 'STD-001' } ], rowCount: 1 };
      }
      if (statement.startsWith('SELECT id, plan_number, object_name FROM supervision_definitions')) {
        return { rows: [
          { id: 'plan-old', plan_number: 10, object_name: '旧对象' },
          { id: 'plan-new', plan_number: 20, object_name: '新对象' },
        ], rowCount: 2 };
      }
      if (statement.startsWith('DELETE FROM supervision_definition_standard_items')) return { rows: [], rowCount: 1 };
      if (statement.startsWith('SELECT count(*)::integer AS count FROM supervision_definition_standard_items')) {
        return { rows: [ { count: 0 } ], rowCount: 1 };
      }
      if (statement.startsWith('INSERT INTO supervision_definition_standard_items')) return { rows: [], rowCount: 1 };
      if (statement.startsWith('UPDATE supervision_definitions SET change_history')) return { rows: [], rowCount: 1 };
      if (statement.startsWith('INSERT INTO project_item_supervision_policies')) return { rows: [], rowCount: 1 };
      if (statement.startsWith('INSERT INTO audit_logs')) return { rows: [], rowCount: 1 };
      throw new Error('Unexpected SQL: ' + statement);
    },
    release() {},
  };
  const repo = new JointReviewRepository({ connect: async () => client });
  const res = await repo.updateItemSupervisionLinks({
    projectId: 'proj-1',
    standardItemIds: [ 'item-1' ],
    action: 'replace',
    definitionId: 'plan-old',
    targetDefinitionId: 'plan-new',
    userId: 'user-1',
  });
  assert.equal(res.action, 'replace');
  assert.equal(res.remainingLinkCount, 0);
  assert.equal(res.affectedLinks, 1);
  assert.ok(calls.some(c => c.statement.startsWith('INSERT INTO project_item_supervision_policies')));
  assert.ok(calls.some(c => c.statement.startsWith('INSERT INTO audit_logs') && c.values[1] === 'supervision_design_replace'));
});
