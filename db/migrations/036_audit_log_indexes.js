'use strict';

exports.up = pgm => {
  pgm.createIndex('audit_logs', 'created_at', { name: 'audit_logs_created_at_idx' });
  pgm.createIndex('audit_logs', [ 'actor_user_id', 'created_at' ], { name: 'audit_logs_actor_created_at_idx' });
  pgm.createIndex('audit_logs', [ 'entity_type', 'entity_id', 'created_at' ], { name: 'audit_logs_entity_created_at_idx' });
};

exports.down = pgm => {
  pgm.dropIndex('audit_logs', 'created_at', { name: 'audit_logs_created_at_idx' });
  pgm.dropIndex('audit_logs', [ 'actor_user_id', 'created_at' ], { name: 'audit_logs_actor_created_at_idx' });
  pgm.dropIndex('audit_logs', [ 'entity_type', 'entity_id', 'created_at' ], { name: 'audit_logs_entity_created_at_idx' });
};
