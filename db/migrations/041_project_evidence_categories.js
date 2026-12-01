'use strict';

const DEFAULT_CATEGORIES = [
  [ '01', '制度规范', '制度、规范、办法、准则和政策文件', 10 ],
  [ '02', '方案、计划与架构', '建设方案、工作计划、架构设计及预案', 20 ],
  [ '03', '运行维护记录', '巡检、维护、监控、变更执行和日常运行记录', 30 ],
  [ '04', '配置与资产', '配置基线、参数、资产清单和盘点记录', 40 ],
  [ '05', '审计报告', '内部审计、专项审计、审计整改和跟踪材料', 50 ],
  [ '06', '漏洞扫描与渗透测试', '漏洞扫描、渗透测试、复测及漏洞跟踪材料', 60 ],
  [ '07', '人员与培训', '人员资质、背景调查、承诺书、培训及考核材料', 70 ],
  [ '08', '物理和环境安全', '机房、环境、出入、设备物理防护及现场照片', 80 ],
  [ '09', '合同、资质与供应链', '合同协议、厂商资质、供应链及服务方材料', 90 ],
  [ '10', '验收材料', '验收测试、评审结论、交付和签收材料', 100 ],
  [ '11', '基础资质', '营业执照、体系认证、专利、软著等主体基础资质', 110 ],
];

exports.up = pgm => {
  pgm.createTable('evidence_categories', {
    id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
    project_id: { type: 'uuid', notNull: true, references: 'projects', onDelete: 'CASCADE' },
    code: { type: 'varchar(40)', notNull: true },
    name: { type: 'varchar(200)', notNull: true },
    description: { type: 'text' },
    sort_order: { type: 'integer', notNull: true, default: 0 },
    is_active: { type: 'boolean', notNull: true, default: true },
    created_by: { type: 'uuid', references: 'users', onDelete: 'SET NULL' },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    updated_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  });
  pgm.addConstraint('evidence_categories', 'evidence_categories_project_code_unique', {
    unique: [ 'project_id', 'code' ],
  });
  pgm.addConstraint('evidence_categories', 'evidence_categories_project_name_unique', {
    unique: [ 'project_id', 'name' ],
  });
  pgm.createIndex('evidence_categories', [ 'project_id', 'is_active', 'sort_order', 'name' ], {
    name: 'evidence_categories_project_order_idx',
  });

  pgm.addColumns('evidence_materials', {
    category_id: {
      type: 'uuid',
      references: 'evidence_categories',
      onDelete: 'SET NULL',
    },
  });
  pgm.createIndex('evidence_materials', [ 'project_id', 'category_id' ], {
    name: 'evidence_materials_project_category_idx',
  });

  const values = DEFAULT_CATEGORIES.map(([ code, name, description, sortOrder ]) =>
    `('${code}', '${name.replace(/'/g, "''")}', '${description.replace(/'/g, "''")}', ${sortOrder})`)
    .join(',\n        ');
  pgm.sql(`
    INSERT INTO evidence_categories (project_id, code, name, description, sort_order)
    SELECT p.id, defaults.code, defaults.name, defaults.description, defaults.sort_order
    FROM projects p
    CROSS JOIN (VALUES
        ${values}
    ) AS defaults(code, name, description, sort_order)
    ON CONFLICT (project_id, code) DO NOTHING
  `);
  pgm.sql(`
    INSERT INTO evidence_categories (project_id, code, name, description, sort_order)
    SELECT project_id,
           'LEGACY-' || substr(md5(project_id::text || ':' || btrim(category)), 1, 12),
           btrim(category),
           '迁移自原有证据分类文本',
           1000 + row_number() OVER (PARTITION BY project_id ORDER BY btrim(category))
    FROM (
      SELECT DISTINCT project_id, btrim(category) AS category
      FROM evidence_materials
      WHERE NULLIF(btrim(category), '') IS NOT NULL
    ) legacy
    ON CONFLICT DO NOTHING
  `);
  pgm.sql(`
    UPDATE evidence_materials evidence
    SET category_id = category.id
    FROM evidence_categories category
    WHERE evidence.project_id = category.project_id
      AND NULLIF(btrim(evidence.category), '') = category.name
      AND evidence.category_id IS NULL
  `);
};

exports.down = pgm => {
  pgm.dropIndex('evidence_materials', [ 'project_id', 'category_id' ], {
    name: 'evidence_materials_project_category_idx',
  });
  pgm.dropColumns('evidence_materials', [ 'category_id' ]);
  pgm.dropTable('evidence_categories');
};

exports.DEFAULT_CATEGORIES = DEFAULT_CATEGORIES;
