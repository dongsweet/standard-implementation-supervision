'use strict';

const PERIODICITY = new Set([ 'none', 'monthly', 'quarterly', 'half_yearly', 'yearly' ]);

function normalizeFolderPeriodicity(value) {
  const normalized = String(value || 'none').trim();
  if (!PERIODICITY.has(normalized)) throw new Error('文件夹周期只能选择无、一月、一季度、半年或一年');
  return normalized;
}

function isPeriodName(value) {
  const name = String(value || '').trim();
  const match = name.match(/^(20\d{2})(0[1-9]|1[0-2])((?:0[1-9]|[12]\d|3[01]))?$/);
  if (!match) return false;
  if (!match[3]) return true;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day;
}

function filePeriodName(filename) {
  const basename = String(filename || '').replace(/\\/g, '/').split('/').pop() || '';
  return basename.replace(/\.[^.]+$/, '');
}

function validatePeriodName(value, periodicity = 'monthly', kind = '文件夹') {
  const candidate = kind === '文件' ? filePeriodName(value) : String(value || '').trim();
  if (!isPeriodName(candidate)) {
    const error = new Error(`${kind}名称必须使用有效日期 YYYYMM 或 YYYYMMDD（例如 202601、20260131）`);
    error.code = 'INVALID_PERIOD_NAME';
    throw error;
  }
  const month = Number(candidate.slice(4, 6));
  const allowedMonths = {
    monthly: null,
    quarterly: new Set([ 1, 4, 7, 10 ]),
    half_yearly: new Set([ 1, 7 ]),
    yearly: new Set([ 1 ]),
  }[periodicity];
  if (allowedMonths && !allowedMonths.has(month)) {
    const error = new Error(`${kind}名称与设定周期不一致，应使用对应周期的 YYYYMM 或 YYYYMMDD`);
    error.code = 'INVALID_PERIOD_NAME';
    throw error;
  }
  return candidate;
}

module.exports = { PERIODICITY, normalizeFolderPeriodicity, isPeriodName, filePeriodName, validatePeriodName };
