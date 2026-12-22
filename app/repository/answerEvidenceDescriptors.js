'use strict';

const {
  evidenceAliases,
  parseDescriptorValue,
  sourceDirectoryAliases,
  splitDescriptorValues,
} = require('../lib/evidenceDescriptors');

class AnswerEvidenceDescriptorRepository {
  constructor(pool) {
    this.pool = pool;
  }

  async syncForAnswer(client, { answerId, projectId, cloudCenterId = null, value }) {
    const parsed = splitDescriptorValues(value).map(item => parseDescriptorValue(item.value));
    const existing = await client.query(`
      SELECT id, ordinal, value, normalized_value, normalized_title, is_active
      FROM answer_evidence_descriptors
      WHERE answer_id = $1
      ORDER BY ordinal, id`, [ answerId ]);
    if (existing.rows.length) {
      await client.query(`
        UPDATE answer_evidence_descriptors
        SET ordinal = ordinal + 100000
        WHERE answer_id = $1`, [ answerId ]);
    }
    const existingRows = existing.rows.map(row => ({
      ...row,
      reparsed: parseDescriptorValue(row.value),
    }));
    const used = new Set();
    for (let index = 0; index < parsed.length; index += 1) {
      const descriptor = parsed[index];
      const candidate = existingRows.find(row => !used.has(row.id)
        && row.reparsed.normalizedValue === descriptor.normalizedValue);
      if (candidate) {
        used.add(candidate.id);
        await client.query(`
          UPDATE answer_evidence_descriptors
          SET value = $2, normalized_value = $3, evidence_code = $4,
              evidence_title = $5, normalized_title = $6, ordinal = $7,
              is_active = true, updated_at = now()
          WHERE id = $1`, [
          candidate.id,
          descriptor.value,
          descriptor.normalizedValue,
          descriptor.evidenceCode,
          descriptor.evidenceTitle,
          descriptor.normalizedTitle,
          index + 1,
        ]);
        continue;
      }
      const inserted = await client.query(`
        INSERT INTO answer_evidence_descriptors
          (answer_id, project_id, cloud_center_id, ordinal, value,
           normalized_value, evidence_code, evidence_title, normalized_title)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
        RETURNING id`, [
        answerId,
        projectId,
        cloudCenterId || null,
        index + 1,
        descriptor.value,
        descriptor.normalizedValue,
        descriptor.evidenceCode,
        descriptor.evidenceTitle,
        descriptor.normalizedTitle,
      ]);
      used.add(inserted.rows[0].id);
    }
    const unused = existingRows.filter(row => !used.has(row.id) && row.is_active);
    if (unused.length) {
      await client.query(`
        UPDATE answer_evidence_descriptors
        SET is_active = false, updated_at = now()
        WHERE id = ANY($1::uuid[])`, [ unused.map(row => row.id) ]);
    }
    return parsed.length;
  }

  async refreshAliases(client, evidenceId, data = {}) {
    const aliases = evidenceAliases(data);
    const directoryAliases = sourceDirectoryAliases(data.sourcePaths || []);
    await client.query('DELETE FROM evidence_aliases WHERE evidence_id = $1', [ evidenceId ]);
    for (const alias of aliases) {
      await client.query(`
        INSERT INTO evidence_aliases (alias, evidence_id, alias_kind)
        VALUES ($1, $2, 'name')
        ON CONFLICT (alias, evidence_id) DO NOTHING`, [ alias, evidenceId ]);
    }
    for (const alias of directoryAliases) {
      await client.query(`
        INSERT INTO evidence_aliases (alias, evidence_id, alias_kind)
        VALUES ($1, $2, 'source_path_dir')
        ON CONFLICT (alias, evidence_id) DO NOTHING`, [ alias, evidenceId ]);
    }
    return aliases.length + directoryAliases.length;
  }

