export const LANGUAGE_LABEL = { python: 'Python', javascript: 'JavaScript', cpp: 'C++', java: 'Java', sql: 'SQL' };

export const QUESTION_TYPE_LABEL = { code: 'Code', sql: 'SQL', mcq: 'MCQ', design: 'Design' };

// "hash-map" -> "Hash Map"
export function topicLabel(tag) {
  return String(tag || '')
    .split('-')
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : ''))
    .join(' ');
}

// Phone keyboards "smarten" punctuation as you type: curly quotes, long
// dashes and ellipses. None of those compile, so put the plain characters back.
export function normalizeCode(text) {
  return String(text ?? '')
    .replace(/[‘’‚′]/g, "'")
    .replace(/[“”„″]/g, '"')
    .replace(/—/g, '--')
    .replace(/–/g, '-')
    .replace(/…/g, '...')
    .replace(/ /g, ' ');
}

// Replaces the current selection (or inserts at the caret) with `snippet`.
export function insertAt(text, selection, snippet) {
  const value = String(text ?? '');
  const start = Math.max(0, Math.min(selection?.start ?? value.length, value.length));
  const end = Math.max(start, Math.min(selection?.end ?? start, value.length));
  return {
    text: value.slice(0, start) + snippet + value.slice(end),
    caret: start + snippet.length,
  };
}

// Same starter-swap rule as the web editor: only replace the buffer when it
// is empty or still holds the previous language's untouched starter.
export function codeForLanguageSwitch(problem, prevLang, nextLang, code) {
  const prevStarter = problem?.starter_code?.[prevLang];
  if (!code || code === prevStarter) return problem?.starter_code?.[nextLang] || '';
  return code;
}

export function filterProblems(problems, { query = '', path = null, difficulty = null, type = null } = {}) {
  const q = String(query || '').trim().toLowerCase();
  return (Array.isArray(problems) ? problems : []).filter((p) => {
    if (!p || typeof p !== 'object') return false;
    if (path && p.path !== path) return false;
    if (difficulty && p.difficulty !== difficulty) return false;
    if (type && (p.question_type || 'code') !== type) return false;
    if (!q) return true;
    const hay = [p.title, p.path, ...(Array.isArray(p.tags) ? p.tags : [])].join(' ').toLowerCase();
    return hay.includes(q);
  });
}

export function uniqueValues(problems, key) {
  const out = [];
  for (const p of Array.isArray(problems) ? problems : []) {
    const v = p?.[key];
    if (v && !out.includes(v)) out.push(v);
  }
  return out;
}
