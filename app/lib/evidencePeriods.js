'use strict';

function normalizeEvidencePeriod(value, { fallback = 'baseline' } = {}) {
  const period = String(value || '').trim();
  if (!period) return fallback;
  if (period.toLowerCase() === 'baseline') return 'baseline';
  if (!/^20\d{2}(?:-(?:0[1-9]|1[0-2]|Q[1-4]))?$/.test(period)) {
    const error = new Error('证据周期必须为 baseline、YYYY、YYYY-MM 或 YYYY-Qn');
    error.code = 'INVALID_EVIDENCE_PERIOD';
    throw error;
  }
  return period;
}

module.exports = { normalizeEvidencePeriod };