  async suggestions(projectId, descriptorId, limit = 8) {
    const result = await this.pool.query(`
      SELECT d.id, d.value, d.normalized_value, d.normalized_title, d.evidence_code, d.evidence_title,
             psi.chapter_code_snapshot AS source_chapter_code,
             sc.name AS source_chapter_name
      FROM answer_evidence_descriptors d
      LEFT JOIN project_standard_answers pa ON pa.id = d.answer_id
      LEFT JOIN project_standard_items psi ON psi.project_id = pa.project_id
        AND psi.standard_item_id = pa.standard_item_id
      LEFT JOIN standard_items si ON si.id = psi.standard_item_id
      LEFT JOIN standard_chapters sc ON sc.id = si.chapter_id
      WHERE d.id = $1 AND d.project_id = $2 AND d.is_active = true`, [ descriptorId, projectId ]);
    const descriptor = result.rows[0];
    if (!descriptor) return [];
    const sourceChapterCode = descriptor.source_chapter_code || null;
    const sourceChapterName = descriptor.source_chapter_name || null;
    const sourceChapterPattern = sourceChapterCode
      ? `(^|[^[:alnum:]])${String(sourceChapterCode).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^[:alnum:]]|$)`
      : null;
    const candidates = await this.pool.query(`
      WITH RECURSIVE category_paths AS (
        SELECT id, parent_id,
               ARRAY[CASE WHEN code ~ '^[0-9]{2}$' THEN code || ' · ' || name ELSE name END]::text[] AS display_parts
        FROM evidence_categories
        WHERE project_id = $1 AND parent_id IS NULL
        UNION ALL
        SELECT child.id, child.parent_id,
               parent.display_parts || child.name
        FROM evidence_categories child
        JOIN category_paths parent ON child.parent_id = parent.id
        WHERE child.project_id = $1
      )
      SELECT e.id, e.name, e.topic, e.evidence_period, e.status,
             e.import_source_paths,
             v.id AS version_id, v.original_filename,
             ec.name AS category_name,
             CASE WHEN cp.id IS NOT NULL
               THEN '证据库 / ' || array_to_string(cp.display_parts, ' / ')
               ELSE NULL END AS category_path,
             max(
               CASE
                 WHEN a.alias = $2::text THEN 100
                 WHEN $3::text IS NOT NULL AND a.alias LIKE $3::text || '%' THEN 80
                 WHEN a.alias LIKE '%' || $4::text || '%' OR $4::text LIKE '%' || a.alias || '%' THEN 60
                 ELSE 0
               END
               + CASE WHEN $5::text IS NOT NULL AND EXISTS (
                   SELECT 1
                   FROM jsonb_array_elements_text(COALESCE(e.import_source_paths, '[]'::jsonb)) source_path
                   WHERE source_path ~* $5::text
                 ) THEN 35 ELSE 0 END
               + CASE WHEN $6::text IS NOT NULL AND EXISTS (
                   SELECT 1 FROM jsonb_array_elements_text(COALESCE(e.import_source_paths, '[]'::jsonb)) source_path
                   WHERE source_path ILIKE '%' || $6::text || '%'
                 ) THEN 20 ELSE 0 END
             )::integer AS score
      FROM evidence_materials e
      JOIN evidence_versions v ON v.evidence_id = e.id AND v.is_current = true
      LEFT JOIN evidence_aliases a ON a.evidence_id = e.id
      LEFT JOIN evidence_categories ec ON ec.id = e.category_id
      LEFT JOIN category_paths cp ON cp.id = e.category_id
      WHERE e.project_id = $1 AND e.evidence_kind = 'file'
        AND e.candidate_eligible = true
        AND e.status IN ('pending_review', 'active')
        AND NOT EXISTS (
          WITH RECURSIVE category_path AS (
            SELECT id, parent_id, is_referenceable FROM evidence_categories WHERE id = e.category_id
            UNION ALL
            SELECT parent.id, parent.parent_id, parent.is_referenceable
            FROM evidence_categories parent JOIN category_path child ON child.parent_id = parent.id
          )
          SELECT 1 FROM category_path WHERE is_referenceable
        )
        AND NOT EXISTS (
          WITH RECURSIVE category_path AS (
            SELECT id, parent_id, is_virtual FROM evidence_categories WHERE id = e.category_id
            UNION ALL
            SELECT parent.id, parent.parent_id, parent.is_virtual
            FROM evidence_categories parent JOIN category_path child ON child.parent_id = parent.id
          )
          SELECT 1 FROM category_path WHERE is_virtual
        )
        AND a.alias IS NOT NULL
        AND (
           a.alias = $2::text
           OR ($3::text IS NOT NULL AND length($3::text) >= 4 AND a.alias LIKE $3::text || '%')
           OR (
             length($4::text) >= 8
             AND length(a.alias) >= 6
             AND (a.alias LIKE '%' || $4::text || '%' OR $4::text LIKE '%' || a.alias || '%')
           )
        )
      GROUP BY e.id, v.id, e.import_source_paths, ec.name, cp.id, cp.display_parts
      ORDER BY score DESC, e.topic, e.name
      LIMIT $7::int`, [
      projectId,
      descriptor.normalized_value,
      descriptor.evidence_code,
      descriptor.normalized_title,
      sourceChapterPattern,
      sourceChapterName,
      limit,
    ]);
    return candidates.rows;
  }

