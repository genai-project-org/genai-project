import {
  topicLabel, normalizeCode, insertAt, codeForLanguageSwitch, filterProblems, uniqueValues,
} from '../codeUtils';

describe('codeUtils', () => {
  it('turns a tag slug into a readable topic name', () => {
    expect(topicLabel('hash-map')).toBe('Hash Map');
    expect(topicLabel('')).toBe('');
    expect(topicLabel(null)).toBe('');
  });

  it('undoes smart punctuation so typed code still compiles', () => {
    expect(normalizeCode('print(“hi”)')).toBe('print("hi")');
    expect(normalizeCode('x = ‘a’')).toBe("x = 'a'");
    expect(normalizeCode('i—')).toBe('i--');
    expect(normalizeCode('a…b')).toBe('a...b');
    expect(normalizeCode(undefined)).toBe('');
  });

  it('inserts a snippet at the caret and replaces a selection', () => {
    expect(insertAt('ab', { start: 1, end: 1 }, 'X')).toEqual({ text: 'aXb', caret: 2 });
    expect(insertAt('abcd', { start: 1, end: 3 }, '()')).toEqual({ text: 'a()d', caret: 3 });
    // No selection known yet, or one past the end: append.
    expect(insertAt('ab', undefined, '!')).toEqual({ text: 'ab!', caret: 3 });
    expect(insertAt('ab', { start: 99, end: 99 }, '!')).toEqual({ text: 'ab!', caret: 3 });
  });

  it('only swaps in the new starter when the buffer is untouched', () => {
    const problem = { starter_code: { python: 'def f():', java: 'class S {}' } };
    expect(codeForLanguageSwitch(problem, 'python', 'java', 'def f():')).toBe('class S {}');
    expect(codeForLanguageSwitch(problem, 'python', 'java', '')).toBe('class S {}');
    expect(codeForLanguageSwitch(problem, 'python', 'java', 'my work')).toBe('my work');
    expect(codeForLanguageSwitch(null, 'python', 'java', '')).toBe('');
  });

  it('filters the problem bank by text, track, difficulty and type', () => {
    const problems = [
      { id: 'a', title: 'Two Sum', path: 'DSA', difficulty: 'Easy', tags: ['hash-map'] },
      { id: 'b', title: 'Top Earners', path: 'SQL', difficulty: 'Medium', question_type: 'sql', tags: [] },
      { id: 'c', title: 'Design a Cache', path: 'System Design', difficulty: 'Hard', question_type: 'design' },
      null,
      'junk',
    ];
    expect(filterProblems(problems).map((p) => p.id)).toEqual(['a', 'b', 'c']);
    expect(filterProblems(problems, { query: 'hash' }).map((p) => p.id)).toEqual(['a']);
    expect(filterProblems(problems, { path: 'SQL' }).map((p) => p.id)).toEqual(['b']);
    expect(filterProblems(problems, { difficulty: 'Hard' }).map((p) => p.id)).toEqual(['c']);
    // A missing question_type means a code problem.
    expect(filterProblems(problems, { type: 'code' }).map((p) => p.id)).toEqual(['a']);
    expect(filterProblems('nope')).toEqual([]);
    expect(uniqueValues(problems, 'path')).toEqual(['DSA', 'SQL', 'System Design']);
  });
});
