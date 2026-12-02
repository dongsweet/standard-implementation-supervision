'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { Pool } = require('pg');
const { parseCsv } = require('../app/lib/evidenceImportPlan');
const {
  buildDuplicateSourceIndex,
  originalSourcesFor,
} = require('../app/lib/evidenceSources');

function argument(name, fallback = null) {
  const prefix = `--${name}=`;
  const value = process.argv.slice(2).find(item => item.startsWith(prefix));
  return value ? value.slice(prefix.length) : fallback;
}

async function main() {
  const manifest = path.resolve(argument('manifest') || '');
  const duplicates = path.resolve(argument('duplicates') || '');
  const apply = process.argv.includes('--apply');
  if (!manifest || !fs.existsSync(manifest)) throw new Error('必须提供 --manifest=<staged-items.csv>');
  if (!duplicates || !fs.existsSync(duplicates)) throw new Error('必须提供 --duplicates=<duplicates.csv>');
  const rows = parseCsv(fs.readFileSync(manifest, 'utf8'));
  if (!rows.length) throw new Error('导入清单为空');
  const duplicateRows = parseCsv(fs.readFileSync(duplicates, 'utf8'));
  const duplicateIndex = buildDuplicateSourceIndex(duplicateRows);
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: 4,
    connectionTimeoutMillis: 10000,
  });
  const report = {
    mode: apply ? 'apply' : 'dry-run',
    manifestRows: rows.length,
    duplicateRows: duplicateRows.length,
    canonicalSourcesWithAliases: duplicateIndex.size,
    matched: 0,
    alreadyPopulated: 0,
    multiSourceRecords: 0,
    sourcePathCount: 0,
    unmatched: [],
    conflicts: [],
  };
  try {
    await pool.query('BEGIN');
    for (const row of rows) {
      const code = `STAGE-${String(row.stageId || '').trim()}`;
      const sources = originalSourcesFor(row.source, duplicateIndex);
      const stagedPath = String(row.stagedPath || '').trim();
      if (!sources.length || !stagedPath) {
        report.conflicts.push({ stageId: row.stageId, reason: 'source-or-staged-path-empty' });
        continue;
      }
      const found = await pool.query(`
        SELECT id, import_source_paths, import_staged_path
        FROM evidence_materials
        WHERE code = $1 AND evidence_kind = 'file'`, [ code ]);
      if (!found.rowCount) {
        report.unmatched.push({ stageId: row.stageId, code });
        continue;
      }
      if (found.rowCount > 1) {
        report.conflicts.push({ stageId: row.stageId, reason: 'multiple-evidence-records' });
        continue;
      }
      const current = found.rows[0];
      const existingSources = Array.isArray(current.import_source_paths)
        ? current.import_source_paths
        : [];
      const incomingSources = sources.map(source => source.slice(0, 4000));
      const existingComplete = existingSources.length
        && (existingSources.length === incomingSources.length)
        && existingSources.every((source, index) => source === incomingSources[index]);
      if (existingSources.length && !existingComplete) {
        report.conflicts.push({
          stageId: row.stageId,
          reason: 'existing-sources-differ',
          existing: existingSources,
          incoming: incomingSources,
        });
        continue;
      }
      if (current.import_staged_path && current.import_staged_path !== stagedPath) {
        report.conflicts.push({
          stageId: row.stageId,
          reason: 'existing-staged-path-differs',
          existing: current.import_staged_path,
          incoming: stagedPath,
        });
        continue;
      }
      if (existingComplete && current.import_staged_path === stagedPath) {
        report.alreadyPopulated += 1;
        report.matched += 1;
        report.sourcePathCount += existingSources.length;
        if (existingSources.length > 1) report.multiSourceRecords += 1;
        continue;
      }
      if (apply) {
        const updated = await pool.query(`
          UPDATE evidence_materials
          SET import_source_paths = $2::jsonb,
              import_staged_path = $3,
              updated_at = now()
          WHERE id = $1
            AND import_source_paths = '[]'::jsonb
            AND (import_staged_path IS NULL OR import_staged_path = $3)
          RETURNING id`, [
          current.id,
          JSON.stringify(incomingSources),
          stagedPath.slice(0, 4000),
        ]);
        if (updated.rowCount !== 1) {
          report.conflicts.push({ stageId: row.stageId, reason: 'concurrent-source-update' });
          continue;
        }
      }
      report.matched += 1;
      report.sourcePathCount += incomingSources.length;
      if (incomingSources.length > 1) report.multiSourceRecords += 1;
    }
    if (apply && !report.unmatched.length && !report.conflicts.length) {
      await pool.query('COMMIT');
    } else if (report.mode === 'dry-run') {
      await pool.query('ROLLBACK');
    } else {
      await pool.query('ROLLBACK');
      throw new Error('回填校验失败，已整体回滚');
    }
    process.stdout.write(JSON.stringify(report, null, 2) + '\n');
    if (report.unmatched.length || report.conflicts.length) process.exitCode = 2;
  } catch (error) {
    await pool.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    await pool.end();
  }
}

main().catch(error => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
