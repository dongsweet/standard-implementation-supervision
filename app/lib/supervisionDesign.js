'use strict';

const { normalizeDefinition, normalizeText, scoreDefinition, similarity } = require('./dedupe');
const {
  answerFrequency,
  evidenceCategory,
  frequenciesIn,
  standardFrequencies,
} = require('./jointReviewRules');

const EVIDENCE_TERMS = /记录|报告|清单|列表|台账|日志|截图|文档|材料|通知|邮件|合同|协议|规程|计划|方案|工单|凭证|审批表|登记表/;
const SUPERVISION_MODES = new Set([ 'required', 'exempt', 'deferred' ]);
const DESIGN_FILTERS = new Set([
  '', 'uncovered', 'covered', 'multi_plan', 'exempt', 'not_applicable_with_plans', 'stale',
]);

function normalizeSupervisionMode(value) {
  const mode = String(value || '').trim();
  return SUPERVISION_MODES.has(mode) ? mode : 'required';
}

function normalizeDesignFilter(value) {
  const filter = String(value || '').trim();
  return DESIGN_FILTERS.has(filter) ? filter : '';
}

function tokenizeChineseAndWords(text) {
  const normalized = normalizeText(text);
  if (!normalized) return new Set();
  const tokens = new Set();
  for (const part of normalized.split(/\s+/)) {
    if (!part) continue;
    if (/^[a-z0-9_-]+$/i.test(part)) {
      if (part.length >= 2) tokens.add(part);
      continue;
    }
    if (part.length <= 4) {
      if (part.length >= 2) tokens.add(part);
    } else {
      for (let i = 0; i <= part.length - 2; i += 1) {
        tokens.add(part.slice(i, i + 2));
      }
    }
  }
  return tokens;
}

function tokenOverlapScore(leftText, rightText) {
  const left = tokenizeChineseAndWords(leftText);
  const right = tokenizeChineseAndWords(rightText);
  if (!left.size || !right.size) return 0;
  let shared = 0;
  for (const token of left) {
    if (right.has(token)) shared += 1;
  }
  return (2 * shared) / (left.size + right.size);
}

function parseTimestamp(value) {
  if (!value) return null;
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? time : null;
}

