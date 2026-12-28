'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  buildAssignmentForm,
  normalizeDetails,
  placeholderTokens,
  splitOptions,
  validateSubmittedAssignmentText,
} = require('../app/lib/answerAssignment');

const standardText = '要求信息系统、组件或服务的开发商在开发过程的初始阶段定义质量度量标准，并以[选择：[赋值：云服务商定义的频率]；[赋值：云服务商定义的项目审查里程碑]；交付时]为节点，检查质量度量标准的落实情况；';
const existing = [
  {
    type: 'selection',
    label: '[赋值：云服务商定义的频率]；[赋值：云服务商定义的项目审查里程碑]；交付时',
    value: '云服务商定义的频率',
    selected: true,
    placeholder: '[选择：[赋值：云服务商定义的频率]；[赋值：云服务商定义的项目审查里程碑]；交付时]',
    placeholderId: '31168-2023-06042#1',
    parentSelectionId: null,
    reviewRequired: false,
  },
  {
    type: 'assignment',
    label: '云服务商定义的频率',
    value: '每年一次',
    selected: true,
    placeholder: '[赋值：云服务商定义的频率]',
    placeholderId: '31168-2023-06042#2',
    parentSelectionId: '31168-2023-06042#1',
    reviewRequired: false,
  },
  {
    type: 'assignment',
    label: '云服务商定义的项目审查里程碑',
    value: null,
    selected: false,
    placeholder: '[赋值：云服务商定义的项目审查里程碑]',
    placeholderId: '31168-2023-06042#3',
    parentSelectionId: '31168-2023-06042#1',
    reviewRequired: false,
  },
];

test('parses nested placeholders and keeps semicolons inside assignment brackets', () => {
  const tokens = placeholderTokens(standardText);
  assert.equal(tokens.length, 1);
  assert.equal(tokens[0].type, 'selection');
  assert.deepEqual(splitOptions(tokens[0].body), [
    '[赋值：云服务商定义的频率]',
    '[赋值：云服务商定义的项目审查里程碑]',
    '交付时',
  ]);
});

test('builds a linked multi-select form for existing selection answers', () => {
  const form = buildAssignmentForm(standardText, existing);
  assert.equal(form.hasStructuredControls, true);
  assert.equal(form.controls.length, 1);
  const selection = form.controls[0];
  assert.equal(selection.kind, 'selection');
  assert.deepEqual(selection.options.map(option => option.label), [
    '云服务商定义的频率',
    '云服务商定义的项目审查里程碑',
    '交付时',
  ]);
  assert.deepEqual(selection.options.map(option => option.selected), [ true, false, false ]);
  assert.deepEqual(selection.options.map(option => option.assignmentValue), [ '每年一次', '', '' ]);
  assert.equal(selection.options[2].assignmentPlaceholder, '');
});

test('normalizes selected branches and never persists an unselected marker', () => {
  const result = normalizeDetails([ {
    type: 'selection',
    placeholderId: 'selection:1',
    selectedValues: [ '[赋值：云服务商定义的频率]' ],
    value: '[赋值：云服务商定义的频率]',
    selected: true,
  }, {
    type: 'assignment',
    placeholder: '[赋值：云服务商定义的频率]',
    placeholderId: 'selection:1:assignment:1',
    parentSelectionId: 'selection:1',
    label: '云服务商定义的频率',
    value: '每年一次',
    selected: true,
  } ], standardText);

  assert.equal(result.clauseAssignment, '选择：云服务商定义的频率\n云服务商定义的频率：每年一次');
  assert.equal(result.details.length, 2);
  assert.equal(result.details[0].type, 'selection');
  assert.deepEqual(result.details[0].selectedValues, [ '[赋值：云服务商定义的频率]' ]);
  assert.equal(result.details[1].parentSelectionId, 'selection:1');
  assert.equal(result.details.some(detail => detail.value === '未选中'), false);
});

