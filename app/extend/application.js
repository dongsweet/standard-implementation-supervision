'use strict';

const { Pool } = require('pg');

module.exports = {
  get db() {
    if (!this._dbPool) {
      this._dbPool = new Pool(this.config.database.connectionString ? {
        connectionString: this.config.database.connectionString,
        max: this.config.database.max,
        // Recursive evidence-directory aggregation is small but complex enough
        // to trigger PostgreSQL JIT compilation on every cold worker connection.
        // JIT compilation costs more than the query itself for this workload.
        options: '-c jit=off',
      } : this.config.database);
      this.beforeClose(async () => this._dbPool.end());
    }
    return this._dbPool;
  },
};
