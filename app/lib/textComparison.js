'use strict';

function text(value) {
  return String(value ?? '').replace(/\r\n?/g, '\n');
}

function normalized(value) {
  return text(value).normalize('NFKC').replace(/\s+/g, ' ').trim();
}

function fragments(value) {
  return Array.from(text(value));
}

function compareText(currentValue, nextValue) {
  const current = text(currentValue);
  const next = text(nextValue);
  if (normalized(current) === normalized(next)) {
    return {
      changed: false,
      beforeSegments: current ? [ { text: current, changed: false } ] : [],
      afterSegments: next ? [ { text: next, changed: false } ] : [],
    };
  }

  const before = fragments(current);
  const after = fragments(next);
  let prefix = 0;
  while (prefix < before.length && prefix < after.length && before[prefix] === after[prefix]) {
    prefix += 1;
  }
  let beforeEnd = before.length;
  let afterEnd = after.length;
  while (
    beforeEnd > prefix
    && afterEnd > prefix
    && before[beforeEnd - 1] === after[afterEnd - 1]
  ) {
    beforeEnd -= 1;
    afterEnd -= 1;
  }

  const buildSegments = characters => {
    const segments = [];
    const prefixText = characters.slice(0, prefix).join('');
    const changedText = characters.slice(prefix, characters === before ? beforeEnd : afterEnd).join('');
    const suffixText = characters.slice(characters === before ? beforeEnd : afterEnd).join('');
    if (prefixText) segments.push({ text: prefixText, changed: false });
    if (changedText) segments.push({ text: changedText, changed: true });
    if (suffixText) segments.push({ text: suffixText, changed: false });
    return segments;
  };

  return {
    changed: true,
    beforeSegments: buildSegments(before),
    afterSegments: buildSegments(after),
  };
}

module.exports = { compareText, normalized };