test('supports assignments nested inside a prefixed selection option', () => {
  const form = buildAssignmentForm(
    '若登录失败达到[选择：达到[赋值：云服务商定义的时间段]；由管理员解锁]，则锁定账号。',
    [ {
      type: 'selection', placeholderId: 'selection:1',
      selectedValues: [ '达到[赋值：云服务商定义的时间段]' ],
    }, {
      type: 'assignment', parentSelectionId: 'selection:1', selected: true,
      placeholder: '[赋值：云服务商定义的时间段]', value: '30分钟',
    } ]
  );
  const selection = form.controls.find(control => control.kind === 'selection');
  const nested = selection.options.find(option => option.assignmentPlaceholder);
  assert.equal(nested.label, '达到云服务商定义的时间段');
  assert.equal(nested.assignmentLabel, '云服务商定义的时间段');
  assert.equal(nested.assignmentPlaceholder, '[赋值：云服务商定义的时间段]');
  assert.equal(nested.selected, true);
  assert.equal(nested.assignmentValue, '30分钟');
  const normalized = normalizeDetails([
    {
      type: 'selection', placeholderId: 'selection:1', selected: true,
      placeholder: '[选择：达到[赋值：云服务商定义的时间段]；由管理员解锁]',
      selectedValues: [ '达到[赋值：云服务商定义的时间段]' ],
    },
    {
      type: 'assignment', parentSelectionId: 'selection:1', selected: true,
      placeholder: '[赋值：云服务商定义的时间段]', value: '30分钟',
    },
  ], '若登录失败达到[选择：达到[赋值：云服务商定义的时间段]；由管理员解锁]，则锁定账号。');
  assert.equal(
    normalized.clauseAssignment,
    '选择：达到云服务商定义的时间段\n云服务商定义的时间段：30分钟'
  );
});

test('supports selecting multiple options and their independent assignment values', () => {
  const result = normalizeDetails([ {
    type: 'selection',
    placeholderId: 'selection:1',
    selectedValues: [
      '[赋值：云服务商定义的频率]',
      '[赋值：云服务商定义的项目审查里程碑]',
    ],
    selected: true,
  }, {
    type: 'assignment',
    placeholder: '[赋值：云服务商定义的频率]',
    placeholderId: 'frequency',
    parentSelectionId: 'selection:1',
    label: '云服务商定义的频率',
    value: '每年一次',
    selected: true,
  }, {
    type: 'assignment',
    placeholder: '[赋值：云服务商定义的项目审查里程碑]',
    placeholderId: 'milestone',
    parentSelectionId: 'selection:1',
    label: '云服务商定义的项目审查里程碑',
    value: '设计评审',
    selected: true,
  } ], standardText);

  assert.equal(result.details.filter(detail => detail.type === 'selection').length, 1);
  assert.equal(result.details[0].selectedValues.length, 2);
  assert.equal(result.details.filter(detail => detail.type === 'assignment').length, 2);
  assert.match(result.clauseAssignment, /项目审查里程碑：设计评审/);
  assert.doesNotMatch(result.clauseAssignment, /未选中/);
});

test('does not create child assignment details for an unselected option', () => {
  const result = normalizeDetails([ {
    type: 'selection',
    placeholderId: 'selection:1',
    selectedValues: [ '[赋值：云服务商定义的频率]' ],
    selected: true,
  }, {
    type: 'assignment',
    placeholder: '[赋值：云服务商定义的项目审查里程碑]',
    placeholderId: 'milestone',
    parentSelectionId: 'selection:1',
    label: '云服务商定义的项目审查里程碑',
    value: '',
    selected: true,
  } ], standardText);

  assert.deepEqual(result.details.map(detail => detail.placeholder), [
    '[选择：[赋值：云服务商定义的频率]；[赋值：云服务商定义的项目审查里程碑]；交付时]',
    '[赋值：云服务商定义的频率]',
  ]);
});

