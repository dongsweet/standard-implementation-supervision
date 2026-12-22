'use strict';

// 手动上传的证据也需要稳定、可读的编号。
// 使用独立序列生成 EV-000001 形式的编码，避免与历史 STAGE-/PKG- 编号冲突。
exports.up = pgm => {
  pgm.createSequence('evidence_material_code_seq', { start: 1 });
  pgm.alterColumn('evidence_materials', 'code', {
    default: pgm.func("'EV-' || lpad(nextval('evidence_material_code_seq')::text, 6, '0')"),
  });
};

exports.down = pgm => {
  pgm.alterColumn('evidence_materials', 'code', { default: null });
  pgm.dropSequence('evidence_material_code_seq', { ifExists: true });
};