  async folderSuggestions(projectId, descriptorId, limit = 8) {
    const result = await this.pool.query(`
      SELECT d.normalized_value, d.evidence_code, d.normalized_title, pa.cloud_center_id
      FROM answer_evidence_descriptors d
      JOIN project_standard_answers pa ON pa.id = d.answer_id
      WHERE d.id = $1 AND d.project_id = $2 AND d.is_active = true`, [ descriptorId, projectId ]);
    const descriptor = result.rows[0];
    if (!descriptor) return [];
    const folders = await this.pool.query(`
      WITH RECURSIVE category_paths AS (
        SELECT id, parent_id,
               ARRAY[CASE WHEN code ~ '^[0-9]{2}$' THEN code || ' · ' || name ELSE name END]::text[] AS display_parts
        FROM evidence_categories
        WHERE project_id = $1 AND parent_id IS NULL
        UNION ALL
        SELECT child.id, child.parent_id,
               parent.display_parts || child.name
        FROM evidence_categories child
        JOIN category_paths parent ON child.parent_id = parent.id
        WHERE child.project_id = $1
      )
      SELECT c.id AS folder_category_id,
             (CASE WHEN c.reference_visibility = 'branch'
               THEN '【特有·' || COALESCE(cc.name, '分支') || '】'
               ELSE '【公共】' END) || c.name AS name,
             c.name AS folder_name, c.code, c.reference_visibility,
             c.reference_cloud_center_id, c.reference_cloud_center_ids, cc.name AS branch_name,
             c.name AS category_name,
             CASE WHEN cp.id IS NOT NULL
               THEN '证据库 / ' || array_to_string(cp.display_parts, ' / ')
               ELSE NULL END AS category_path,
             (
               CASE
                 WHEN EXISTS (SELECT 1 FROM jsonb_array_elements_text(c.reference_aliases) alias_value
                   WHERE lower(regexp_replace(alias_value, '[《》〈〉【】\\[\\]（）()·•\\-—_:：,，.。/\\\\"“”‘’[:space:]]', '', 'g')) = lower($2::text)) THEN 100
                 WHEN c.code IS NOT NULL AND lower(c.code) = lower($2::text) THEN 100
                 WHEN lower(c.name) = lower($2::text) THEN 100
                 WHEN c.name ILIKE '%' || $3::text || '%' OR $3::text ILIKE '%' || c.name || '%' THEN 70
                 ELSE 0
               END
               + CASE WHEN c.reference_visibility = 'public' THEN 15
                      WHEN c.reference_cloud_center_ids @> jsonb_build_array($4::text) THEN 30 ELSE 0 END
             )::integer AS score
      FROM evidence_categories c
      LEFT JOIN category_paths cp ON cp.id = c.id
      LEFT JOIN cloud_centers cc ON cc.id = c.reference_cloud_center_id
      WHERE c.project_id = $1 AND c.is_active = true AND c.is_referenceable = true AND c.is_virtual = false
        AND (c.reference_visibility = 'public' OR c.reference_cloud_center_ids @> jsonb_build_array($4::text))
        AND NOT EXISTS (
          WITH RECURSIVE category_path AS (
            SELECT id, parent_id, is_virtual FROM evidence_categories WHERE id = c.id
            UNION ALL
            SELECT parent.id, parent.parent_id, parent.is_virtual
            FROM evidence_categories parent JOIN category_path child ON child.parent_id = parent.id
          ) SELECT 1 FROM category_path WHERE is_virtual
        )
        AND (
          (c.code IS NOT NULL AND lower(c.code) = lower($2::text))
          OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(c.reference_aliases) alias_value
            WHERE lower(regexp_replace(alias_value, '[《》〈〉【】\\[\\]（）()·•\\-—_:：,，.。/\\\\"“”‘’[:space:]]', '', 'g')) = lower($2::text))
          OR lower(c.name) = lower($2::text)
          OR (length($3::text) >= 4 AND (c.name ILIKE '%' || $3::text || '%' OR $3::text ILIKE '%' || c.name || '%'))
        )
      ORDER BY score DESC, c.name
      LIMIT $5::int`, [ projectId, descriptor.normalized_value, descriptor.normalized_title, descriptor.cloud_center_id, limit ]);
    return folders.rows.map(row => ({
      ...row,
      id: `folder:${row.folder_category_id}`,
      target_type: 'folder',
      topic: row.reference_visibility === 'branch' ? row.branch_name : '公共',
      status: 'active',
      original_filename: '文件夹及其全部成员',
    }));
  }