function evaluateItemDesignSignals(item = {}) {
  const plans = Array.isArray(item.supervision_plans) ? item.supervision_plans : [];
  const responseRequirement = item.response_requirement || 'required';
  const applicability = item.applicability || 'unspecified';
  const mode = normalizeSupervisionMode(item.supervision_mode);
  const answerUpdatedAt = parseTimestamp(item.answer_updated_at);
  const confirmedAt = parseTimestamp(item.supervision_confirmed_at);
  const answerChangedAfterConfirm = Boolean(
    responseRequirement === 'required'
    && answerUpdatedAt !== null
    && confirmedAt !== null
    && answerUpdatedAt > confirmedAt + 1000
  );

  let coverageState = 'covered';
  if (responseRequirement === 'not_required') {
    coverageState = 'not_required';
  } else if (applicability === 'not_applicable') {
    coverageState = plans.length > 0 ? 'not_applicable_with_plans' : 'not_applicable';
  } else if (mode === 'exempt') {
    coverageState = 'exempt';
  } else if (mode === 'deferred') {
    coverageState = 'deferred';
  } else if (plans.length === 0) {
    coverageState = 'uncovered';
  } else if (plans.length >= 2) {
    coverageState = 'multi_plan';
  }

  const warnings = [];
  if (coverageState === 'not_applicable_with_plans') {
    warnings.push({
      code: 'not_applicable_with_plans',
      severity: 'warning',
      message: `应答已标记不适用，但仍关联 ${plans.length} 条检查方案，建议解除关联`,
    });
  }
  if (mode === 'exempt' && plans.length > 0) {
    warnings.push({
      code: 'exempt_with_plans',
      severity: 'info',
      message: `已标记“无需持续监督”，但仍挂有 ${plans.length} 条方案，可按需解除`,
    });
  }
  if (coverageState === 'multi_plan') {
    warnings.push({
      code: 'multi_plan',
      severity: 'info',
      message: `当前关联 ${plans.length} 条检查方案，建议核查能否合并收敛`,
    });
  }
  if (answerChangedAfterConfirm) {
    warnings.push({
      code: 'answer_stale',
      severity: 'warning',
      message: '项目应答在最近一次监督确认后有更新，请复核当前监督策略',
    });
  }

  const requiredFreqs = new Set([
    ...standardFrequencies([ {
      title: item.title,
      content: item.content_snapshot,
      explanation: item.explanation_snapshot,
    } ]),
    ...answerFrequency({
      clause_assignment: item.clause_assignment,
      compliance_description: item.compliance_description,
      assignment_details: item.assignment_details,
    }),
  ]);

  let missingActionabilityCount = 0;
  let frequencyMismatchCount = 0;
  let objectEvidenceMixCount = 0;

  for (const plan of plans) {
    const missingFields = [];
    if (!String(plan.frequency || '').trim()) missingFields.push('执行频率');
    if (!String(plan.accessMode || '').trim()) missingFields.push('远程/现场');
    if (!Array.isArray(plan.centers) || !plan.centers.length) missingFields.push('适用机构');
    if (!String(plan.steps || '').trim()) missingFields.push('检查步骤');
    if (missingFields.length >= 2) missingActionabilityCount += 1;

    const plannedFreqs = frequenciesIn(plan.frequency);
    if (plannedFreqs.length && requiredFreqs.size && !plannedFreqs.some(value => requiredFreqs.has(value))) {
      frequencyMismatchCount += 1;
    }

    if (evidenceCategory(plan.objectCategory || plan.masterCategory)
      || (EVIDENCE_TERMS.test(String(plan.objectName || '')) && EVIDENCE_TERMS.test(String(plan.description || '')))) {
      objectEvidenceMixCount += 1;
    }
  }

  if (missingActionabilityCount > 0) {
    warnings.push({
      code: 'missing_actionability',
      severity: 'info',
      message: `${missingActionabilityCount} 条关联方案缺少频率/方式/步骤等落地要素`,
    });
  }
  if (frequencyMismatchCount > 0) {
    warnings.push({
      code: 'frequency_mismatch',
      severity: 'warning',
      message: `方案频率与应答/条款周期（${Array.from(requiredFreqs).join('、')}）不一致，请确认抽查口径`,
    });
  }
  if (objectEvidenceMixCount > 0) {
    warnings.push({
      code: 'object_evidence_mix',
      severity: 'info',
      message: '检查对象疑似混入记录/文档/台账词，建议挂到规范系统/组件对象上',
    });
  }

  return {
    coverageState,
    supervisionMode: mode,
    answerChangedAfterConfirm,
    warnings,
  };
}

