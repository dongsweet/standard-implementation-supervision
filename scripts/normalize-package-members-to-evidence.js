'use strict';

const crypto = require('node:crypto');
const { Pool } = require('pg');

const PROJECT_ID = '3703f947-1f3e-41fb-844f-217be9f06d44';
const EXPECTED_CURRENT_VERSIONS = 5;
const EXPECTED_CURRENT_MEMBERS = 447;

function parseArgs(argv) {
  const args = new Map();
  for (const arg of argv) {
    if (!arg.startsWith('--')) continue;
    const [ key, raw = 'true' ] = arg.slice(2).split('=', 2);
    args.set(key, raw);
  }
  return {
    apply: args.has('apply') && args.get('apply') !== 'false',
    output: args.get('output') || '',
  };
}

function normalizedPath(value) {
  return String(value || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
}

function basename(relativePath) {
  return normalizedPath(relativePath).split('/').pop();
}

function directoryPath(relativePath) {
  return normalizedPath(relativePath).split('/').slice(0, -1);
}

function cleanAlias(value) {
  return String(value || '').normalize('NFKC').trim().toLowerCase()
    .replace(/[《》〈〉【】\[\]（）()·•\-—_:：,，.。\/\\'"“”‘’\s]/g, '');
}

function aliasesFor(name, filename) {
  return [ ...new Set([ name, filename ].flatMap(value => {
    const raw = basename(value);
    return [ raw, raw.replace(/\.[a-z0-9]{1,8}$/i, '') ];
  }).map(cleanAlias).filter(alias => alias.length >= 2)) ];
}

function categoryCode(branchCode, relativeDirectory) {
  const digest = crypto.createHash('sha256').update(relativeDirectory).digest('hex').slice(0, 12).toUpperCase();
  return `PKG-${branchCode.replace(/^BRANCH-/, '')}-${digest}`;
}

function uniqueSourcePaths(sourceEvidence, member) {
  return [ ...new Set([
    ...(Array.isArray(sourceEvidence.import_source_paths) ? sourceEvidence.import_source_paths : []),
    member.source_path,
  ].filter(Boolean)) ];
}

async function loadState(pool) {
  const versions = await pool.query(`
    SELECT v.id, v.package_id, v.version_no, v.name AS version_name, v.tree_sha256,
           v.metadata AS version_metadata, p.subject_id, p.cloud_center_id,
           s.name AS subject_name, s.metadata AS subject_metadata,
           c.id AS branch_category_id, c.name AS branch_category_name,
           c.code AS branch_code, cc.name AS branch_name, cc.code AS branch_center_code
    FROM evidence_package_versions v
    JOIN evidence_packages p ON p.id=v.package_id
    JOIN evidence_subjects s ON s.id=p.subject_id
    JOIN cloud_centers cc ON cc.id=p.cloud_center_id
    JOIN evidence_categories c ON c.reference_package_version_id=v.id
      AND c.project_id=p.project_id
    WHERE p.project_id=$1 AND v.is_current=true
    ORDER BY s.name, cc.name`, [ PROJECT_ID ]);
  const members = await pool.query(`
    SELECT m.id,m.package_version_id,m.ordinal,m.relative_path,m.blob_id,
           m.source_evidence_id,m.size_bytes,m.sha256,m.source_path,
           b.storage_key,b.mime_type,b.size_bytes AS blob_size_bytes,b.sha256 AS blob_sha256,
           e.code AS source_code,e.name AS source_name,e.category_id AS source_category_id,
           e.topic,e.evidence_period,e.description,e.confidentiality,e.effective_from,e.effective_to,
           e.import_source_paths,e.import_staged_path,e.created_by,e.created_at,
           sv.uploaded_at AS source_uploaded_at,sv.original_filename AS source_original_filename
    FROM evidence_package_members m
    JOIN evidence_package_versions v ON v.id=m.package_version_id AND v.is_current=true
    JOIN evidence_packages p ON p.id=v.package_id AND p.project_id=$1
    JOIN evidence_blobs b ON b.id=m.blob_id
    LEFT JOIN evidence_materials e ON e.id=m.source_evidence_id
    LEFT JOIN evidence_versions sv ON sv.evidence_id=e.id AND sv.is_current=true
    ORDER BY v.id,m.ordinal`, [ PROJECT_ID ]);
  const categories = await pool.query(`
    SELECT id,parent_id,code,name,is_virtual,subject_id
    FROM evidence_categories WHERE project_id=$1 ORDER BY sort_order,code`, [ PROJECT_ID ]);
  const normalized = await pool.query(`
    SELECT id,metadata->>'packageMemberId' AS package_member_id,category_id,content_hash,status
    FROM evidence_materials
    WHERE project_id=$1 AND metadata ? 'packageMemberId'`, [ PROJECT_ID ]);
  const packageLinks = await pool.query(`
    SELECT l.descriptor_id,l.package_version_id,
           branch.id AS branch_category_id,parent.id AS folder_category_id,
           branch.name AS branch_category_name,parent.name AS folder_category_name
    FROM descriptor_evidence_links l
    JOIN answer_evidence_descriptors d ON d.id=l.descriptor_id AND d.project_id=$1
    JOIN evidence_package_versions v ON v.id=l.package_version_id
    JOIN evidence_packages p ON p.id=v.package_id
    JOIN LATERAL (
      SELECT candidate.*
      FROM evidence_categories candidate
      WHERE candidate.project_id=$1
        AND candidate.subject_id=p.subject_id
        AND candidate.is_virtual=true
        AND candidate.reference_cloud_center_ids @> jsonb_build_array(p.cloud_center_id::text)
      ORDER BY (candidate.reference_package_version_id=v.id) DESC,candidate.sort_order,candidate.id
      LIMIT 1
    ) branch ON true
    JOIN evidence_categories parent ON parent.id=branch.parent_id
      AND parent.is_referenceable=true AND parent.is_virtual=false
    ORDER BY l.descriptor_id`, [ PROJECT_ID ]);
  const virtualCandidates = await pool.query(`
    WITH RECURSIVE virtual_subtree AS (
      SELECT id FROM evidence_categories WHERE project_id=$1 AND is_virtual=true
      UNION ALL
      SELECT child.id FROM evidence_categories child
      JOIN virtual_subtree parent ON child.parent_id=parent.id
      WHERE child.project_id=$1
    )
    SELECT count(*)::integer AS count
    FROM evidence_materials material
    JOIN virtual_subtree subtree ON subtree.id=material.category_id
    WHERE material.project_id=$1 AND material.evidence_kind='file'
      AND material.candidate_eligible=true`, [ PROJECT_ID ]);
  return {
    versions: versions.rows,
    members: members.rows,
    categories: categories.rows,
    normalized: normalized.rows,
    packageLinks: packageLinks.rows,
    virtualCandidates: Number(virtualCandidates.rows[0].count),
  };
}

function buildPlan(state) {
  if (state.versions.length !== EXPECTED_CURRENT_VERSIONS) {
    throw new Error(`current package version count ${state.versions.length}, expected ${EXPECTED_CURRENT_VERSIONS}`);
  }
  if (state.members.length !== EXPECTED_CURRENT_MEMBERS) {
    throw new Error(`current package member count ${state.members.length}, expected ${EXPECTED_CURRENT_MEMBERS}`);
  }
  const versionById = new Map(state.versions.map(version => [ version.id, version ]));
  const categoriesByParent = new Map();
  const categoriesById = new Map(state.categories.map(category => [ category.id, category ]));
  for (const category of state.categories) {
    const key = category.parent_id || 'ROOT';
    if (!categoriesByParent.has(key)) categoriesByParent.set(key, new Map());
    const siblings = categoriesByParent.get(key);
    if (siblings.has(category.name)) {
      throw new Error(`duplicate sibling category name: ${category.name}`);
    }
    siblings.set(category.name, category);
  }
  const normalizedByMember = new Map(state.normalized
    .filter(row => row.package_member_id)
    .map(row => [ row.package_member_id, row ]));
  const plannedCategories = new Map();
  const plannedMembers = [];

  function resolveDirectory(version, segments) {
    let parent = categoriesById.get(version.branch_category_id);
    let relativeDirectory = '';
    for (const segment of segments) {
      if (!segment || segment === '.' || segment === '..') {
        throw new Error(`invalid package directory segment: ${segment}`);
      }
      relativeDirectory = relativeDirectory ? `${relativeDirectory}/${segment}` : segment;
      const parentKey = parent.id || parent.key;
      const existingSiblings = categoriesByParent.get(parentKey) || new Map();
      let category = existingSiblings.get(segment);
      if (!category) {
        const pathKey = `${version.branch_category_id}:${relativeDirectory}`;
        category = plannedCategories.get(pathKey);
        if (!category) {
          category = {
            key: pathKey,
            parentKey: parent.id || parent.key,
            name: segment,
            code: categoryCode(version.branch_center_code, `${version.branch_category_id}/${relativeDirectory}`),
            subjectId: version.subject_id,
            relativeDirectory,
            branchVersionId: version.id,
            sortOrder: 100 + plannedCategories.size,
          };
          plannedCategories.set(pathKey, category);
          if (!categoriesByParent.has(parentKey)) categoriesByParent.set(parentKey, new Map());
          categoriesByParent.get(parentKey).set(segment, category);
        }
      } else if (category.is_virtual) {
        throw new Error(`package directory resolves to virtual category: ${segment}`);
      }
      parent = category;
    }
    return parent;
  }

  for (const member of state.members) {
    const version = versionById.get(member.package_version_id);
    if (!version) throw new Error(`missing current package version ${member.package_version_id}`);
    if (!member.source_evidence_id) throw new Error(`package member ${member.id} has no source evidence`);
    if (member.sha256 !== member.blob_sha256) throw new Error(`package member ${member.id} hash mismatch`);
    if (Number(member.size_bytes) !== Number(member.blob_size_bytes)) {
      throw new Error(`package member ${member.id} size mismatch`);
    }
    const target = resolveDirectory(version, directoryPath(member.relative_path));
    const filename = basename(member.relative_path);
    if (!filename) throw new Error(`package member ${member.id} has no filename`);
    const sourcePaths = uniqueSourcePaths(member, member);
    const existing = normalizedByMember.get(member.id);
    plannedMembers.push({
      memberId: member.id,
      packageVersionId: version.id,
      packageId: version.package_id,
      packageTreeSha256: version.tree_sha256,
      packageVersionName: version.version_name,
      packageVersionNo: version.version_no,
      packageMemberPath: normalizedPath(member.relative_path),
      packageMemberOrdinal: member.ordinal,
      subjectId: version.subject_id,
      subjectName: version.subject_name,
      cloudCenterId: version.cloud_center_id,
      branchName: version.branch_name,
      branchCenterCode: version.branch_center_code,
      branchCategoryId: version.branch_category_id,
      targetCategoryKey: target.id || target.key,
      targetCategoryName: target.name,
      targetRelativeDirectory: directoryPath(member.relative_path).join('/'),
      sourceEvidenceId: member.source_evidence_id,
      sourceEvidenceCode: member.source_code,
      blobId: member.blob_id,
      sha256: member.sha256,
      sizeBytes: Number(member.size_bytes),
      mimeType: member.mime_type,
      storageKey: member.storage_key,
      sourcePath: member.source_path,
      sourcePaths,
      importStagedPath: member.import_staged_path,
      sourceName: member.source_name,
      sourceTopic: member.topic,
      evidencePeriod: member.evidence_period || 'baseline',
      sourceDescription: member.description,
      confidentiality: member.confidentiality || 'internal',
      effectiveFrom: member.effective_from,
      effectiveTo: member.effective_to,
      createdBy: member.created_by,
      createdAt: member.created_at,
      uploadedAt: member.source_uploaded_at,
      originalFilename: filename,
      evidenceName: filename,
      evidenceCode: `PKG-${member.id.replace(/-/g, '').slice(0, 12).toUpperCase()}`,
      existingEvidenceId: existing?.id || null,
      existingCategoryId: existing?.category_id || null,
    });
  }
  if (new Set(plannedMembers.map(member => member.memberId)).size !== plannedMembers.length) {
    throw new Error('duplicate package member in normalization plan');
  }
  return {
    plannedCategories: [ ...plannedCategories.values() ],
    plannedMembers,
    existingNormalizedCount: state.normalized.length,
    hashCount: new Set(plannedMembers.map(member => member.sha256)).size,
    sourceCount: new Set(plannedMembers.map(member => member.sourceEvidenceId)).size,
    packageLinks: state.packageLinks,
    virtualCandidates: state.virtualCandidates,
  };
}

async function ensureCategories(client, categories) {
  const idByKey = new Map();
  const sorted = [ ...categories ].sort((a, b) =>
    a.relativeDirectory.split('/').length - b.relativeDirectory.split('/').length);
  for (const category of sorted) {
    const parentId = idByKey.get(category.parentKey) || category.parentKey;
    const existing = await client.query(`
      SELECT id FROM evidence_categories
      WHERE project_id=$1 AND parent_id=$2 AND name=$3 AND is_virtual=false
      ORDER BY id LIMIT 1`, [ PROJECT_ID, parentId, category.name ]);
    if (existing.rowCount) {
      idByKey.set(category.key, existing.rows[0].id);
      continue;
    }
    const inserted = await client.query(`
      INSERT INTO evidence_categories
        (project_id,parent_id,subject_id,code,name,description,sort_order,
         is_active,is_periodic,content_periodicity,is_virtual,is_referenceable,
         reference_visibility,reference_cloud_center_ids,reference_aliases,updated_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,true,false,'none',false,false,
              'public','[]'::jsonb,'[]'::jsonb,now())
      RETURNING id`, [
      PROJECT_ID, parentId, category.subjectId, category.code, category.name,
      `由目录包版本 ${category.branchVersionId} 的成员路径映射`, category.sortOrder,
    ]);
    idByKey.set(category.key, inserted.rows[0].id);
  }
  return idByKey;
}

async function materialize(client, member, categoryId) {
  const metadata = {
    systemType: 'package_member',
    packageId: member.packageId,
    packageVersionId: member.packageVersionId,
    packageMemberId: member.memberId,
    packageTreeSha256: member.packageTreeSha256,
    packageMemberPath: member.packageMemberPath,
    sourceEvidenceId: member.sourceEvidenceId,
    sourceIdentifier: member.sourceEvidenceCode || null,
  };
  const evidence = await client.query(`
    INSERT INTO evidence_materials
      (project_id,cloud_center_id,code,name,evidence_kind,category_id,category,
       topic,evidence_period,description,confidentiality,effective_from,effective_to,
       status,content_hash,storage_key,metadata,created_by,created_at,
       import_source_paths,import_staged_path,candidate_eligible,updated_at)
    VALUES ($1,$2,$3,$4,'file',$5,$6,$7,$8,$9,$10,$11,$12,
            'active',$13,$14,$15::jsonb,$16,COALESCE($17,now()),$18::jsonb,$19,false,now())
    RETURNING id`, [
    PROJECT_ID,
    member.cloudCenterId,
    member.evidenceCode,
    member.evidenceName.slice(0, 500),
    categoryId,
    member.targetCategoryName,
    member.subjectName,
    member.evidencePeriod,
    member.sourceDescription || `目录包成员：${member.subjectName} / ${member.branchName}`,
    member.confidentiality,
    member.effectiveFrom,
    member.effectiveTo,
    member.sha256,
    member.storageKey,
    JSON.stringify(metadata),
    member.createdBy,
    member.createdAt,
    JSON.stringify(member.sourcePaths),
    member.importStagedPath,
  ]);
  const evidenceId = evidence.rows[0].id;
  await client.query(`
    INSERT INTO evidence_versions
      (evidence_id,blob_id,version_no,original_filename,uploaded_by,uploaded_at,
       change_note,is_current)
    VALUES ($1,$2,1,$3,$4,COALESCE($5,now()),$6,true)`, [
    evidenceId, member.blobId, member.originalFilename, member.createdBy,
    member.uploadedAt, `从包版本 ${member.packageVersionId} 成员 ${member.packageMemberPath} 统一映射`,
  ]);
  await client.query(`
    INSERT INTO evidence_aliases (alias,evidence_id,alias_kind)
    SELECT alias,$1,alias_kind FROM evidence_aliases WHERE evidence_id=$2
    ON CONFLICT (alias,evidence_id) DO NOTHING`, [ evidenceId, member.sourceEvidenceId ]);
  for (const alias of aliasesFor(member.evidenceName, member.originalFilename)) {
    await client.query(`
      INSERT INTO evidence_aliases (alias,evidence_id,alias_kind)
      VALUES ($1,$2,'name') ON CONFLICT (alias,evidence_id) DO NOTHING`,
    [ alias, evidenceId ]);
  }
  return evidenceId;
}

async function applyPlan(pool, plan, actorId) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const categoryIds = await ensureCategories(client, plan.plannedCategories);
    let created = 0;
    for (const member of plan.plannedMembers) {
      if (member.existingEvidenceId) continue;
      const categoryId = categoryIds.get(member.targetCategoryKey) || member.targetCategoryKey;
      member.createdEvidenceId = await materialize(client, member, categoryId);
      created += 1;
    }
    for (const link of plan.packageLinks) {
      await client.query(`
        UPDATE descriptor_evidence_links
        SET evidence_id=NULL,evidence_version_id=NULL,package_version_id=NULL,
            evidence_category_id=$2,match_method='package_folder_migration',
            confirmed_at=now()
        WHERE descriptor_id=$1`, [ link.descriptor_id, link.folder_category_id ]);
    }
    const virtualCandidatesDisabled = await client.query(`
      WITH RECURSIVE virtual_subtree AS (
        SELECT id FROM evidence_categories WHERE project_id=$1 AND is_virtual=true
        UNION ALL
        SELECT child.id FROM evidence_categories child
        JOIN virtual_subtree parent ON child.parent_id=parent.id
        WHERE child.project_id=$1
      )
      UPDATE evidence_materials material
      SET candidate_eligible=false, updated_at=now()
      WHERE material.project_id=$1 AND material.evidence_kind='file'
        AND material.candidate_eligible=true
        AND material.category_id IN (SELECT id FROM virtual_subtree)`, [ PROJECT_ID ]);
    await client.query(`
      INSERT INTO audit_logs(action,entity_type,entity_id,metadata)
      VALUES('normalize_package_members_to_dir_evidence','project',$1,$2::jsonb)`, [
      PROJECT_ID,
      JSON.stringify({
        currentVersions: EXPECTED_CURRENT_VERSIONS,
        currentMembers: EXPECTED_CURRENT_MEMBERS,
        materialized: created,
        existing: plan.plannedMembers.length - created,
        categoriesCreated: plan.plannedCategories.length,
        packageLinksMigrated: plan.packageLinks.length,
        virtualCandidatesDisabled: virtualCandidatesDisabled.rowCount,
        packageLinkMigrations: plan.packageLinks.map(link => ({
          descriptorId: link.descriptor_id,
          packageVersionId: link.package_version_id,
          branchCategoryId: link.branch_category_id,
          branchCategoryName: link.branch_category_name,
          targetCategoryId: link.folder_category_id,
          targetCategoryName: link.folder_category_name,
        })),
        blobPolicy: 'reuse_existing_blob',
      }),
    ]);
    await client.query('COMMIT');
    return {
      created,
      categoriesCreated: plan.plannedCategories.length,
      packageLinksMigrated: plan.packageLinks.length,
      virtualCandidatesDisabled: virtualCandidatesDisabled.rowCount,
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
  try {
    const state = await loadState(pool);
    const plan = buildPlan(state);
    const summary = {
      mode: options.apply ? 'apply' : 'dry-run',
      currentPackageVersions: state.versions.length,
      currentPackageMembers: state.members.length,
      uniqueHashes: plan.hashCount,
      sourceEvidenceRecords: plan.sourceCount,
      existingNormalizedRecords: plan.existingNormalizedCount,
      recordsToCreate: plan.plannedMembers.filter(member => !member.existingEvidenceId).length,
      categoriesToCreate: plan.plannedCategories.length,
      packageLinksToMigrate: plan.packageLinks.length,
      virtualCandidatesToDisable: plan.virtualCandidates,
      packageLinkTargets: plan.packageLinks.map(link => ({
        descriptorId: link.descriptor_id,
        packageVersionId: link.package_version_id,
        branchCategory: link.branch_category_name,
        folderCategoryId: link.folder_category_id,
        folderCategory: link.folder_category_name,
      })),
      byBranch: Object.fromEntries(state.versions.map(version => [
        `${version.subject_name} / ${version.branch_name}`,
        {
          versionId: version.id,
          members: plan.plannedMembers.filter(member => member.packageVersionId === version.id).length,
          nestedDirectories: plan.plannedCategories.filter(category => category.branchVersionId === version.id).length,
        },
      ])),
      plannedCategories: plan.plannedCategories.map(category => ({
        parent: category.parentKey,
        name: category.name,
        relativeDirectory: category.relativeDirectory,
        code: category.code,
      })),
    };
    if (options.apply) summary.result = await applyPlan(pool, plan, null);
    const text = JSON.stringify(summary, null, 2);
    if (options.output) require('node:fs').writeFileSync(options.output, text + '\n');
    process.stdout.write(text + '\n');
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
}

module.exports = { buildPlan, directoryPath, normalizedPath };
