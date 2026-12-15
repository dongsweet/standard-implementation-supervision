'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  evidenceAliases,
  sourceDirectoryAliases,
} = require('../app/lib/evidenceDescriptors');
const { AnswerEvidenceDescriptorRepository } = require('../app/repository/answerEvidenceDescriptors');

const root = path.join(__dirname, '..');

test('derives weak aliases only from numbered source directories that carry a title', () => {
  const aliases = sourceDirectoryAliases([
    '9 数据保护\\新疆-数据安全章节证据材料2.0\\11040 中心审计报告\\报告.docx',
    '10 配置管理\\8017\\8017\\文件.pdf',
    '供应链\\2026\\2026\\材料.pdf',
    '11 维护\\11054 文件hash检测截图\\材料.docx',
  ]);
  assert.ok(aliases.includes('11040中心审计报告'));
  assert.ok(aliases.includes('11054文件hash检测截图'));
  assert.equal(aliases.includes('8017'), false);
  assert.equal(aliases.includes('2026'), false);
  assert.equal(aliases.includes('9数据保护'), false);
  assert.equal(aliases.includes('供应链'), false);
});

test('keeps source path basenames in strong aliases and directory names out of them', () => {
  const aliases = evidenceAliases({
    name: '审计报告',
    originalFilename: '审计报告.docx',
    sourcePaths: [ '9 数据保护\\11040 中心审计报告\\新疆省级政务云2026年第2季度运维审计报告.docx' ],
  });
  assert.ok(aliases.includes('新疆省级政务云2026年第2季度运维审计报告'));
  assert.ok(aliases.includes('新疆省级政务云2026年第2季度运维审计报告docx'));
  assert.equal(aliases.includes('11040中心审计报告'), false);
});

test('refreshes source path aliases with explicit kinds without removing strong aliases', async () => {
  const queries = [];
  const client = {
    async query(sql, values = []) {
      const statement = String(sql).replace(/\s+/g, ' ').trim();
      queries.push({ statement, values });
      return { rows: [], rowCount: 1 };
    },
  };
  const repository = new AnswerEvidenceDescriptorRepository({});
  await repository.refreshAliases(client, 'evidence-1', {
    name: '审计报告',
    originalFilename: '审计报告.docx',
    sourcePaths: [ '9 数据保护\\11040 中心审计报告\\新疆省级政务云2026年第2季度运维审计报告.docx' ],
  });
  const inserts = queries.filter(query => query.statement.startsWith('INSERT INTO evidence_aliases'));
  assert.ok(inserts.some(query => query.values.includes('11040中心审计报告')
    && query.statement.includes("'source_path_dir'")));
  assert.ok(inserts.some(query => query.values.includes('新疆省级政务云2026年第2季度运维审计报告')
    && query.statement.includes("'name'")));
  assert.ok(queries.some(query => query.statement === 'DELETE FROM evidence_aliases WHERE evidence_id = $1'));
});

test('rename and metadata updates pass existing source paths back into alias refresh', () => {
  const repository = fs.readFileSync(path.join(root, 'app/repository/evidence.js'), 'utf8');
  const refreshCalls = repository.match(/refreshAliases\([\s\S]*?\}\);/g) || [];
  assert.equal(refreshCalls.length, 2);
  for (const call of refreshCalls) {
    assert.match(call, /sourcePaths: result\.rows\[0\]\.import_source_paths \|\| \[\]/);
  }
});

test('exact matching uses source directory aliases only when no strong alias matched', () => {
  const matching = fs.readFileSync(path.join(root, 'app/repository/evidenceMatch.js'), 'utf8');
  assert.match(matching, /WITH strong_matches AS/);
  assert.match(matching, /alias_match\.alias_kind <> 'source_path_dir'/);
  assert.match(matching, /weak_matches AS/);
  assert.match(matching, /alias_match\.alias_kind = 'source_path_dir'/);
  assert.match(matching, /NOT EXISTS \([\s\S]*FROM strong_matches strong WHERE strong\.descriptor_id = d\.id/);
  const weakSection = matching.slice(matching.indexOf('weak_matches AS'));
  assert.match(weakSection, /alias IN \(d\.normalized_value, d\.normalized_title\)/);
  assert.doesNotMatch(weakSection, /alias IN \([\s\S]*d\.evidence_code/);
  assert.match(weakSection, /GROUP BY d\.id\s+HAVING count\(DISTINCT e\.id\) = 1 AND count\(DISTINCT v\.id\) = 1/);
  assert.match(matching, /SELECT \* FROM strong_matches\s+UNION ALL\s+SELECT \* FROM weak_matches/);
});

test('backfills source path aliases from stored source paths', () => {
  const migration = fs.readFileSync(
    path.join(root, 'db/migrations/063_evidence_source_path_aliases.js'), 'utf8');
  assert.match(migration, /jsonb_array_elements_text\(COALESCE\(e\.import_source_paths/);
  assert.match(migration, /regexp_split_to_table/);
  assert.match(migration, /'source_path_dir'/);
  assert.match(migration, /ON CONFLICT \(alias, evidence_id\) DO NOTHING/);
  assert.match(migration, /char_length\(alias\) >= 4/);
});
