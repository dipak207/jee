import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mathSegments, renderFormula } from '../shared/math.js';
import { readQuestion, validatePublishedMath } from '../src/domain.js';

const fractions = [
  String.raw`\frac{1}{6}m(m+2)`,
  String.raw`\frac{1}{4}m(m+3)`,
  String.raw`\frac{1}{3}m(m+4)`,
  String.raw`\frac{1}{2}m(m+6)`
];

test('undelimited answer choices such as the screenshot render as fractions', () => {
  for (const formula of fractions) {
    const segments = mathSegments(formula);
    assert.deepEqual(segments, [{ tex: formula, display: false }]);
    assert.match(renderFormula(segments[0]), /class="mfrac"/);
  }
});

test('math rendering supports delimited equations, bare maths in prose and chemistry', () => {
  const text = String.raw`Let \(m\in\mathbb{N}\). Compute \frac{1}{2}m and compare $$\sqrt{2}$$ with $2^2$ and \[\ce{H2O}\].`;
  const segments = mathSegments(text);
  assert.deepEqual(segments.filter((segment) => 'tex' in segment).map((segment) => segment.display),
    [false, false, true, false, true]);
  assert.ok(segments.some((segment) => segment.text?.includes('and compare')));
  for (const segment of segments.filter((segment) => 'tex' in segment)) {
    assert.match(renderFormula(segment), /class="katex/);
  }
});

test('invalid and unsafe maths are rejected before old or new content can be used', () => {
  const example = {
    subject: 'mathematics', chapter: 'Algebra', type: 'mcq', prompt: 'Choose one.',
    options: fractions, solution: 'Use algebra.', correctAnswer: 'A', source: 'Original fixture'
  };
  const valid = readQuestion(example, 'q1', 'author');
  for (const malformed of [String.raw`\frac{1}{`, String.raw`\href{https://example.org}{1}`, String.raw`\(1+2`]) {
    assert.throws(() => readQuestion({ ...example, options: [malformed, ...fractions.slice(1)] }, 'q1', 'author'),
      { status: 400 });
    assert.throws(() => validatePublishedMath({ questions: [{ ...valid, prompt: malformed }] }), { status: 422 });
  }
});