  async suggestState(projectId, descriptorId) {
    const suggestions = await this.suggestions(projectId, descriptorId);
    const state = await this.setSuggestionState(projectId, descriptorId, suggestions.length);
    return { state, suggestions };
  }

  async setSuggestionState(projectId, descriptorId, suggestionCount) {
    const state = suggestionCount ? 'suggested' : 'unmatched';
    await this.pool.query(`
      UPDATE answer_evidence_descriptors
      SET state = CASE WHEN state = 'linked' THEN state ELSE $3 END, updated_at = now()
      WHERE id = $1 AND project_id = $2`, [ descriptorId, projectId, state ]);
    return state;
  }

  async linkedDescriptors(projectId, answerIds) {
    if (!answerIds.length) return [];
    const result = await this.pool.query(`
      SELECT d.id, d.answer_id, d.value,
             CASE WHEN COALESCE(l.evidence_id, r.evidence_id) IS NOT NULL OR COALESCE(l.evidence_category_id, r.evidence_category_id) IS NOT NULL THEN 'linked' ELSE d.state END AS state,
             r.id AS evidence_rule_id,
             COALESCE(l.evidence_id, r.evidence_id) AS evidence_id,
             COALESCE(l.evidence_version_id, r.evidence_version_id) AS evidence_version_id,
             COALESCE(l.package_version_id, r.package_version_id) AS package_version_id,
             COALESCE(l.evidence_category_id, r.evidence_category_id) AS evidence_category_id,
             e.name AS evidence_name, e.evidence_kind, e.topic, e.status AS evidence_status,
             v.original_filename,
             fc.name AS folder_name, fc.code AS folder_code, ep.id AS package_id, epv.name AS package_name,
             fc.reference_visibility AS folder_visibility,
             COALESCE((
               SELECT string_agg(branch.name, '、' ORDER BY branch.name)
               FROM jsonb_array_elements_text(fc.reference_cloud_center_ids) center_id
               JOIN cloud_centers branch ON branch.id = center_id.value::uuid
             ), fcc.name) AS folder_branch_name,
             NULL::jsonb AS suggestions
      FROM answer_evidence_descriptors d
      LEFT JOIN descriptor_evidence_links l ON l.descriptor_id = d.id
      LEFT JOIN descriptor_evidence_rules r
        ON r.project_id = d.project_id AND r.normalized_value = d.normalized_value
       AND r.cloud_center_id IS NOT DISTINCT FROM d.cloud_center_id
       AND l.descriptor_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM descriptor_evidence_rule_exclusions x WHERE x.descriptor_id = d.id)
      LEFT JOIN evidence_materials e ON e.id = COALESCE(l.evidence_id, r.evidence_id)
      LEFT JOIN evidence_versions v ON v.id = COALESCE(l.evidence_version_id, r.evidence_version_id)
      LEFT JOIN evidence_categories fc ON fc.id = COALESCE(l.evidence_category_id, r.evidence_category_id)
      LEFT JOIN evidence_package_versions epv ON epv.id = COALESCE(l.package_version_id, r.package_version_id)
      LEFT JOIN evidence_packages ep ON ep.id = epv.package_id
      LEFT JOIN cloud_centers fcc ON fcc.id = fc.reference_cloud_center_id
      WHERE d.project_id = $1 AND d.answer_id = ANY($2::uuid[]) AND d.is_active = true
      ORDER BY d.answer_id, d.ordinal`, [ projectId, answerIds ]);
    return result.rows;
  }

