'use strict';

const { Pool } = require('pg');
const { AnswerEvidenceDescriptorRepository } = require('../app/repository/answerEvidenceDescriptors');

function argument(name, fallback = '') {
  const prefix = `--${name}=`;
  const value = process.argv.slice(2).find(item => item.startsWith(prefix));
  return value ? value.slice(prefix.length) : fallback;
}

async function main() {
  const projectId = String(argument('project') || '').trim();
  const apply = process.argv.includes('--apply');
  if (!projectId) throw new Error('必须提供 --project=<项目ID>');
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: 4,
    connectionTimeoutMillis: 10000,
  });
  const descriptorRepository = new AnswerEvidenceDescriptorRepository(pool);
  const report = {
    mode: apply ? 'apply' : 'dry-run',
    legacyDescriptorEvidence: 0,
    legacyAnswerLinks: 0,
    answers: 0,
    descriptors: 0,
    files: 0,
    aliases: 0,
    descriptorsWithCandidates: 0,
    reconciledDescriptorStates: 0,
    removedLegacyDescriptorEvidence: 0,
  };
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const legacy = await client.query(`
      SELECT
        (SELECT count(*)::integer FROM evidence_materials
         WHERE project_id = $1 AND evidence_kind = 'descriptor') AS descriptor_count,
        (SELECT count(*)::integer
         FROM answer_evidence ae
         JOIN evidence_materials e ON e.id = ae.evidence_id
         WHERE e.project_id = $1 AND e.evidence_kind = 'descriptor') AS link_count`, [ projectId ]);
    report.legacyDescriptorEvidence = legacy.rows[0].descriptor_count;
    report.legacyAnswerLinks = legacy.rows[0].link_count;
    const answers = await client.query(`
      SELECT id, project_id, cloud_center_id, actual_evidence
      FROM project_standard_answers
      WHERE project_id = $1
        AND btrim(COALESCE(actual_evidence, '')) <> ''
      ORDER BY id`, [ projectId ]);
    for (const answer of answers.rows) {
      const count = await descriptorRepository.syncForAnswer(client, {
        answerId: answer.id,
        projectId: answer.project_id,
        cloudCenterId: answer.cloud_center_id,
        value: answer.actual_evidence,
      });
      report.answers += 1;
      report.descriptors += count;
    }
    const files = await client.query(`
      SELECT e.id, e.name, e.import_source_paths,
             v.original_filename
      FROM evidence_materials e
      JOIN evidence_versions v ON v.evidence_id = e.id AND v.is_current = true
      WHERE e.project_id = $1 AND e.evidence_kind = 'file'
      ORDER BY e.id`, [ projectId ]);
    for (const evidence of files.rows) {
      const aliases = await descriptorRepository.refreshAliases(client, evidence.id, {
        name: evidence.name,
        originalFilename: evidence.original_filename,
        sourcePaths: evidence.import_source_paths || [],
      });
      report.files += 1;
      report.aliases += aliases;
    }
    const candidateResult = await client.query(`
      SELECT count(*)::integer AS descriptor_count
      FROM answer_evidence_descriptors d
      WHERE d.project_id = $1 AND d.is_active
        AND EXISTS (
          SELECT 1
          FROM evidence_aliases a
          JOIN evidence_materials e ON e.id = a.evidence_id
          WHERE e.project_id = $1
            AND e.evidence_kind = 'file'
            AND e.status IN ('pending_review', 'active')
            AND (
              a.alias = d.normalized_value
              OR (d.evidence_code IS NOT NULL AND length(d.evidence_code) >= 4 AND a.alias LIKE d.evidence_code || '%')
              OR (
                length(d.normalized_title) >= 8
                AND length(a.alias) >= 6
                AND (
                  a.alias LIKE '%' || d.normalized_title || '%'
                  OR d.normalized_title LIKE '%' || a.alias || '%'
                )
              )
            )
        )`, [ projectId ]);
    report.descriptorsWithCandidates = candidateResult.rows[0].descriptor_count;
    if (apply) {
      const reconciled = await client.query(`
        WITH candidate_state AS (
          SELECT d.id,
                 EXISTS (
                   SELECT 1
                   FROM evidence_aliases a
                   JOIN evidence_materials e ON e.id = a.evidence_id
                   WHERE e.project_id = d.project_id
                     AND e.evidence_kind = 'file'
                     AND e.status IN ('pending_review', 'active')
                     AND (
                       a.alias = d.normalized_value
                       OR (d.evidence_code IS NOT NULL AND length(d.evidence_code) >= 4 AND a.alias LIKE d.evidence_code || '%')
                       OR (
                         length(d.normalized_title) >= 8
                         AND length(a.alias) >= 6
                         AND (
                           a.alias LIKE '%' || d.normalized_title || '%'
                           OR d.normalized_title LIKE '%' || a.alias || '%'
                         )
                       )
                     )
                 ) AS has_candidate
          FROM answer_evidence_descriptors d
          WHERE d.project_id = $1 AND d.is_active AND d.state <> 'linked'
        )
        UPDATE answer_evidence_descriptors d
        SET state = CASE WHEN c.has_candidate THEN 'suggested' ELSE 'unmatched' END,
            updated_at = now()
        FROM candidate_state c
        WHERE d.id = c.id
          AND d.state IS DISTINCT FROM CASE WHEN c.has_candidate THEN 'suggested' ELSE 'unmatched' END
        RETURNING d.id`, [ projectId ]);
      report.reconciledDescriptorStates = reconciled.rowCount;
    }
    if (apply) {
      const removed = await descriptorRepository.removeLegacyEvidenceDescriptors(projectId, client);
      report.removedLegacyDescriptorEvidence = removed;
    }
    if (apply) await client.query('COMMIT');
    else await client.query('ROLLBACK');
    process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch(error => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