function rankPlanCandidatesForItem(item, allPlans = [], filters = {}) {
  const search = normalizeText(filters.search || '');
  const objectId = String(filters.objectId || '').trim();
  const category = String(filters.category || '').trim();
  const checkMethod = String(filters.checkMethod || '').trim();
  const center = String(filters.center || '').trim();
  const limit = Math.max(1, Math.min(Number(filters.limit) || 40, 100));

  const linkedPlanIds = new Set(
    (Array.isArray(item?.supervision_plans) ? item.supervision_plans : [])
      .map(plan => String(plan.id || ''))
      .filter(Boolean)
  );
  const itemChapterId = String(item?.chapter_id || '');
  const itemText = [
    item?.title,
    item?.content_snapshot,
    item?.compliance_description,
    item?.actual_evidence,
    ...(Array.isArray(item?.heading_path_snapshot) ? item.heading_path_snapshot.map(h => h.title) : []),
  ].filter(Boolean).join(' ');

  const scored = [];
  for (const plan of allPlans) {
    if (objectId && String(plan.canonical_object_id || '') !== objectId) continue;
    if (category && String(plan.master_category || plan.object_category || '') !== category) continue;
    if (checkMethod && !String(plan.check_method || '').includes(checkMethod)) continue;
    const planCenters = Array.isArray(plan.centers) ? plan.centers : [];
    if (center && !planCenters.includes(center)) continue;

    const planNumberStr = String(plan.plan_number || '').padStart(3, '0');
    const searchable = normalizeText([
      planNumberStr,
      plan.object_name,
      plan.master_object_name,
      plan.master_category,
      plan.object_category,
      plan.check_method,
      plan.description,
      plan.steps,
      plan.frequency,
      ...(plan.linked_standard_numbers || []),
    ].filter(Boolean).join(' '));
    if (search && !searchable.includes(search)) continue;

    const alreadyLinked = linkedPlanIds.has(String(plan.id));
    const linkedItemCount = Number(plan.linked_item_count || 0);
    const chapterIds = Array.isArray(plan.linked_chapter_ids) ? plan.linked_chapter_ids.map(String) : [];
    const sameChapter = Boolean(itemChapterId && chapterIds.includes(itemChapterId));

    const planText = [
      plan.master_object_name || plan.object_name,
      plan.master_category || plan.object_category,
      plan.check_method,
      plan.description,
      plan.steps,
    ].filter(Boolean).join(' ');

    const textScore = itemText ? tokenOverlapScore(itemText, planText) : 0;
    const convergenceBonus = linkedItemCount >= 2 ? Math.min(0.18, 0.04 * Math.log2(linkedItemCount)) : 0;
    const chapterBonus = sameChapter ? 0.35 : 0;
    const searchExactBonus = search && (planNumberStr === search || normalizeText(plan.object_name) === search) ? 0.5 : 0;
    const score = Number((chapterBonus + textScore * 0.65 + convergenceBonus + searchExactBonus).toFixed(4));

    const matchReasons = [];
    if (sameChapter) matchReasons.push('同章节已复用');
    if (textScore >= 0.16) matchReasons.push('内容高度相关');
    else if (textScore >= 0.08) matchReasons.push('关键词相关');
    if (linkedItemCount >= 2) matchReasons.push(`已收敛 ${linkedItemCount} 条款`);

    scored.push({
      ...plan,
      already_linked: alreadyLinked,
      same_chapter: sameChapter,
      score,
      match_reasons: matchReasons,
    });
  }

  scored.sort((left, right) => {
    if (left.already_linked !== right.already_linked) return left.already_linked ? 1 : -1;
    if (right.score !== left.score) return right.score - left.score;
    const countDiff = Number(right.linked_item_count || 0) - Number(left.linked_item_count || 0);
    if (countDiff !== 0) return countDiff;
    return Number(left.plan_number || 0) - Number(right.plan_number || 0);
  });

  return scored.slice(0, limit);
}