  async chapterDescriptors({ projectId, standardVersionId, chapterCode }) {
    const result = await this.pool.query(`
      SELECT d.id, d.value, d.answer_id, psi.standard_number_snapshot, psi.item_code_snapshot,
             COALESCE(l.evidence_id, r.evidence_id) AS evidence_id,
             COALESCE(l.evidence_category_id, r.evidence_category_id) AS evidence_category_id,
             COALESCE(l.package_version_id, r.package_version_id) AS package_version_id,
             e.name AS evidence_name, fc.name AS folder_name, ep.id AS package_id, epv.name AS package_name
      FROM answer_evidence_descriptors d
      JOIN project_standard_answers pa ON pa.id = d.answer_id AND pa.project_id = $1 AND pa.cloud_center_id IS NULL
      JOIN project_standard_items psi ON psi.project_id = pa.project_id AND psi.standard_item_id = pa.standard_item_id
      JOIN standard_items si ON si.id = psi.standard_item_id AND si.standard_version_id = $2
      LEFT JOIN descriptor_evidence_links l ON l.descriptor_id = d.id
      LEFT JOIN descriptor_evidence_rules r
        ON r.project_id = d.project_id AND r.normalized_value = d.normalized_value
       AND r.cloud_center_id IS NOT DISTINCT FROM d.cloud_center_id
       AND l.descriptor_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM descriptor_evidence_rule_exclusions x WHERE x.descriptor_id = d.id)
      LEFT JOIN evidence_materials e ON e.id = COALESCE(l.evidence_id, r.evidence_id)
      LEFT JOIN evidence_categories fc ON fc.id = COALESCE(l.evidence_category_id, r.evidence_category_id)
      LEFT JOIN evidence_package_versions epv ON epv.id = COALESCE(l.package_version_id, r.package_version_id)
      LEFT JOIN evidence_packages ep ON ep.id = epv.package_id
      WHERE d.project_id = $1 AND d.is_active = true AND psi.chapter_code_snapshot = $3
      ORDER BY psi.standard_number_snapshot, d.ordinal, d.id`, [ projectId, standardVersionId, chapterCode ]);
    return result.rows;
  }

  async quickMatchDescriptors({ projectId, standardVersionId, chapterCode, branchId = null }) {
    const result = await this.pool.query(`
      SELECT d.id, d.answer_id, d.value, d.normalized_value, d.evidence_code, d.evidence_title, d.normalized_title,
             d.state, d.cloud_center_id,
             psi.standard_number_snapshot, psi.item_code_snapshot, psi.chapter_code_snapshot,
             si.chapter_id,
             COALESCE(l.evidence_id, r.evidence_id) AS evidence_id,
             COALESCE(l.evidence_version_id, r.evidence_version_id) AS evidence_version_id,
             COALESCE(l.package_version_id, r.package_version_id) AS package_version_id,
             COALESCE(l.evidence_category_id, r.evidence_category_id) AS evidence_category_id,
             e.name AS evidence_name, e.evidence_kind, e.topic, e.status AS evidence_status,
             v.original_filename,
             fc.name AS folder_name, fc.code AS folder_code,
             epv.name AS package_name, ep.id AS package_id
      FROM answer_evidence_descriptors d
      JOIN project_standard_answers pa
        ON pa.id = d.answer_id AND pa.project_id = $1
       AND pa.cloud_center_id IS NOT DISTINCT FROM $4::uuid
      JOIN project_standard_items psi
        ON psi.project_id = pa.project_id AND psi.standard_item_id = pa.standard_item_id
      JOIN standard_items si
        ON si.id = psi.standard_item_id AND si.standard_version_id = $2
      LEFT JOIN descriptor_evidence_links l ON l.descriptor_id = d.id
      LEFT JOIN descriptor_evidence_rules r
        ON r.project_id = d.project_id AND r.normalized_value = d.normalized_value
       AND r.cloud_center_id IS NOT DISTINCT FROM d.cloud_center_id
       AND l.descriptor_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM descriptor_evidence_rule_exclusions x WHERE x.descriptor_id = d.id)
      LEFT JOIN evidence_materials e ON e.id = COALESCE(l.evidence_id, r.evidence_id)
      LEFT JOIN evidence_versions v ON v.id = COALESCE(l.evidence_version_id, r.evidence_version_id)
      LEFT JOIN evidence_categories fc ON fc.id = COALESCE(l.evidence_category_id, r.evidence_category_id)
      LEFT JOIN evidence_package_versions epv ON epv.id = COALESCE(l.package_version_id, r.package_version_id)
      LEFT JOIN evidence_packages ep ON ep.id = epv.package_id
      WHERE d.project_id = $1 AND d.is_active = true AND psi.chapter_code_snapshot = $3
      ORDER BY psi.standard_number_snapshot, psi.item_code_snapshot, d.ordinal, d.id`,
    [ projectId, standardVersionId, chapterCode, branchId ]);
    return result.rows;
  }

