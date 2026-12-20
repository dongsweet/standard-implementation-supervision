'use strict';

const { normalizeDescriptorValue } = require('./evidenceDescriptors');

const DEFAULT_LIMIT = 5;
const MAX_SCORE_POOL = 80;
const MAX_CANDIDATE_FIELDS = 60;

function normalizeMatchText(value) {
  return normalizeDescriptorValue(value);
}

function charBigrams(text) {
  const chars = Array.from(String(text || ''));
  if (!chars.length) return new Set();
  if (chars.length < 2) return new Set(chars);
  const grams = new Set();
  for (let index = 0; index < chars.length - 1; index += 1) {
    grams.add(chars[index] + chars[index + 1]);
  }
  return grams;
}

function alphanumericTokens(text) {
  return String(text || '').normalize('NFKC').toLowerCase().match(/[a-z0-9]+/g) || [];
}

function addField(fields, seen, label, value) {
  const text = normalizeMatchText(value);
  if (text.length < 2 || seen.has(text)) return;
  seen.add(text);
  fields.push({ label, text });
}

function createCandidateProfile(candidate) {
  const fields = [];
  const seen = new Set();
  addField(fields, seen, '名称', candidate.name);
  addField(fields, seen, '编号', candidate.code);
  addField(fields, seen, '文件名', candidate.original_filename);
  addField(fields, seen, '主题', candidate.topic);
  addField(fields, seen, '目录', candidate.category_name);
  const aliases = [ ...new Set((Array.isArray(candidate.aliases) ? candidate.aliases : [])
    .map(alias => normalizeMatchText(alias))
    .filter(text => text.length >= 2)) ];
  if (aliases.length) fields.push({ label: '别名', text: aliases.join('\n') });
  const sourceFiles = [];
  const sourceDirectories = [];
  for (const sourcePath of Array.isArray(candidate.import_source_paths) ? candidate.import_source_paths : []) {
    const segments = String(sourcePath || '').replace(/\\/g, '/').split('/').filter(Boolean);
    const fileName = segments.pop();
    sourceFiles.push(fileName);
    sourceDirectories.push(...segments);
  }
  const normalizedSourceFiles = [ ...new Set(sourceFiles.map(value => normalizeMatchText(value)).filter(text => text.length >= 2)) ];
  const normalizedSourceDirectories = [ ...new Set(sourceDirectories.map(value => normalizeMatchText(value)).filter(text => text.length >= 2)) ];
  if (normalizedSourceFiles.length) fields.push({ label: '来源文件', text: normalizedSourceFiles.join('\n') });
  if (normalizedSourceDirectories.length) fields.push({ label: '来源目录', text: normalizedSourceDirectories.join('\n') });
  const limitedFields = fields.slice(0, MAX_CANDIDATE_FIELDS);
  const bigrams = new Set();
  const tokens = new Set();
  for (const field of limitedFields) {
    field.grams = charBigrams(field.text);
    for (const gram of field.grams) bigrams.add(gram);
    for (const token of alphanumericTokens(field.text)) tokens.add(token);
  }
  return { candidate, fields: limitedFields, bigrams, tokens };
}

function createDescriptorProfile(descriptor) {
  const fields = [];
  const seen = new Set();
  addField(fields, seen, '描述', descriptor.value);
  addField(fields, seen, '描述标题', descriptor.evidence_title);
  addField(fields, seen, '描述值', descriptor.normalized_value);
  addField(fields, seen, '标题值', descriptor.normalized_title);
  const codes = new Set();
  const evidenceCode = normalizeMatchText(descriptor.evidence_code || '');
  if (evidenceCode) codes.add(evidenceCode);
  for (const raw of [ descriptor.value, descriptor.evidence_title ]) {
    const text = String(raw || '').normalize('NFKC').toLowerCase();
    for (const match of text.matchAll(/[a-z]{0,3}\d{2,6}/g)) {
      const code = normalizeMatchText(match[0]);
      if (code) codes.add(code);
    }
  }
  const fieldGrams = fields.map(field => charBigrams(field.text));
  const bigrams = new Set();
  const tokens = new Set();
  for (const field of fields) {
    for (const token of alphanumericTokens(field.text)) tokens.add(token);
  }
  for (const grams of fieldGrams) {
    for (const gram of grams) bigrams.add(gram);
  }
  return { descriptor, fields, fieldGrams, bigrams, tokens, codes };
}

function intersectSize(left, right) {
  if (!left.size || !right.size) return 0;
  let count = 0;
  const [ smaller, larger ] = left.size <= right.size ? [ left, right ] : [ right, left ];
  for (const value of smaller) if (larger.has(value)) count += 1;
  return count;
}