function findSimilarPlansForDraft(draft = {}, allPlans = [], options = {}) {
  const excludeId = String(options.excludeId || '');
  const threshold = Number.isFinite(Number(options.threshold)) ? Number(options.threshold) : 0.35;
  const limit = Math.max(1, Math.min(Number(options.limit) || 8, 20));

  const draftFields = {
    object_name: String(draft.objectName || draft.object_name || '').trim(),
    object_category: String(draft.objectCategory || draft.object_category || '').trim(),
    check_layer: String(draft.checkLayer || draft.check_layer || '').trim(),
    check_method: String(draft.checkMethod || draft.check_method || '').trim(),
    description: String(draft.description || '').trim(),
    steps: String(draft.steps || '').trim(),
    frequency: String(draft.frequency || '').trim(),
  };
  const normalizedDraft = normalizeDefinition(draftFields);
  const draftObjectKey = normalizeText(draftFields.object_name).replace(/\s+/g, '');
  const hasDescription = Boolean(draftFields.description);

  const matches = [];
  for (const plan of allPlans) {
    if (excludeId && String(plan.id) === excludeId) continue;
    const planObjectKey = normalizeText(plan.master_object_name || plan.object_name).replace(/\s+/g, '');
    const sameObject = Boolean(draftObjectKey && planObjectKey && draftObjectKey === planObjectKey);

    const normalizedPlan = normalizeDefinition(plan);
    const weightedScore = hasDescription ? scoreDefinition(normalizedDraft, normalizedPlan) : 0;
    const descSim = hasDescription ? similarity(normalizedDraft.description, normalizedPlan.description) : 0;
    const overlapSim = hasDescription
      ? tokenOverlapScore(`${draftFields.object_name} ${draftFields.description} ${draftFields.steps}`, `${plan.object_name} ${plan.description} ${plan.steps || ''}`)
      : 0;
    const combinedScore = Number(Math.max(weightedScore, descSim * 0.85, overlapSim * 0.9).toFixed(3));

    if (!sameObject && combinedScore < threshold) continue;

    const reasons = [];
    if (sameObject) reasons.push('同一检查对象');
    if (normalizedDraft.normalizedHash === normalizedPlan.normalizedHash && hasDescription) {
      reasons.push('方案内容几乎一致');
    } else if (combinedScore >= 0.55) {
      reasons.push(`高相似（${Math.round(combinedScore * 100)}%）`);
    } else if (combinedScore >= threshold) {
      reasons.push(`内容相近（${Math.round(combinedScore * 100)}%）`);
    }
    const sameMethod = Boolean(
      draftFields.check_method
      && plan.check_method
      && normalizeText(draftFields.check_method) === normalizeText(plan.check_method)
    );
    if (sameMethod) reasons.push('检查方法相同');

    const requiresReason = Boolean(
      (normalizedDraft.normalizedHash === normalizedPlan.normalizedHash && hasDescription)
      || combinedScore >= 0.52
      || (sameObject && sameMethod && combinedScore >= 0.35)
    );

    matches.push({
      id: plan.id,
      planNumber: plan.plan_number,
      objectName: plan.object_name,
      masterObjectName: plan.master_object_name || plan.object_name,
      objectCategory: plan.master_category || plan.object_category || '',
      checkMethod: plan.check_method || '',
      frequency: plan.frequency || '',
      accessMode: plan.access_mode || '',
      description: plan.description || '',
      centers: Array.isArray(plan.centers) ? plan.centers : [],
      linkedItemCount: Number(plan.linked_item_count || 0),
      sameObject,
      score: combinedScore,
      requiresReason,
      reasons,
    });
  }

  matches.sort((left, right) => {
    if (left.requiresReason !== right.requiresReason) return left.requiresReason ? -1 : 1;
    if (left.sameObject !== right.sameObject) return left.sameObject ? -1 : 1;
    if (right.score !== left.score) return right.score - left.score;
    return Number(right.linkedItemCount || 0) - Number(left.linkedItemCount || 0);
  });

  const topMatches = matches.slice(0, limit);
  const sameObjectCount = matches.filter(item => item.sameObject).length;
  const requiresConfirmation = topMatches.some(item => item.requiresReason);

  return {
    matches: topMatches,
    sameObjectCount,
    requiresConfirmation,
  };
}

function buildDesignSummaryMetrics(row = {}) {
  const requiredCount = Number(row.required_count || 0);
  const applicableCount = Number(row.applicable_count || 0);
  const coveredCount = Number(row.covered_count || 0);
  const exemptCount = Number(row.exempt_count || 0);
  const deferredCount = Number(row.deferred_count || 0);
  const uncoveredCount = Number(row.uncovered_count || 0);
  const multiPlanCount = Number(row.multi_plan_count || 0);
  const notApplicableWithPlansCount = Number(row.not_applicable_with_plans_count || 0);
  const staleAnswerCount = Number(row.stale_answer_count || 0);
  const activePlanCount = Number(row.active_plan_count || 0);
  const isolatedPlanCount = Number(row.isolated_plan_count || 0);
  const convergenceRatio = activePlanCount > 0 ? Number((coveredCount / activePlanCount).toFixed(1)) : 0;
  const designDenominator = Math.max(0, coveredCount + uncoveredCount + exemptCount + deferredCount);
  const handledRate = designDenominator > 0
    ? Math.round(((coveredCount + exemptCount) * 100) / designDenominator)
    : 0;

  return {
    requiredCount,
    applicableCount,
    coveredCount,
    exemptCount,
    deferredCount,
    uncoveredCount,
    multiPlanCount,
    notApplicableWithPlansCount,
    staleAnswerCount,
    activePlanCount,
    isolatedPlanCount,
    convergenceRatio,
    handledRate,
  };
}

module.exports = {
  DESIGN_FILTERS,
  SUPERVISION_MODES,
  buildDesignSummaryMetrics,
  evaluateItemDesignSignals,
  findSimilarPlansForDraft,
  normalizeDesignFilter,
  normalizeSupervisionMode,
  rankPlanCandidatesForItem,
  tokenOverlapScore,
};