  async matchCandidates(projectId, limit = 12000) {
    const result = await this.pool.query(`
      WITH RECURSIVE category_paths AS (
        SELECT id, parent_id, ARRAY[name]::text[] AS label_parts,
               ARRAY[CASE WHEN code ~ '^[0-9]{2}$' THEN code || ' · ' || name ELSE name END]::text[] AS display_parts
        FROM evidence_categories
        WHERE project_id = $1 AND parent_id IS NULL
        UNION ALL
        SELECT child.id, child.parent_id,
               parent.label_parts || child.name,
               parent.display_parts || child.name
        FROM evidence_categories child
        JOIN category_paths parent ON child.parent_id = parent.id
        WHERE child.project_id = $1
      )
      SELECT e.id, e.name, e.code, e.topic, e.evidence_period, e.status, e.cloud_center_id,
             e.import_source_paths, v.id AS version_id, v.original_filename,
             ec.name AS category_name,
             '证据库 / ' || array_to_string(cp.display_parts, ' / ') AS category_path,
             COALESCE((
               SELECT array_agg(DISTINCT a.alias)
               FROM evidence_aliases a
               WHERE a.evidence_id = e.id
             ), '{}'::text[]) AS aliases
      FROM evidence_materials e
      JOIN evidence_versions v ON v.evidence_id = e.id AND v.is_current = true
      LEFT JOIN evidence_categories ec ON ec.id = e.category_id
      LEFT JOIN category_paths cp ON cp.id = e.category_id
      WHERE e.project_id = $1 AND e.evidence_kind = 'file'
        AND e.category_id IS NOT NULL
        AND e.candidate_eligible = true
        AND e.status IN ('pending_review', 'active')
        AND (e.effective_to IS NULL OR e.effective_to >= CURRENT_DATE)
        AND NOT EXISTS (
          WITH RECURSIVE category_path AS (
            SELECT id, parent_id, is_virtual FROM evidence_categories WHERE id = e.category_id
            UNION ALL
            SELECT parent.id, parent.parent_id, parent.is_virtual
            FROM evidence_categories parent JOIN category_path child ON child.parent_id = parent.id
          ) SELECT 1 FROM category_path WHERE is_virtual
        )
        AND COALESCE(cp.label_parts[1], '') <> '原始来源证据树（临时参照）'
      ORDER BY e.name COLLATE "zh-Hans-x-icu", e.id
      LIMIT $2`, [ projectId, limit ]);
    return result.rows;
  }

  async matchDescriptor(projectId, descriptorId) {
    const result = await this.pool.query(`
      SELECT d.id, d.value, d.normalized_value, d.evidence_code, d.evidence_title, d.normalized_title,
             d.cloud_center_id, d.answer_id
      FROM answer_evidence_descriptors d
      WHERE d.id = $1 AND d.project_id = $2 AND d.is_active = true`, [ descriptorId, projectId ]);
    return result.rows[0] || null;
  }

  async removeLegacyEvidenceDescriptors(projectId, externalClient = null) {
    const client = externalClient || await this.pool.connect();
    const ownTransaction = !externalClient;
    try {
      if (ownTransaction) await client.query('BEGIN');
      await client.query(`
        DELETE FROM answer_evidence ae
        USING evidence_materials e
        WHERE ae.evidence_id = e.id
          AND e.project_id = $1
          AND e.evidence_kind = 'descriptor'`, [ projectId ]);
      const removed = await client.query(`
        DELETE FROM evidence_materials
        WHERE project_id = $1 AND evidence_kind = 'descriptor'
        RETURNING id`, [ projectId ]);
      if (ownTransaction) await client.query('COMMIT');
      return removed.rowCount;
    } catch (error) {
      if (ownTransaction) await client.query('ROLLBACK');
      throw error;
    } finally {
      if (ownTransaction) client.release();
    }
  }

