'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { Pool } = require('pg');
const { parseCsv } = require('../app/lib/evidenceImportPlan');
const { normalizeEvidencePeriod } = require('../app/lib/evidencePeriods');

function argument(name, fallback = null) {
  const prefix = `--${name}=`;
  const value = process.argv.slice(2).find(item => item.startsWith(prefix));
  return value ? value.slice(prefix.length) : fallback;
}

async function main() {
  const manifest = path.resolve(argument('manifest'));
  const projectId = String(argument('project') || '').trim();
  const dryRun = process.argv.includes('--dry-run');
  if (!projectId) throw new Error('必须提供 --project');
  const rows = parseCsv(fs.readFileSync(manifest, 'utf8'))
    .map(row => ({
      stageId: String(row.stageId || '').trim(),
      period: normalizeEvidencePeriod(row.period),
      category: String(row.category || '').trim(),
    }))
    .filter(row => /^[A-Z][0-9]+$/i.test(row.stageId));
  if (!rows.length) throw new Error('清单中没有可回填的 stageId');
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: 4,
    connectionTimeoutMillis: 10000,
  });
  const categoryResult = await pool.query(
    'SELECT id, name FROM evidence_categories WHERE project_id = $1',
    [ projectId ]
  );
  const categoryByName = new Map(categoryResult.rows.map(row => [ row.name, row.id ]));
  let updated = 0;
  let skipped = 0;
  let failed = 0;
  const errors = [];
  for (const row of rows) {
    const categoryId = categoryByName.get(row.category);
    if (!categoryId) {
      failed += 1;
      errors.push({ stageId: row.stageId, error: `未知分类：${row.category}` });
      continue;
    }
    const code = `STAGE-${row.stageId}`;
    if (dryRun) {
      const found = await pool.query(`
        SELECT id, evidence_period, category_id FROM evidence_materials
        WHERE project_id = $1 AND code = $2`, [ projectId, code ]);
      if (!found.rowCount) {
        skipped += 1;
      } else {
        updated += 1;
      }
      continue;
    }
    const result = await pool.query(`
      UPDATE evidence_materials
      SET evidence_period = $3, category_id = $4, category = $5, updated_at = now()
      WHERE project_id = $1 AND code = $2`,
    [ projectId, code, row.period, categoryId, row.category ]);
    if (result.rowCount) updated += result.rowCount;
    else skipped += 1;
  }
  await pool.end();
  const summary = { mode: dryRun ? 'dry-run' : 'apply', rows: rows.length, updated, skipped, failed };
  process.stdout.write(JSON.stringify({ summary, errors: errors.slice(0, 20) }, null, 2) + '\n');
  if (failed) process.exitCode = 2;
}

if (require.main === module) {
  main().catch(error => {
    console.error(error.stack || error.message);
    process.exitCode = 1;
  });
}

module.exports = { main };
