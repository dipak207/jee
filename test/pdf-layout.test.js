import assert from 'node:assert/strict';
import { test } from 'node:test';
import { draftRows, findQuestionRegions, layoutPage, normalizedAnswer, parseAnswerRows } from '../web/pdf-layout.js';

const order = ['physics', 'chemistry', 'mathematics'];

function page(lines) {
  return layoutPage(600, 820, lines.map(([text, x, top]) => ({
    text, x, top, right: x + text.length * 5, baseline: top + 10
  })));
}

test('question regions read down each column and preserve room for a figure', () => {
  const paper = page([
    ['1. A first question', 40, 45], ['3. A right-column question', 325, 45],
    ['(A) one  (B) two  (C) three  (D) four', 56, 195],
    ['2. A second question', 40, 235], ['4. A last question', 325, 235]
  ]);
  const result = findQuestionRegions([paper]);
  assert.deepEqual([...result.keys()], [1, 2, 3, 4]);
  assert.equal(result.get(1).regions[0].height, 190);
  assert.equal(result.get(1).regions[0].x, 0);
  assert.ok(result.get(3).regions[0].x > 280);
  assert.match(result.get(1).transcript, /four/);
});

test('a page break keeps a continuation with the preceding question', () => {
  const first = page([['Q1. Find an integer', 45, 45]]);
  const next = page([['continued figure caption', 40, 23], ['Q2. The next question', 45, 160]]);
  const matches = findQuestionRegions([first, next], 'single');
  assert.deepEqual(matches.get(1).regions.map((region) => region.page), [0, 1]);
  assert.match(matches.get(1).transcript, /continued figure caption/);
});

test('keys support pairs, columns and signed numerical values, and flag conflicting mappings', () => {
  const result = parseAnswerRows(['1. (B)   2: -12', '3 | 4 | 4 | A', '4 D', 'Question ID   Correct Option ID', '2027']);
  assert.deepEqual([...result.answers], [[1, 'B'], [2, '-12'], [3, '4']]);
  assert.deepEqual([...result.conflicts], [4]);
  assert.equal(normalizedAnswer('4', 'mcq'), 'D');
  assert.equal(normalizedAnswer('4', 'numeric'), 4);
  assert.equal(normalizedAnswer('-12', 'numeric'), -12);
  const rows = draftRows(new Map(), result, order);
  assert.equal(rows.length, 4);
  assert.equal(rows[2].needsTypeCheck, true);
  assert.equal(rows[3].key, '');
});

test('key parser preserves transposed rows, negative answers and printed IDs', () => {
  const result = parseAnswerRows([
    'Question No. | 1 | 2 | 3', 'Correct Option | A | −12 | 4',
    'Question ID   Correct Option ID', '111110001 | 333330001', '111110002 | -212'
  ]);
  assert.deepEqual([...result.answers], [[1, 'A'], [2, '-12'], [3, '4']]);
  assert.deepEqual(result.questionIds, [
    { number: 0, questionId: '111110001', answer: '333330001' },
    { number: 0, questionId: '111110002', answer: '-212' }
  ]);
});
