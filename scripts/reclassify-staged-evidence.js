'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { Pool } = require('pg');
const { parseCsv } = require('../app/lib/evidenceImportPlan');
const { classifyEvidenceFile, effectivePeriod } = require('../app/lib/evidenceClassification');

function argument(name, fallback = null) {
  const prefix = `--${name}=`;
  const value = process.argv.slice(2).find(item => item.startsWith(prefix));
  return value ? value.slice(prefix.length) : fallback;
}

async function main() {
  const manifest = path.resolve(argument('manifest'));
  const projectId = String(argument('project') || '').trim();
  const apply = process.argv.includes('--apply');
  if (!projectId) throw new Error('必须提供 --project');
  const rows = parseCsv(fs.readFileSync(manifest, 'utf8'))
    .filter(row => /^[A-Z][0-9]+$/i.test(String(row.stageId || '').trim()));
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: 4,
    connectionTimeoutMillis: 10000,
  });
  const categories = await pool.query(`
    SELECT id, name, is_periodic FROM evidence_categories
    WHERE project_id = $1`, [ projectId ]);
  const categoryByName = new Map(categories.rows.map(row => [ row.name, row ]));
  const changes = [];
  let applied = 0;
  for (const row of rows) {
    const filename = path.basename(String(row.stagedPath || '').replace(/\\/g, '/'));
    const category = classifyEvidenceFile({
      filename,
      currentCategory: row.category,
    });
    const period = effectivePeriod(category, row.period);
    const target = categoryByName.get(category);
    if (!target) throw new Error(`目标分类不存在：${category}`);
    if (category !== row.category || period !== row.period) {
      changes.push({
        stageId: row.stageId,
        fromCategory: row.category,
        toCategory: category,
        fromPeriod: row.period,
        toPeriod: period,
        filename,
      });
    }
    if (apply && (category !== row.category || period !== row.period)) {
      const result = await pool.query(`
        UPDATE evidence_materials e
        SET category_id = $3, category = $4, evidence_period = $5, updated_at = now()
        WHERE e.project_id = $1 AND e.code = $2`,
      [ projectId, `STAGE-${row.stageId}`, target.id, category, period ]);
      applied += result.rowCount;
    }
  }
  const categoryCounts = [ ...categoryByName.values() ].map(category => ({
    category: category.name,
    periodic: category.is_periodic,
  }));
  await pool.end();
  const summary = {
    mode: apply ? 'apply' : 'dry-run',
    scanned: rows.length,
    changed: changes.length,
    applied,
  };
  process.stdout.write(JSON.stringify({
    summary,
    categoryBehavior: categoryCounts,
    sample: changes.slice(0, 80),
  }, null, 2) + '\n');
}

if (require.main === module) {
  main().catch(error => {
    console.error(error.stack || error.message);
    process.exitCode = 1;
  });
}

module.exports = { main };
