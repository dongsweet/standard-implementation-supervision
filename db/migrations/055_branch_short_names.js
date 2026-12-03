'use strict';

exports.up = pgm => {
  pgm.addColumn('cloud_centers', {
    short_name: { type: 'varchar(50)' },
  });
  pgm.sql(`
    UPDATE cloud_centers
    SET short_name = CASE code
      WHEN 'BRANCH-XJ' THEN '新疆'
      WHEN 'BRANCH-FZ' THEN '抚州'
      WHEN 'BRANCH-TY' THEN '统一运维'
      ELSE short_name
    END
    WHERE code IN ('BRANCH-XJ', 'BRANCH-FZ', 'BRANCH-TY')
  `);
};

exports.down = pgm => {
  pgm.dropColumn('cloud_centers', 'short_name');
};