function scoreCandidate(descriptorProfile, candidateProfile) {
  let bestScore = 0;
  let bestBaseScore = 0;
  let bestFieldLabel = '';
  let bestDescriptorLabel = '';
  let bestRelation = '';
  for (let index = 0; index < descriptorProfile.fields.length; index += 1) {
    const descriptorField = descriptorProfile.fields[index];
    const descriptorGrams = descriptorProfile.fieldGrams[index];
    for (const candidateField of candidateProfile.fields) {
      let score = 0;
      let relation = 'similar';
      if (descriptorField.text === candidateField.text) {
        score = 1;
        relation = 'exact';
      } else if (descriptorField.text.length >= 4 && candidateField.text.includes(descriptorField.text)) {
        score = 0.93;
        relation = 'contains';
      } else if (candidateField.text.length >= 4 && descriptorField.text.includes(candidateField.text)) {
        score = 0.82;
        relation = 'contains-reverse';
      } else {
        const candidateGrams = candidateField.grams || charBigrams(candidateField.text);
        const overlap = intersectSize(descriptorGrams, candidateGrams);
        const coverage = overlap / Math.max(1, descriptorGrams.size);
        const dice = (2 * overlap) / Math.max(1, descriptorGrams.size + candidateGrams.size);
        score = Math.min(1, coverage * 0.72 + dice * 0.28);
      }
      if (descriptorField.text.length < 2) score = Math.min(score, 0.25);
      if (score > bestScore) {
        bestScore = score;
        bestBaseScore = score;
        bestFieldLabel = candidateField.label;
        bestDescriptorLabel = descriptorField.label;
        bestRelation = relation;
      }
    }
  }
  const matchedCodes = [];
  for (const code of descriptorProfile.codes) {
    if (!code) continue;
    const found = candidateProfile.tokens.has(code)
      || candidateProfile.fields.some(field => field.text.includes(code));
    if (found) matchedCodes.push(code);
  }
  if (matchedCodes.length) {
    bestScore = Math.min(1, bestScore + Math.min(0.15, 0.08 * matchedCodes.length));
    if (bestBaseScore === 0) bestBaseScore = 0.45;
  }
  const reasons = [];
  if (bestBaseScore > 0) {
    if (bestRelation === 'exact') {
      reasons.push(`${bestFieldLabel}与${bestDescriptorLabel}完全一致`);
    } else if (bestRelation === 'contains') {
      reasons.push(`${bestFieldLabel}包含完整${bestDescriptorLabel}`);
    } else if (bestRelation === 'contains-reverse') {
      reasons.push(`${bestDescriptorLabel}包含${bestFieldLabel}`);
    } else {
      reasons.push(`${bestFieldLabel}文字相似度 ${Math.round(bestBaseScore * 100)}%`);
    }
  }
  if (matchedCodes.length) reasons.push(`编号匹配 ${matchedCodes.join('、').toUpperCase()}`);
  if (!reasons.length) reasons.push('相似度较低，供参考');
  const confidence = bestScore >= 0.68 ? 'high'
    : bestScore >= 0.4 ? 'medium'
      : bestScore >= 0.16 ? 'low' : 'reference';
  return {
    score: Math.min(1, bestScore),
    baseScore: Math.min(1, bestBaseScore),
    confidence,
    reasons,
  };
}

function summarizeCandidate(candidate, score) {
  return {
    id: candidate.id,
    name: candidate.name || '',
    code: candidate.code || null,
    topic: candidate.topic || null,
    original_filename: candidate.original_filename || null,
    category_name: candidate.category_name || null,
    category_path: candidate.category_path || null,
    import_source_paths: Array.isArray(candidate.import_source_paths) ? candidate.import_source_paths : [],
    evidence_period: candidate.evidence_period || null,
    status: candidate.status || null,
    version_id: candidate.version_id || null,
    score: Math.round(score.score * 100),
    confidence: score.confidence,
    reasons: score.reasons,
  };
}

function createEvidenceMatcher(candidates) {
  const profiles = (Array.isArray(candidates) ? candidates : []).map(createCandidateProfile);
  const index = new Map();
  profiles.forEach((profile, profileIndex) => {
    for (const gram of profile.bigrams) {
      if (!index.has(gram)) index.set(gram, []);
      index.get(gram).push(profileIndex);
    }
  });

  function recommend(descriptor, { limit = DEFAULT_LIMIT } = {}) {
    if (!profiles.length) return [];
    const descriptorProfile = createDescriptorProfile(descriptor);
    const hits = new Map();
    for (const gram of descriptorProfile.bigrams) {
      for (const profileIndex of index.get(gram) || []) {
        hits.set(profileIndex, (hits.get(profileIndex) || 0) + 1);
      }
    }
    const rankedIndexes = [ ...hits.entries() ]
      .sort((left, right) => right[1] - left[1] || left[0] - right[0])
      .map(([ profileIndex ]) => profileIndex);
    const scored = [];
    const scoredIndexes = new Set();
    const addScored = profileIndex => {
      if (scoredIndexes.has(profileIndex) || !profiles[profileIndex]) return;
      scoredIndexes.add(profileIndex);
      const profile = profiles[profileIndex];
      scored.push({
        profileIndex,
        candidate: profile.candidate,
        ...scoreCandidate(descriptorProfile, profile),
      });
    };
    for (const profileIndex of rankedIndexes.slice(0, MAX_SCORE_POOL)) addScored(profileIndex);
    if (scored.length < limit) {
      for (let profileIndex = 0; profileIndex < profiles.length && scored.length < limit; profileIndex += 1) {
        addScored(profileIndex);
      }
    }
    scored.sort((left, right) => {
      if (right.score !== left.score) return right.score - left.score;
      return String(left.candidate.name || '').localeCompare(String(right.candidate.name || ''), 'zh-CN')
        || left.profileIndex - right.profileIndex;
    });
    return scored.slice(0, limit).map(item => summarizeCandidate(item.candidate, item));
  }

  return { candidateCount: profiles.length, recommend };
}

module.exports = {
  DEFAULT_LIMIT,
  DEFAULT_MAX_SCORE_POOL: MAX_SCORE_POOL,
  charBigrams,
  createCandidateProfile,
  createDescriptorProfile,
  createEvidenceMatcher,
  normalizeMatchText,
  scoreCandidate,
};