test('validateSubmittedAssignmentText handles no-placeholder, single, multi, and nested clauses with per-clause examples', () => {
  // 1. No placeholder clause -> non-empty assignment is rejected
  const noPlaceholder = validateSubmittedAssignmentText('在进行计算机机房设计时，满足GB 50174 的相关规定。', '火灾');
  assert.equal(noPlaceholder.valid, false);
  assert.match(noPlaceholder.errors[0], /不包含赋值或选择占位符/);
  assert.match(noPlaceholder.example, /留空/);

  // 2. Single plain assignment -> bare value and key:value both allowed
  const threatClause = '识别[赋值：云服务商定义的物理和环境威胁（如火灾、电磁泄漏等）]并采取防护措施。';
  assert.equal(validateSubmittedAssignmentText(threatClause, '火灾').valid, true);
  assert.equal(validateSubmittedAssignmentText(threatClause, '自建机房：火灾；租赁机房：火灾与水灾\n每日 08:00 巡检').valid, true);
  assert.equal(
    validateSubmittedAssignmentText(
      threatClause,
      '云服务商定义的物理和环境威胁（如火灾、电磁泄漏等）：火灾'
    ).valid,
    true,
  );

  // Single assignment rejects wrong placeholder key, English colon on key, empty value, or raw placeholder
  const singleWrongKey = validateSubmittedAssignmentText(threatClause, '云服务商定义的物理威胁：火灾');
  assert.equal(singleWrongKey.valid, false);
  assert.match(singleWrongKey.errors[0], /不匹配/);
  assert.match(singleWrongKey.example, /云服务商定义的物理和环境威胁（如火灾、电磁泄漏等）：具体内容/);

  const singleGenericKey = validateSubmittedAssignmentText(threatClause, '赋值：火灾');
  assert.equal(singleGenericKey.valid, false);
  assert.match(singleGenericKey.errors[0], /不匹配/);

  const singleAsciiColon = validateSubmittedAssignmentText(
    threatClause,
    '云服务商定义的物理和环境威胁（如火灾、电磁泄漏等）:火灾'
  );
  assert.equal(singleAsciiColon.valid, false);
  assert.match(singleAsciiColon.errors[0], /中文冒号/);

  const singleEmptyValue = validateSubmittedAssignmentText(
    threatClause,
    '云服务商定义的物理和环境威胁（如火灾、电磁泄漏等）：'
  );
  assert.equal(singleEmptyValue.valid, false);
  assert.match(singleEmptyValue.errors[0], /缺少赋值内容/);

  const rawPlaceholder = validateSubmittedAssignmentText(
    threatClause,
    '[赋值：云服务商定义的物理和环境威胁（如火灾、电磁泄漏等）]'
  );
  assert.equal(rawPlaceholder.valid, false);
  assert.match(rawPlaceholder.errors[0], /原文占位符/);

  // 3. Multiple plain assignments -> require explicit Chinese colon key:value for every placeholder
  const multiClause = '按照[赋值：云服务商定义的频率]对[赋值：云服务商定义的物理访问设备]进行盘点。';
  assert.equal(
    validateSubmittedAssignmentText(
      multiClause,
      '云服务商定义的频率：每季度\n云服务商定义的物理访问设备：钥匙、门禁卡'
    ).valid,
    true,
  );
  const multiBare = validateSubmittedAssignmentText(multiClause, '季度\n钥匙、门禁卡');
  assert.equal(multiBare.valid, false);
  assert.match(multiBare.example, /云服务商定义的频率：具体内容\n云服务商定义的物理访问设备：具体内容/);

  const multiMissingOne = validateSubmittedAssignmentText(multiClause, '云服务商定义的频率：每季度');
  assert.equal(multiMissingOne.valid, false);
  assert.match(multiMissingOne.errors[0], /缺少必填赋值项“云服务商定义的物理访问设备”/);
  assert.match(multiMissingOne.example, /云服务商定义的物理访问设备：具体内容/);

  // 4. Selection + nested assignment
  assert.equal(
    validateSubmittedAssignmentText(
      standardText,
      '选择：云服务商定义的频率\n云服务商定义的频率：每年一次'
    ).valid,
    true,
  );
  assert.equal(
    validateSubmittedAssignmentText(standardText, '选择：交付时').valid,
    true,
  );

  // Selection with missing nested assignment
  const missingNested = validateSubmittedAssignmentText(standardText, '选择：云服务商定义的频率');
  assert.equal(missingNested.valid, false);
  assert.match(missingNested.errors[0], /缺少对应赋值项“云服务商定义的频率”/);
  assert.match(missingNested.example, /选择：云服务商定义的频率\n云服务商定义的频率：具体内容/);

  // Selection with unselected nested assignment filled
  const unselectedNested = validateSubmittedAssignmentText(
    standardText,
    '选择：交付时\n云服务商定义的频率：每年一次'
  );
  assert.equal(unselectedNested.valid, false);
  assert.match(unselectedNested.errors[0], /未选择/);

  // Selection with invalid option
  const invalidOption = validateSubmittedAssignmentText(standardText, '选择：不存在的选项');
  assert.equal(invalidOption.valid, false);
  assert.match(invalidOption.errors[0], /不在本条款可选范围内/);
  assert.match(invalidOption.example, /可选项：/);

  // Selection + nested assignment where second key uses English colon
  const secondLineAscii = validateSubmittedAssignmentText(
    standardText,
    '选择：云服务商定义的频率\n云服务商定义的频率:每年一次'
  );
  assert.equal(secondLineAscii.valid, false);
  assert.match(secondLineAscii.errors[0], /中文冒号/);
});