  async upsertEvidenceRule(client, { projectId, cloudCenterId, normalizedValue, evidenceId = null, evidenceVersionId = null, evidenceCategoryId = null, method, actorId }) {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1::text), hashtext($2))', [
      projectId,
      `${cloudCenterId || 'public'}:${normalizedValue}`,
    ]);
    const existing = await client.query(`
      SELECT id FROM descriptor_evidence_rules
      WHERE project_id = $1 AND normalized_value = $2
        AND cloud_center_id IS NOT DISTINCT FROM $3::uuid
      FOR UPDATE`, [ projectId, normalizedValue, cloudCenterId ]);
    if (existing.rowCount) {
      await client.query(`
        UPDATE descriptor_evidence_rules
        SET evidence_id = $2, evidence_version_id = $3, package_version_id = NULL,
            evidence_category_id = $4, match_method = $5, updated_by = $6, updated_at = now()
        WHERE id = $1`, [ existing.rows[0].id, evidenceId, evidenceVersionId, evidenceCategoryId, method, actorId ]);
      await client.query(`DELETE FROM descriptor_evidence_rule_exclusions x USING answer_evidence_descriptors d
        WHERE x.descriptor_id = d.id AND d.project_id = $1 AND d.normalized_value = $2
          AND d.cloud_center_id IS NOT DISTINCT FROM $3::uuid`, [ projectId, normalizedValue, cloudCenterId ]);
      return existing.rows[0].id;
    }
    const inserted = await client.query(`
      INSERT INTO descriptor_evidence_rules
        (project_id, cloud_center_id, normalized_value, evidence_id, evidence_version_id,
         evidence_category_id, match_method, created_by, updated_by)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8) RETURNING id`, [
      projectId, cloudCenterId, normalizedValue, evidenceId, evidenceVersionId,
      evidenceCategoryId, method, actorId,
    ]);
    await client.query(`DELETE FROM descriptor_evidence_rule_exclusions x USING answer_evidence_descriptors d
      WHERE x.descriptor_id = d.id AND d.project_id = $1 AND d.normalized_value = $2
        AND d.cloud_center_id IS NOT DISTINCT FROM $3::uuid`, [ projectId, normalizedValue, cloudCenterId ]);
    return inserted.rows[0].id;
  }

  async resolveGroupDescriptorIds(client, { projectId, descriptorId, descriptor, descriptorIds = [] }) {
    const requested = [ ...new Set([ descriptorId, ...(Array.isArray(descriptorIds) ? descriptorIds : []) ]
      .map(value => String(value || '').trim())
      .filter(Boolean)) ];
    if (requested.length <= 1) return [ descriptorId ];
    const result = await client.query(`
      SELECT id
      FROM answer_evidence_descriptors
      WHERE project_id = $1 AND id = ANY($2::uuid[]) AND is_active = true
        AND normalized_value = $3 AND cloud_center_id IS NOT DISTINCT FROM $4::uuid
      FOR UPDATE`, [ projectId, requested, descriptor.normalized_value, descriptor.cloud_center_id ]);
    const ids = result.rows.map(row => row.id);
    return ids.length ? ids : [ descriptorId ];
  }

  async link({ projectId, descriptorId, evidenceId, actorId, method = 'manual', descriptorIds = [] }) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const evidence = await client.query(`
        SELECT e.id, v.id AS version_id
        FROM evidence_materials e
        JOIN evidence_versions v ON v.evidence_id = e.id AND v.is_current = true
        WHERE e.project_id = $1 AND e.id = $2 AND e.evidence_kind = 'file'
          AND e.category_id IS NOT NULL
          AND e.candidate_eligible = true
          AND e.status IN ('pending_review', 'active')
          AND NOT EXISTS (
            WITH RECURSIVE category_path AS (
              SELECT id,parent_id,is_virtual FROM evidence_categories WHERE id=e.category_id
              UNION ALL
              SELECT parent.id,parent.parent_id,parent.is_virtual
              FROM evidence_categories parent JOIN category_path child ON child.parent_id=parent.id
            ) SELECT 1 FROM category_path WHERE is_virtual
          )
        FOR UPDATE OF e`, [ projectId, evidenceId ]);
      if (!evidence.rowCount) {
        const error = new Error('证据不存在、未审核或尚未上传文件');
        error.code = 'EVIDENCE_NOT_AVAILABLE';
        throw error;
      }
      const descriptor = await client.query(`
        SELECT id, normalized_value, cloud_center_id FROM answer_evidence_descriptors
        WHERE id = $1 AND project_id = $2 AND is_active = true
        FOR UPDATE`, [ descriptorId, projectId ]);
      if (!descriptor.rowCount) {
        const error = new Error('证据描述不存在');
        error.code = 'DESCRIPTOR_NOT_FOUND';
        throw error;
      }
      const groupIds = await this.resolveGroupDescriptorIds(client, {
        projectId, descriptorId, descriptor: descriptor.rows[0], descriptorIds,
      });
      await this.upsertEvidenceRule(client, {
        projectId, cloudCenterId: descriptor.rows[0].cloud_center_id,
        normalizedValue: descriptor.rows[0].normalized_value,
        evidenceId, evidenceVersionId: evidence.rows[0].version_id, method, actorId,
      });
      await client.query('DELETE FROM descriptor_evidence_links WHERE descriptor_id = ANY($1::uuid[])', [ groupIds ]);
      await client.query(`
        UPDATE answer_evidence_descriptors
        SET state = 'linked', updated_at = now()
        WHERE id = ANY($1::uuid[])`, [ groupIds ]);
      await client.query('COMMIT');
      return evidence.rows[0];
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async linkFolder({ projectId, descriptorId, folderCategoryId, actorId, method = 'manual', descriptorIds = [] }) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const descriptor = await client.query(`
        SELECT id, cloud_center_id, normalized_value FROM answer_evidence_descriptors
        WHERE id = $1 AND project_id = $2 AND is_active = true FOR UPDATE`, [ descriptorId, projectId ]);
      if (!descriptor.rowCount) {
        const error = new Error('证据描述不存在');
        error.code = 'DESCRIPTOR_NOT_FOUND';
        throw error;
      }
      const groupIds = await this.resolveGroupDescriptorIds(client, {
        projectId, descriptorId, descriptor: descriptor.rows[0], descriptorIds,
      });
      const folder = await client.query(`
        SELECT id FROM evidence_categories
        WHERE id = $1 AND project_id = $2 AND is_active = true AND is_referenceable = true AND is_virtual = false
          AND (reference_visibility = 'public'
            OR reference_cloud_center_ids @> jsonb_build_array($3::text))
          AND NOT EXISTS (
            WITH RECURSIVE category_path AS (
              SELECT id, parent_id, is_virtual FROM evidence_categories WHERE id = $1
              UNION ALL
              SELECT parent.id, parent.parent_id, parent.is_virtual
              FROM evidence_categories parent JOIN category_path child ON child.parent_id = parent.id
            ) SELECT 1 FROM category_path WHERE is_virtual
          )
        FOR UPDATE`, [ folderCategoryId, projectId, descriptor.rows[0].cloud_center_id ]);
      if (!folder.rowCount) {
        const error = new Error('证据文件夹不存在或不可作为最终证据');
        error.code = 'FOLDER_NOT_AVAILABLE';
        throw error;
      }
      await this.upsertEvidenceRule(client, {
        projectId, cloudCenterId: descriptor.rows[0].cloud_center_id,
        normalizedValue: descriptor.rows[0].normalized_value,
        evidenceCategoryId: folderCategoryId, method, actorId,
      });
      await client.query('DELETE FROM descriptor_evidence_links WHERE descriptor_id = ANY($1::uuid[])', [ groupIds ]);
      await client.query(`
        UPDATE answer_evidence_descriptors SET state = 'linked', updated_at = now()
        WHERE id = ANY($1::uuid[])`, [ groupIds ]);
      await client.query('COMMIT');
      return folder.rows[0];
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async unlinkDescriptorWithClient(client, projectId, descriptorId) {
    const direct = await client.query('DELETE FROM descriptor_evidence_links WHERE descriptor_id = $1 RETURNING descriptor_id', [ descriptorId ]);
    const rule = await client.query(`
      SELECT r.id FROM descriptor_evidence_rules r
      JOIN answer_evidence_descriptors d ON d.project_id = r.project_id
        AND d.normalized_value = r.normalized_value
        AND d.cloud_center_id IS NOT DISTINCT FROM r.cloud_center_id
      WHERE d.id = $1 AND d.project_id = $2`, [ descriptorId, projectId ]);
    if (rule.rowCount) await client.query('INSERT INTO descriptor_evidence_rule_exclusions (descriptor_id) VALUES ($1) ON CONFLICT DO NOTHING', [ descriptorId ]);
    if (direct.rowCount || rule.rowCount) await client.query('UPDATE answer_evidence_descriptors SET state = \'unmatched\', updated_at = now() WHERE id = $1', [ descriptorId ]);
    return direct.rowCount > 0 || rule.rowCount > 0;
  }

  async unlink({ projectId, descriptorId }) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const removed = await this.unlinkDescriptorWithClient(client, projectId, descriptorId);
      await client.query('COMMIT');
      return removed;
    } catch (error) {
      await client.query('ROLLBACK'); throw error;
    } finally { client.release(); }
  }

  async unlinkMany({ projectId, descriptorId, descriptorIds = [] }) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const base = await client.query(`
        SELECT id, normalized_value, cloud_center_id
        FROM answer_evidence_descriptors
        WHERE id = $1 AND project_id = $2 AND is_active = true
        FOR UPDATE`, [ descriptorId, projectId ]);
      if (!base.rowCount) {
        await client.query('ROLLBACK');
        return { removed: false, descriptorIds: [] };
      }
      const groupIds = await this.resolveGroupDescriptorIds(client, {
        projectId, descriptorId, descriptor: base.rows[0], descriptorIds,
      });
      const affected = [];
      for (const id of groupIds) {
        if (await this.unlinkDescriptorWithClient(client, projectId, id)) affected.push(id);
      }
      await client.query('COMMIT');
      return { removed: affected.length > 0, descriptorIds: affected };
    } catch (error) {
      await client.query('ROLLBACK'); throw error;
    } finally { client.release(); }
  }
}

module.exports = { AnswerEvidenceDescriptorRepository };
