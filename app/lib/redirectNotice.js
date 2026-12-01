'use strict';

function appendNotice(path, message, options) {
  const settings = options || {};
  const separator = String(path).includes('?') ? '&' : '?';
  const kind = settings.kind === 'modal' ? '' : '&noticeKind=toast';
  return String(path) + separator + 'notice=' + encodeURIComponent(message) + kind;
}

module.exports = { appendNotice };
