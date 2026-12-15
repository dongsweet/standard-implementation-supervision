'use strict';

// 自动证据匹配的别名原本只来自证据名称和原文件名，忽略了来源路径。
// 本迁移按与 app/lib/evidenceDescriptors.js 相同的规范化规则回填两类来源别名：
// 1. 来源路径中的文件名和去扩展名名称（alias_kind='name'，参与强匹配）；
// 2. 来源目录中带编号且有标题的目录名（alias_kind='source_path_dir'，仅作兜底匹配）。
// 重新执行不会覆盖已有别名，也不会删除任何来源历史。
const NORMALIZE_PATTERN = String.raw`[《》〈〉【】\[\]（）()·•\-—_:：,，.。\/\\'"“”‘’[:space:]]`;

exports.up = pgm => {
  pgm.sql(`
    WITH sources AS (
      SELECT e.id, replace(source.path, '\\', '/') AS path
      FROM evidence_materials e
      CROSS JOIN LATERAL jsonb_array_elements_text(COALESCE(e.import_source_paths, '[]'::jsonb)) source(path)
      WHERE e.evidence_kind = 'file' AND source.path IS NOT NULL AND source.path <> ''
    ),
    basenames AS (
      SELECT id, regexp_replace(path, '^.*/', '') AS name FROM sources
      UNION
      SELECT id, regexp_replace(regexp_replace(path, '^.*/', ''), '\\.[a-z0-9]{1,8}$', '', 'i') FROM sources
    ),
    normalized_names AS (
      SELECT id,
             regexp_replace(lower(normalize(btrim(name), NFKC)), $norm$${NORMALIZE_PATTERN}$norm$, '', 'g') AS alias
      FROM basenames
    )
    INSERT INTO evidence_aliases (alias, evidence_id, alias_kind)
    SELECT DISTINCT alias, id, 'name'
    FROM normalized_names
    WHERE char_length(alias) >= 2
    ON CONFLICT (alias, evidence_id) DO NOTHING
  `);
  pgm.sql(`
    WITH sources AS (
      SELECT e.id, replace(source.path, '\\', '/') AS path
      FROM evidence_materials e
      CROSS JOIN LATERAL jsonb_array_elements_text(COALESCE(e.import_source_paths, '[]'::jsonb)) source(path)
      WHERE e.evidence_kind = 'file' AND source.path IS NOT NULL AND source.path <> ''
    ),
    directory_names AS (
      SELECT DISTINCT sources.id, segment
      FROM sources
      CROSS JOIN LATERAL regexp_split_to_table(regexp_replace(sources.path, '[^/]+$', ''), '/') AS segment
      WHERE segment <> ''
        AND segment ~ '^[A-Za-z]{0,3}[0-9]{2,6}([^0-9]|$)'
        AND char_length(regexp_replace(lower(normalize(btrim(regexp_replace(
              segment, '^[A-Za-z]{0,3}[0-9]{2,6}[[:space:]]*[-—:]?[[:space:]]*', ''
            )), NFKC)), $norm$${NORMALIZE_PATTERN}$norm$, '', 'g')) >= 1
    ),
    normalized_directories AS (
      SELECT id, segment,
             regexp_replace(lower(normalize(btrim(segment), NFKC)), $norm$${NORMALIZE_PATTERN}$norm$, '', 'g') AS alias
      FROM directory_names
    )
    INSERT INTO evidence_aliases (alias, evidence_id, alias_kind)
    SELECT DISTINCT alias, id, 'source_path_dir'
    FROM normalized_directories
    WHERE char_length(alias) >= 4
    ON CONFLICT (alias, evidence_id) DO NOTHING
  `);
};

exports.down = pgm => {
  pgm.sql(`DELETE FROM evidence_aliases WHERE alias_kind = 'source_path_dir'`);
};
